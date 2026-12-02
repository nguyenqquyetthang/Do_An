import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { redactSensitive } from '../../backend/src/middleware/logger.js';
import {
  createRateLimiter,
  parsePositiveIntParam,
  securityHeaders,
} from '../../backend/src/middleware/security.js';

// Set a placeholder DATABASE_URL before importing audit.service.ts so pure unit tests run offline without Postgres.
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://unit:unit@127.0.0.1:5432/unit_test';
}

const {
  AUDIT_GENESIS_HASH,
  canonicalJson,
  computeAuditEntryHash,
  normalizeIpAddress,
  verifyHashChainRows,
} = await import('../../backend/src/services/audit.service.js');

function createMockResponse() {
  const headers = new Map<string, string>();
  const removed = new Set<string>();
  let statusCode = 200;
  let jsonBody: unknown = null;

  const response = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
      return this;
    },
    removeHeader(name: string) {
      removed.add(name.toLowerCase());
      headers.delete(name.toLowerCase());
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      jsonBody = body;
      return this;
    },
  } as unknown as Response;

  return {
    response,
    headers,
    removed,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
  };
}

describe('Input Validation — parsePositiveIntParam', () => {
  it('accepts valid positive integer strings', () => {
    assert.equal(parsePositiveIntParam('1'), 1);
    assert.equal(parsePositiveIntParam('42'), 42);
    assert.equal(parsePositiveIntParam('999999999'), 999999999);
    assert.equal(parsePositiveIntParam(['7', '8']), 7);
  });

  it('rejects zero, negative, non-numeric, floating point, SQL injection, and overflow values', () => {
    assert.equal(parsePositiveIntParam(undefined), null);
    assert.equal(parsePositiveIntParam(''), null);
    assert.equal(parsePositiveIntParam('0'), null);
    assert.equal(parsePositiveIntParam('-5'), null);
    assert.equal(parsePositiveIntParam('1.5'), null);
    assert.equal(parsePositiveIntParam('abc'), null);
    assert.equal(parsePositiveIntParam('1 OR 1=1'), null);
    assert.equal(parsePositiveIntParam('1; DROP TABLE users;--'), null);
    assert.equal(parsePositiveIntParam('9007199254740993'), null);
    assert.equal(parsePositiveIntParam('12345678901234567890'), null);
  });
});

describe('Logging — redactSensitive', () => {
  it('redacts sensitive credentials deeply across nested objects and arrays', () => {
    const input = {
      email: 'user@luckydraw.vn',
      password: 'plain-password',
      nested: {
        authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9',
        token: 'jwt-secret-token',
        otp: '123456',
        safeField: 'visible',
      },
      items: [{ secret: 'top-secret', label: 'ok' }],
    };

    const output = redactSensitive(input) as Record<string, unknown>;
    assert.equal(output.email, 'user@luckydraw.vn');
    assert.equal(output.password, '[REDACTED]');
    assert.deepEqual(output.nested, {
      authorization: '[REDACTED]',
      token: '[REDACTED]',
      otp: '[REDACTED]',
      safeField: 'visible',
    });
    assert.deepEqual(output.items, [{ secret: '[REDACTED]', label: 'ok' }]);
  });
});

