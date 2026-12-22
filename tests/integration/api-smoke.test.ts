import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type http from 'node:http';

const integrationEnabled = process.env.RUN_INTEGRATION_TESTS === '1';

describe(
  'API smoke tests',
  { skip: integrationEnabled ? false : 'Set RUN_INTEGRATION_TESTS=1 to opt into database-backed API tests' },
  () => {
    let server: http.Server;
    let baseUrl: string;
    let closeDatabaseConnection: (() => Promise<void>) | undefined;

    before(async () => {
      process.env.JWT_SECRET ??= 'integration-test-jwt-secret-that-is-at-least-32-characters';
      await import('dotenv/config');
      if (!process.env.DATABASE_URL) {
        throw new Error('DATABASE_URL is required when RUN_INTEGRATION_TESTS=1.');
      }

      const [{ app }, database] = await Promise.all([
        import('../../backend/src/app.js'),
        import('../../backend/src/db.js'),
      ]);
      closeDatabaseConnection = database.closeDatabaseConnection;
      server = await new Promise<http.Server>((resolve) => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
      });
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
    });

    after(async () => {
      if (server) {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      }
      await closeDatabaseConnection?.();
    });

    it('reports API and PostgreSQL health', async () => {
      const response = await fetch(`${baseUrl}/api/health`);
      const body = await response.json() as { status: string; database: string };

      assert.equal(response.status, 200);
      assert.deepEqual(body, { status: 'ok', database: 'connected' });
    });

    it('rejects unauthenticated and unauthorized access to buyer routes', async () => {
      const anonymous = await fetch(`${baseUrl}/api/me/orders`);
      assert.equal(anonymous.status, 401);

      const { issueToken } = await import('../../backend/src/middleware/auth.js');
      const adminToken = issueToken(1, 'ADMIN');
      const forbidden = await fetch(`${baseUrl}/api/me/orders`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(forbidden.status, 403);
    });
  },
);
