import type { AddressInfo } from 'node:net';
import type http from 'node:http';

// Ensure test env defaults before importing backend modules
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = 'luckydraw-integration-test-secret-key-2026';
}

export interface ApiResponse<T = Record<string, unknown>> {
  status: number;
  headers: Headers;
  body: T;
}

export interface TestServerHandle {
  baseUrl: string;
  server: http.Server;
  close: () => Promise<void>;
}

export async function startTestServer(options: { disableRateLimit?: boolean } = {}): Promise<TestServerHandle> {
  if (options.disableRateLimit !== false) {
    process.env.DISABLE_RATE_LIMIT = 'true';
  }
  const { app } = await import('../../backend/src/app.js');
  const server = await new Promise<http.Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    server,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

export async function apiRequest<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  return {
    status: response.status,
    headers: response.headers,
    body: parsed as T,
  };
}

export async function loginAs(
  baseUrl: string,
  email: string,
  password: string,
): Promise<{ token: string; user: { userId: number; role: string; email: string } }> {
  const res = await apiRequest<{
    token: string;
    user: { userId: number; role: string; email: string };
    error?: string;
  }>(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });

  if (res.status !== 200 || !res.body?.token) {
    throw new Error(`Login failed for ${email} (HTTP ${res.status}): ${JSON.stringify(res.body)}`);
  }
  return {
    token: res.body.token,
    user: {
      ...res.body.user,
      userId: Number(res.body.user.userId),
    },
  };
}

export function buildFutureSchedule() {
  const now = Date.now();
  return {
    startTime: new Date(now - 5 * 60_000).toISOString(),
    endTime: new Date(now + 60 * 60_000).toISOString(),
    drawTime: new Date(now + 2 * 60 * 60_000).toISOString(),
  };
}
