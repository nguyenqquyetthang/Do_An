import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AuthenticatedRequest } from '../../backend/src/types/http.js';

process.env.JWT_SECRET ??= 'unit-test-jwt-secret-that-is-at-least-32-characters';

const {
  issueToken,
  requireAuth,
} = await import('../../backend/src/middleware/auth.js');

function createResponse() {
  let statusCode = 200;
  let body: unknown;

  const response = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  } as unknown as Response;

  return {
    response,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('authentication middleware', () => {
  it('issues a token carrying the expected user id and role', () => {
    const token = issueToken(42, 'USER');
    let nextCalled = false;
    const request = {
      header: () => `Bearer ${token}`,
    } as unknown as AuthenticatedRequest;
    const mock = createResponse();

    requireAuth(request, mock.response, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.deepEqual(request.user, { userId: 42, role: 'USER' });
  });

  it('rejects a missing or invalid token with 401', () => {
    const forgedToken = jwt.sign(
      { role: 'ADMIN' },
      'different-test-signing-secret',
      { algorithm: 'HS256', subject: '1' },
    );

    for (const authorization of [undefined, 'Bearer invalid-token', `Bearer ${forgedToken}`]) {
      let nextCalled = false;
      const request = {
        header: () => authorization,
      } as unknown as AuthenticatedRequest;
      const mock = createResponse();

      requireAuth(request, mock.response, () => {
        nextCalled = true;
      });

      assert.equal(nextCalled, false);
      assert.equal(mock.getStatus(), 401);
      assert.equal(typeof (mock.getBody() as { error?: unknown }).error, 'string');
    }
  });
});
