import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../types/http.js';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'SECURITY';

const SENSITIVE_KEYS = new Set([
  'password',
  'newpassword',
  'confirmpassword',
  'password_hash',
  'token',
  'authorization',
  'otp',
  'secret',
  'smtp_app_password',
  'cloudinary_api_secret',
  'jwt_secret',
]);

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : redactSensitive(item);
    }
    return output;
  }
  return value;
}

const logToFile = process.env.LOG_TO_FILE === 'true';
const logFilePath = process.env.LOG_FILE_PATH || path.resolve(process.cwd(), 'logs', 'app.log');

function appendToLogFile(line: string): void {
  if (!logToFile) return;
  try {
    fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
    fs.appendFileSync(logFilePath, `${line}\n`, { encoding: 'utf8' });
  } catch {
    // Do not crash request flow on log disk errors
  }
}

export function logEvent(level: LogLevel, event: string, context: Record<string, unknown> = {}): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...(redactSensitive(context) as Record<string, unknown>),
  };
  const serialized = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(serialized);
  } else if (level === 'WARN' || level === 'SECURITY') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
  appendToLogFile(serialized);
}

export function requestLogger(
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): void {
  const existingId = request.header('x-request-id');
  const requestId = existingId && /^[A-Za-z0-9_.-]{4,64}$/.test(existingId)
    ? existingId
    : crypto.randomUUID();

  request.requestId = requestId;
  response.setHeader('X-Request-Id', requestId);

  const startedAt = process.hrtime.bigint();

  response.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const statusCode = response.statusCode;
    const level: LogLevel = statusCode >= 500
      ? 'ERROR'
      : statusCode === 401 || statusCode === 403 || statusCode === 429
        ? 'SECURITY'
        : statusCode >= 400
          ? 'WARN'
          : 'INFO';

    logEvent(level, 'http_request', {
      requestId,
      method: request.method,
      path: request.originalUrl.split('?')[0],
      statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      ip: request.ip || request.socket.remoteAddress || 'unknown',
      userId: request.user?.userId ?? null,
      role: request.user?.role ?? null,
      userAgent: request.headers['user-agent'] ?? null,
    });
  });

  next();
}
