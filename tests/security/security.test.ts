import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {
  apiRequest,
  loginAs,
  startTestServer,
  type TestServerHandle,
} from '../helpers/http.js';

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe(
  'Security & RBAC Suite — 4-Role Matrix, Live Revocation, SQLi, CORS, OWASP Headers & Rate Limiting',
  { skip: !hasDatabase ? 'Set DATABASE_URL to run security tests against PostgreSQL' : false },
  () => {
    let server: TestServerHandle;
    let adminToken: string;
    let organizerToken: string;
    let operatorToken: string;
    let buyerToken: string;

    before(async () => {
      server = await startTestServer({ disableRateLimit: true });
      adminToken = (await loginAs(server.baseUrl, 'admin@luckydraw.vn', 'admin123')).token;
      organizerToken = (await loginAs(server.baseUrl, 'organizer@luckydraw.vn', 'organizer123')).token;
      operatorToken = (await loginAs(server.baseUrl, 'operator@luckydraw.vn', 'admin123')).token;
      buyerToken = (await loginAs(server.baseUrl, 'user@luckydraw.vn', 'user123')).token;
    });

    after(async () => {
      if (server) {
        await server.close();
      }
      const { closeDatabaseConnection } = await import('../../backend/src/db.js');
      await closeDatabaseConnection();
    });

    it('RBAC Matrix: enforces strict role boundaries across Admin, Organizer, Operator, Buyer & Anonymous requests', async () => {
      type RoleKey = 'anon' | 'USER' | 'ORGANIZER' | 'DRAW_OPERATOR' | 'ADMIN';
      const tokens: Record<RoleKey, string | undefined> = {
        anon: undefined,
        USER: buyerToken,
        ORGANIZER: organizerToken,
        DRAW_OPERATOR: operatorToken,
        ADMIN: adminToken,
      };

      const matrix: Array<{
        path: string;
        allowed: RoleKey[];
        denied: RoleKey[];
      }> = [
        {
          path: '/api/admin/stats',
          allowed: ['ADMIN'],
          denied: ['anon', 'USER', 'ORGANIZER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/admin/users',
          allowed: ['ADMIN'],
          denied: ['anon', 'USER', 'ORGANIZER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/admin/orders',
          allowed: ['ADMIN'],
          denied: ['anon', 'USER', 'ORGANIZER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/admin/winners',
          allowed: ['ADMIN'],
          denied: ['anon', 'USER', 'ORGANIZER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/admin/audit/verify',
          allowed: ['ADMIN'],
          denied: ['anon', 'USER', 'ORGANIZER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/organizer/programs',
          allowed: ['ADMIN', 'ORGANIZER'],
          denied: ['anon', 'USER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/organizer/stats',
          allowed: ['ADMIN', 'ORGANIZER'],
          denied: ['anon', 'USER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/organizer/audit',
          allowed: ['ADMIN', 'ORGANIZER'],
          denied: ['anon', 'USER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/operator/programs',
          allowed: ['ADMIN', 'DRAW_OPERATOR'],
          denied: ['anon', 'USER', 'ORGANIZER'],
        },
        {
          path: '/api/operator/winners',
          allowed: ['ADMIN', 'DRAW_OPERATOR'],
          denied: ['anon', 'USER', 'ORGANIZER'],
        },
        {
          path: '/api/me/orders',
          allowed: ['USER'],
          denied: ['anon', 'ADMIN', 'ORGANIZER', 'DRAW_OPERATOR'],
        },
        {
          path: '/api/me/prizes',
          allowed: ['USER'],
          denied: ['anon', 'ADMIN', 'ORGANIZER', 'DRAW_OPERATOR'],
        },
      ];

      for (const rule of matrix) {
        for (const role of rule.allowed) {
          const res = await apiRequest(server.baseUrl, rule.path, { token: tokens[role] });
          assert.equal(
            res.status,
            200,
            `Expected ${role} to access ${rule.path} (200), got ${res.status}: ${JSON.stringify(res.body)}`,
          );
        }
        for (const role of rule.denied) {
          const res = await apiRequest(server.baseUrl, rule.path, { token: tokens[role] });
          const expectedStatus = role === 'anon' ? 401 : 403;
          assert.equal(
            res.status,
            expectedStatus,
            `Expected ${role} on ${rule.path} -> ${expectedStatus}, got ${res.status}`,
          );
        }
      }
    });

    it('Live Token Revocation: locking a user or revoking their role invalidates existing JWT immediately', async () => {
      const { pool } = await import('../../backend/src/db.js');
      const { issueToken } = await import('../../backend/src/middleware/auth.js');
      const tag = Date.now().toString(36);
      const roleRow = await pool.query(`SELECT role_id FROM roles WHERE role_name = 'ORGANIZER'`);
      const orgRoleId = Number(roleRow.rows[0].role_id);

      const created = await pool.query(
        `INSERT INTO users (role_id, username, email, password_hash, full_name, status, email_verified)
         VALUES ($1, $2, $3, '$2b$10$tV96.MjQz3Acmqu5.o.oU.n.ByIHtFDc8TI/Pt4iA/5HzMa31UnyO', 'Temp Organizer', 'active', true)
         RETURNING user_id, username, email`,
        [orgRoleId, `secorg_${tag}`, `secorg_${tag}@test.luckydraw.vn`],
      );
      const tempUserId = Number(created.rows[0].user_id);
      const staleOrgJwt = issueToken(tempUserId, 'ORGANIZER');

      // Initially works
      const beforeRevoke = await apiRequest(server.baseUrl, '/api/organizer/programs', { token: staleOrgJwt });
      assert.equal(beforeRevoke.status, 200);

      // Admin revokes ORGANIZER role -> user becomes USER -> old JWT with role=ORGANIZER must immediately get 403
      const revokeRes = await apiRequest(server.baseUrl, `/api/admin/users/${tempUserId}/revoke-role`, {
        method: 'PATCH',
        token: adminToken,
      });
      assert.equal(revokeRes.status, 200);

      const afterRevoke = await apiRequest(server.baseUrl, '/api/organizer/programs', { token: staleOrgJwt });
      assert.equal(afterRevoke.status, 403, 'Revoked organizer must lose access immediately without waiting for JWT expiry');

      // Admin locks user -> even /api/auth/me must immediately return 401
      const lockRes = await apiRequest(server.baseUrl, `/api/admin/users/${tempUserId}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'locked' },
      });
      assert.equal(lockRes.status, 200);

      const afterLock = await apiRequest(server.baseUrl, '/api/auth/me', { token: staleOrgJwt });
      assert.equal(afterLock.status, 401, 'Locked user must be rejected with 401 immediately');
    });

    it('JWT Hardening: rejects forged tokens, wrong signing secret, and unsigned "none" algorithm', async () => {
      const forgedWithWrongSecret = jwt.sign(
        { role: 'ADMIN' },
        'wrong-secret-key',
        { algorithm: 'HS256', subject: '1' },
      );
      const res1 = await apiRequest(server.baseUrl, '/api/admin/stats', { token: forgedWithWrongSecret });
      assert.equal(res1.status, 401);

      const unsignedHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const unsignedPayload = Buffer.from(
        JSON.stringify({ sub: '1', role: 'ADMIN' }),
      ).toString('base64url');
      const res2 = await apiRequest(server.baseUrl, '/api/admin/stats', {
        token: `${unsignedHeader}.${unsignedPayload}.`,
      });
      assert.equal(res2.status, 401);
    });

    it('SQL Injection Resilience: parameterized queries safely handle injection payloads without 500 errors', async () => {
      const sqliPayloads = [
        "admin@luckydraw.vn' OR '1'='1",
        "1; DROP TABLE users;--",
        "' UNION SELECT password_hash FROM users--",
      ];

      for (const payload of sqliPayloads) {
        const loginRes = await apiRequest(server.baseUrl, '/api/auth/login', {
          method: 'POST',
          body: { email: payload, password: "' OR '1'='1" },
        });
        assert.ok(
          loginRes.status === 400 || loginRes.status === 401,
          `SQLi login payload returned unexpected status ${loginRes.status}`,
        );

        const paramRes = await apiRequest(
          server.baseUrl,
          `/api/programs/${encodeURIComponent(payload)}`,
        );
        assert.ok(
          paramRes.status === 400 || paramRes.status === 404,
          `SQLi path payload returned unexpected status ${paramRes.status}`,
        );

        const searchRes = await apiRequest(
          server.baseUrl,
          `/api/admin/orders?search=${encodeURIComponent(payload)}`,
          { token: adminToken },
        );
        assert.equal(searchRes.status, 200);
      }

      // Verify database is completely intact
      const health = await apiRequest(server.baseUrl, '/api/health');
      assert.equal(health.status, 200);
    });

    it('OWASP Security Headers & CORS Policy: headers present, X-Powered-By absent, disallowed Origin rejected with 403', async () => {
      const health = await apiRequest(server.baseUrl, '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.headers.get('x-powered-by'), null);
      assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(health.headers.get('x-frame-options'), 'DENY');
      assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(health.headers.get('content-security-policy')?.includes("default-src 'none'"));

      const badCors = await apiRequest(server.baseUrl, '/api/health', {
        headers: { Origin: 'https://evil-attacker.example.com' },
      });
      assert.equal(badCors.status, 403);
    });

    it('Auth Rate Limiting: blocks brute-force login bursts with HTTP 429 when rate limiting is enabled', async () => {
      process.env.DISABLE_RATE_LIMIT = 'false';
      const maxAttempts = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 30);
      let saw429 = false;

      try {
        for (let i = 0; i < maxAttempts + 3; i += 1) {
          const res = await apiRequest(server.baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { email: 'nonexistent@luckydraw.vn', password: 'wrong-password' },
          });
          if (res.status === 429) {
            saw429 = true;
            assert.ok(Number(res.headers.get('retry-after')) >= 1);
            break;
          }
        }
        assert.equal(saw429, true, 'Expected HTTP 429 after exceeding auth rate limit');
      } finally {
        process.env.DISABLE_RATE_LIMIT = 'true';
      }
    });
  },
);