describe('Security Middleware — securityHeaders & createRateLimiter', () => {
  it('sets OWASP security headers and removes X-Powered-By', () => {
    const mock = createMockResponse();
    let nextCalled = false;

    securityHeaders({} as Request, mock.response, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(mock.removed.has('x-powered-by'), true);
    assert.equal(mock.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(mock.headers.get('x-frame-options'), 'DENY');
    assert.equal(mock.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(mock.headers.get('content-security-policy')?.includes("default-src 'none'"));
    assert.ok(mock.headers.get('permissions-policy')?.includes('camera=()'));
  });

  it('enforces rate limit threshold, sets Retry-After on 429, and supports reset & bypass', () => {
    const previousDisable = process.env.DISABLE_RATE_LIMIT;
    delete process.env.DISABLE_RATE_LIMIT;

    try {
      const limiter = createRateLimiter({
        name: 'unit-test-limiter',
        windowMs: 60_000,
        maxRequests: 2,
      });

      const req = {
        ip: '203.0.113.10',
        originalUrl: '/api/auth/login',
        socket: { remoteAddress: '203.0.113.10' },
      } as unknown as Request;

      // Request 1 & 2 allowed
      for (const expectedRemaining of ['1', '0']) {
        const m = createMockResponse();
        let passed = false;
        limiter(req, m.response, () => {
          passed = true;
        });
        assert.equal(passed, true);
        assert.equal(m.headers.get('x-ratelimit-remaining'), expectedRemaining);
      }

      // Request 3 blocked with 429
      const blocked = createMockResponse();
      let passed3 = false;
      limiter(req, blocked.response, () => {
        passed3 = true;
      });
      assert.equal(passed3, false);
      assert.equal(blocked.getStatus(), 429);
      assert.ok(Number(blocked.headers.get('retry-after')) >= 1);

      // Reset restores quota
      limiter.reset();
      const afterReset = createMockResponse();
      let passedAfterReset = false;
      limiter(req, afterReset.response, () => {
        passedAfterReset = true;
      });
      assert.equal(passedAfterReset, true);

      // DISABLE_RATE_LIMIT=true bypasses limiter
      process.env.DISABLE_RATE_LIMIT = 'true';
      const bypassed = createMockResponse();
      let passedBypass = false;
      limiter(req, bypassed.response, () => {
        passedBypass = true;
      });
      assert.equal(passedBypass, true);
    } finally {
      if (previousDisable === undefined) {
        delete process.env.DISABLE_RATE_LIMIT;
      } else {
        process.env.DISABLE_RATE_LIMIT = previousDisable;
      }
    }
  });
});

describe('Audit Trail — Canonical JSON & Tamper-Evident SHA-256 Hash Chain', () => {
  it('canonicalJson produces identical strings regardless of JSONB object key ordering', () => {
    const a = canonicalJson({ b: 2, a: 1, nested: { z: true, m: 'ok' } });
    const b = canonicalJson({ nested: { m: 'ok', z: true }, a: 1, b: 2 });
    assert.equal(a, b);
    assert.equal(a, '{"a":1,"b":2,"nested":{"m":"ok","z":true}}');
  });

  it('normalizeIpAddress strips IPv4-mapped IPv6 prefix and sanitizes malformed IPs', () => {
    assert.equal(normalizeIpAddress('::ffff:192.168.1.5'), '192.168.1.5');
    assert.equal(normalizeIpAddress('::1'), '::1');
    assert.equal(normalizeIpAddress('not-an-ip; DROP TABLE'), '127.0.0.1');
    assert.equal(normalizeIpAddress(null), null);
  });

  it('verifyHashChainRows validates intact chain and detects tampering in payload or prev_hash', () => {
    const data1 = { total: 100000, order_code: 'ORD-1' };
    const hash1 = computeAuditEntryHash({
      prevHash: AUDIT_GENESIS_HASH,
      actorUserId: 1,
      action: 'CREATE_ORDER',
      entityType: 'ORDER',
      entityId: 'ORD-1',
      newData: canonicalJson(data1),
    });

    const data2 = { status: 'confirmed', amount: 100000 };
    const hash2 = computeAuditEntryHash({
      prevHash: hash1,
      actorUserId: 1,
      action: 'PAYMENT_QR_SIMULATION_SUCCESS',
      entityType: 'PAYMENT',
      entityId: 'PAY-1',
      newData: canonicalJson(data2),
    });

    const rows = [
      {
        audit_id: 1,
        actor_user_id: 1,
        action: 'CREATE_ORDER',
        entity_type: 'ORDER',
        entity_id: 'ORD-1',
        // Reordered keys simulating PostgreSQL JSONB serialization
        new_data: { order_code: 'ORD-1', total: 100000 },
        prev_hash: AUDIT_GENESIS_HASH,
        entry_hash: hash1,
      },
      {
        audit_id: 2,
        actor_user_id: 1,
        action: 'PAYMENT_QR_SIMULATION_SUCCESS',
        entity_type: 'PAYMENT',
        entity_id: 'PAY-1',
        new_data: { amount: 100000, status: 'confirmed' },
        prev_hash: hash1,
        entry_hash: hash2,
      },
    ];

    const intactResult = verifyHashChainRows(rows);
    assert.deepEqual(intactResult, {
      intact: true,
      checkedRecords: 2,
      brokenAtAuditId: null,
    });

    // Tamper with record #1 payload -> entry_hash mismatch
    const tamperedPayload = [
      { ...rows[0], new_data: { order_code: 'ORD-1', total: 999999 } },
      rows[1],
    ];
    const tamperedPayloadRes = verifyHashChainRows(tamperedPayload);
    assert.equal(tamperedPayloadRes.intact, false);
    assert.equal(tamperedPayloadRes.brokenAtAuditId, 1);
    assert.equal(tamperedPayloadRes.reason, 'entry_hash mismatch');

    // Break prev_hash link on record #2 -> prev_hash mismatch
    const brokenLink = [
      rows[0],
      { ...rows[1], prev_hash: 'f'.repeat(64) },
    ];
    const brokenLinkRes = verifyHashChainRows(brokenLink);
    assert.equal(brokenLinkRes.intact, false);
    assert.equal(brokenLinkRes.brokenAtAuditId, 2);
    assert.equal(brokenLinkRes.reason, 'prev_hash mismatch');
  });
});
