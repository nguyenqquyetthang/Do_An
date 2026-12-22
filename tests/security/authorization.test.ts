import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../backend/src/types/http.js';

process.env.JWT_SECRET ??= 'security-test-jwt-secret-that-is-at-least-32-characters';

const {
  requireAdmin,
  requireBuyer,
  requireDrawOperator,
  requireProgramManager,
} = await import('../../backend/src/middleware/auth.js');

function runGuard(
  guard: (request: AuthenticatedRequest, response: Response, next: () => void) => void,
  role: string,
) {
  let statusCode = 200;
  let nextCalled = false;
  const request = { user: { userId: 7, role } } as AuthenticatedRequest;
  const response = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json() {
      return this;
    },
  } as unknown as Response;

  guard(request, response, () => {
    nextCalled = true;
  });

  return { statusCode, nextCalled };
}

describe('role authorization guards', () => {
  it('allows buyer-only routes for USER and rejects other roles', () => {
    assert.deepEqual(runGuard(requireBuyer, 'USER'), { statusCode: 200, nextCalled: true });
    assert.deepEqual(runGuard(requireBuyer, 'ADMIN'), { statusCode: 403, nextCalled: false });
  });

  it('allows only ADMIN on admin routes', () => {
    assert.deepEqual(runGuard(requireAdmin, 'ADMIN'), { statusCode: 200, nextCalled: true });
    assert.deepEqual(runGuard(requireAdmin, 'ORGANIZER'), { statusCode: 403, nextCalled: false });
  });

  it('allows ADMIN and ORGANIZER on program-management routes', () => {
    assert.deepEqual(runGuard(requireProgramManager, 'ADMIN'), { statusCode: 200, nextCalled: true });
    assert.deepEqual(runGuard(requireProgramManager, 'ORGANIZER'), { statusCode: 200, nextCalled: true });
    assert.deepEqual(runGuard(requireProgramManager, 'DRAW_OPERATOR'), { statusCode: 403, nextCalled: false });
  });

  it('allows ADMIN and DRAW_OPERATOR on draw-operator routes', () => {
    assert.deepEqual(runGuard(requireDrawOperator, 'ADMIN'), { statusCode: 200, nextCalled: true });
    assert.deepEqual(runGuard(requireDrawOperator, 'DRAW_OPERATOR'), { statusCode: 200, nextCalled: true });
    assert.deepEqual(runGuard(requireDrawOperator, 'ORGANIZER'), { statusCode: 403, nextCalled: false });
  });
});
