import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../types/http.js';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { pool } from '../db.js';
import { logEvent } from './logger.js';

export function issueToken(userId: number, role: string) {
  return jwt.sign({ role }, config.jwtSecret, {
    algorithm: 'HS256',
    subject: String(userId),
    expiresIn: '8h',
  });
}

async function resolveActiveUserFromToken(token: string): Promise<
  | { ok: true; user: { userId: number; role: string } }
  | { ok: false; status: 401 | 403; error: string; reason: string }
> {
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch {
    return {
      ok: false,
      status: 401,
      error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
      reason: 'invalid_or_expired_jwt',
    };
  }

  if (typeof payload.sub !== 'string' || typeof payload.role !== 'string') {
    return {
      ok: false,
      status: 401,
      error: 'Phiên đăng nhập không hợp lệ.',
      reason: 'malformed_jwt_payload',
    };
  }

  const userId = Number(payload.sub);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return {
      ok: false,
      status: 401,
      error: 'Phiên đăng nhập không hợp lệ.',
      reason: 'invalid_jwt_subject',
    };
  }

  // Always verify live user status and current role against PostgreSQL
  // so account lockouts and role revocations take effect immediately.
  const result = await pool.query(
    `SELECT u.status, r.role_name
     FROM users u
     JOIN roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1`,
    [userId],
  );
  const account = result.rows[0];
  if (!account) {
    return {
      ok: false,
      status: 401,
      error: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.',
      reason: 'user_not_found',
    };
  }
  if (account.status !== 'active') {
    return {
      ok: false,
      status: 401,
      error: 'Tài khoản đã bị khóa hoặc tạm ngừng hoạt động.',
      reason: `account_${account.status}`,
    };
  }

  return {
    ok: true,
    user: { userId, role: account.role_name },
  };
}

export function requireAuth(request: AuthenticatedRequest, response: Response, next: NextFunction) {
  const header = request.header('authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;

  if (!token) {
    response.status(401).json({ error: 'Bạn cần đăng nhập để thực hiện thao tác này.' });
    return;
  }

  resolveActiveUserFromToken(token)
    .then((outcome) => {
      if (!outcome.ok) {
        logEvent('SECURITY', 'auth_rejected', {
          requestId: request.requestId,
          path: request.originalUrl.split('?')[0],
          reason: outcome.reason,
        });
        response.status(outcome.status).json({ error: outcome.error });
        return;
      }
      request.user = outcome.user;
      next();
    })
    .catch(next);
}

/**
 * Soft authentication middleware for public endpoints that optionally tailor output
 * (e.g., marking buyer's own tickets or allowing Admin/Organizer preview).
 */
export function optionalAuth(request: AuthenticatedRequest, _response: Response, next: NextFunction) {
  const header = request.header('authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
  if (!token) {
    next();
    return;
  }
  resolveActiveUserFromToken(token)
    .then((outcome) => {
      if (outcome.ok) {
        request.user = outcome.user;
      }
      next();
    })
    .catch(() => next());
}

export function requireBuyer(request: AuthenticatedRequest, response: Response, next: NextFunction) {
  if (request.user?.role !== 'USER') {
    response.status(403).json({ error: 'Chức năng này chỉ dành cho tài khoản người mua.' });
    return;
  }
  next();
}

export function requireAdmin(request: AuthenticatedRequest, response: Response, next: NextFunction) {
  if (request.user?.role !== 'ADMIN') {
    response.status(403).json({ error: 'Bạn không có quyền quản trị.' });
    return;
  }
  next();
}

export function requireProgramManager(request: AuthenticatedRequest, response: Response, next: NextFunction) {
  if (request.user?.role !== 'ADMIN' && request.user?.role !== 'ORGANIZER') {
    response.status(403).json({ error: 'Chỉ người tạo chương trình hoặc quản trị viên mới có quyền này.' });
    return;
  }
  next();
}

export function requireDrawOperator(request: AuthenticatedRequest, response: Response, next: NextFunction) {
  if (request.user?.role !== 'ADMIN' && request.user?.role !== 'DRAW_OPERATOR') {
    response.status(403).json({ error: 'Chỉ quản trị viên hoặc ban tổ chức quay thưởng mới có quyền này.' });
    return;
  }
  next();
}

export function asyncRoute(handler: (request: AuthenticatedRequest, response: Response) => Promise<void>) {
  return (request: AuthenticatedRequest, response: Response, next: NextFunction) => {
    handler(request, response).catch(next);
  };
}
