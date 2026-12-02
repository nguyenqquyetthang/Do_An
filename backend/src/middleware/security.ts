import type { NextFunction, Request, Response } from 'express';
import { logEvent } from './logger.js';

/**
 * Sets OWASP-recommended HTTP security headers (Helmet-equivalent without external dependency).
 */
export function securityHeaders(_request: Request, response: Response, next: NextFunction): void {
  response.removeHeader('X-Powered-By');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('X-XSS-Protection', '0');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  );
  if (process.env.NODE_ENV === 'production') {
    response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

export interface RateLimitOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  message?: string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * In-memory fixed/sliding-window IP rate limiter for API & authentication endpoints.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();

  // Periodically prune expired buckets to avoid memory growth
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  cleanupTimer.unref();

  const middleware = (request: Request, response: Response, next: NextFunction): void => {
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      next();
      return;
    }

    const now = Date.now();
    const clientIp = (request.ip || request.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
    const key = `${options.name}:${clientIp}`;
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    response.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    response.setHeader('X-RateLimit-Remaining', String(remaining));
    response.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.maxRequests) {
      response.setHeader('Retry-After', String(retryAfterSec));
      logEvent('SECURITY', 'rate_limit_exceeded', {
        limiter: options.name,
        ip: clientIp,
        path: request.originalUrl.split('?')[0],
        count: bucket.count,
      });
      response.status(429).json({
        error: options.message ?? 'Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };

  return Object.assign(middleware, {
    reset: () => buckets.clear(),
  });
}

/**
 * Validates that a route parameter is a positive integer string (prevents PostgreSQL 22P02 500s).
 */
export function parsePositiveIntParam(value: string | string[] | undefined, fieldLabel = 'ID'): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !/^\d{1,18}$/.test(raw)) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  void fieldLabel;
  return parsed;
}
