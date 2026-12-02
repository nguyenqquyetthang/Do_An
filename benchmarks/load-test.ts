import 'dotenv/config';
import { performance } from 'node:perf_hooks';
import {
  apiRequest,
  buildFutureSchedule,
  loginAs,
  startTestServer,
  type TestServerHandle,
} from '../tests/helpers/http.js';

interface BenchmarkResult {
  scenario: string;
  requests: number;
  concurrency: number;
  successes: number;
  expectedConflicts: number;
  errors: number;
  totalDurationMs: number;
  rps: number;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  slaTargetP95Ms: number;
  passed: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 100) / 100;
}

async function runConcurrentLoad({
  scenario,
  totalRequests,
  concurrency,
  slaTargetP95Ms,
  task,
}: {
  scenario: string;
  totalRequests: number;
  concurrency: number;
  slaTargetP95Ms: number;
  task: (index: number) => Promise<'ok' | 'conflict' | 'error'>;
}): Promise<BenchmarkResult> {
  const latencies: number[] = [];
  let successes = 0;
  let expectedConflicts = 0;
  let errors = 0;
  let cursor = 0;

  const startedAt = performance.now();

  const workers = Array.from({ length: Math.min(concurrency, totalRequests) }, async () => {
    while (true) {
      const current = cursor;
      cursor += 1;
      if (current >= totalRequests) break;

      const t0 = performance.now();
      try {
        const outcome = await task(current);
        if (outcome === 'ok') successes += 1;
        else if (outcome === 'conflict') expectedConflicts += 1;
        else errors += 1;
      } catch {
        errors += 1;
      }
      latencies.push(performance.now() - t0);
    }
  });

  await Promise.all(workers);
  const totalDurationMs = performance.now() - startedAt;
  latencies.sort((a, b) => a - b);

  const avgMs = latencies.length > 0
    ? latencies.reduce((sum, v) => sum + v, 0) / latencies.length
    : 0;
  const p95Ms = percentile(latencies, 95);

  return {
    scenario,
    requests: totalRequests,
    concurrency,
    successes,
    expectedConflicts,
    errors,
    totalDurationMs: Math.round(totalDurationMs * 100) / 100,
    rps: Math.round((totalRequests / (totalDurationMs / 1000)) * 100) / 100,
    minMs: Math.round((latencies[0] ?? 0) * 100) / 100,
    avgMs: Math.round(avgMs * 100) / 100,
    p50Ms: percentile(latencies, 50),
    p95Ms,
    p99Ms: percentile(latencies, 99),
    slaTargetP95Ms,
    passed: errors === 0 && p95Ms <= slaTargetP95Ms,
  };
}

async function main() {
  const externalBaseUrl = process.env.BASE_URL?.trim();
  const requests = Number(process.env.BENCHMARK_REQUESTS ?? 100);
  const concurrency = Number(process.env.BENCHMARK_CONCURRENCY ?? 20);

  let localServer: TestServerHandle | null = null;
  const baseUrl = externalBaseUrl || (await (async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('Set DATABASE_URL (or BASE_URL pointing to a running server) before running benchmarks.');
    }
    localServer = await startTestServer({ disableRateLimit: true });
    return localServer.baseUrl;
  })());

  console.log(`\n=== LuckyDraw Performance Benchmark ===`);
  console.log(`Target: ${baseUrl} | Requests/scenario: ${requests} | Concurrency: ${concurrency}\n`);

  const results: BenchmarkResult[] = [];

  try {
    const admin = await loginAs(baseUrl, 'admin@luckydraw.vn', 'admin123');
    const operator = await loginAs(baseUrl, 'operator@luckydraw.vn', 'admin123');
    const buyer = await loginAs(baseUrl, 'user@luckydraw.vn', 'user123');

    // Scenario 1: Health endpoint baseline
    results.push(await runConcurrentLoad({
      scenario: 'GET /api/health (DB SELECT 1)',
      totalRequests: requests,
      concurrency,
      slaTargetP95Ms: 100,
      task: async () => {
        const res = await apiRequest(baseUrl, '/api/health');
        return res.status === 200 ? 'ok' : 'error';
      },
    }));

    // Scenario 2: Bulk create program with 1,000 tickets (tests generate_series optimization)
    let benchProgramId = 0;
    const bulkStart = performance.now();
    const bulkCode = `BENCH-${Date.now().toString(36).toUpperCase()}`;
    const createRes = await apiRequest<{ program_id: number }>(baseUrl, '/api/admin/programs', {
      method: 'POST',
      token: admin.token,
      body: {
        programCode: bulkCode,
        programName: `Benchmark 1000 Vé ${bulkCode}`,
        ticketPrice: 10000,
        totalTickets: 1000,
        ...buildFutureSchedule(),
        prizeName: 'Giải Benchmark',
        prizeValue: 10_000_000,
        status: 'pending_review',
      },
    });
    const bulkMs = Math.round((performance.now() - bulkStart) * 100) / 100;
    benchProgramId = Number(createRes.body.program_id);
    results.push({
      scenario: 'POST /api/admin/programs (1,000 tickets bulk insert)',
      requests: 1,
      concurrency: 1,
      successes: createRes.status === 201 ? 1 : 0,
      expectedConflicts: 0,
      errors: createRes.status === 201 ? 0 : 1,
      totalDurationMs: bulkMs,
      rps: Math.round((1000 / Math.max(bulkMs, 1)) * 100) / 100,
      minMs: bulkMs,
      avgMs: bulkMs,
      p50Ms: bulkMs,
      p95Ms: bulkMs,
      p99Ms: bulkMs,
      slaTargetP95Ms: 500,
      passed: createRes.status === 201 && bulkMs <= 500,
    });

    // Activate benchmark program for ticket listing & contention tests
    await apiRequest(baseUrl, `/api/admin/programs/${benchProgramId}/operators`, {
      method: 'POST',
      token: admin.token,
      body: { operatorUserId: operator.user.userId },
    });
    await apiRequest(baseUrl, `/api/admin/programs/${benchProgramId}/status`, {
      method: 'PATCH',
      token: admin.token,
      body: { status: 'upcoming' },
    });

    // Scenario 3: Program catalog listing
    results.push(await runConcurrentLoad({
      scenario: 'GET /api/programs (enriched catalog)',
      totalRequests: requests,
      concurrency,
      slaTargetP95Ms: 250,
      task: async () => {
        const res = await apiRequest(baseUrl, '/api/programs');
        return res.status === 200 ? 'ok' : 'error';
      },
    }));

    // Scenario 4: 1,000-ticket ledger read
    results.push(await runConcurrentLoad({
      scenario: 'GET /api/programs/:id/tickets (1,000 rows)',
      totalRequests: requests,
      concurrency,
      slaTargetP95Ms: 250,
      task: async () => {
        const res = await apiRequest(baseUrl, `/api/programs/${benchProgramId}/tickets`, {
          token: buyer.token,
        });
        return res.status === 200 ? 'ok' : 'error';
      },
    }));

    // Scenario 5: Admin dashboard aggregated stats
    results.push(await runConcurrentLoad({
      scenario: 'GET /api/admin/stats (aggregated KPIs)',
      totalRequests: Math.max(20, Math.floor(requests / 2)),
      concurrency: Math.min(concurrency, 10),
      slaTargetP95Ms: 300,
      task: async () => {
        const res = await apiRequest(baseUrl, '/api/admin/stats', { token: admin.token });
        return res.status === 200 ? 'ok' : 'error';
      },
    }));

    // Scenario 6: High-contention concurrent ticket hold on the same ticket ("0001")
    results.push(await runConcurrentLoad({
      scenario: 'POST /api/programs/:id/hold (same-ticket contention)',
      totalRequests: 30,
      concurrency: 30,
      slaTargetP95Ms: 500,
      task: async () => {
        const res = await apiRequest(baseUrl, `/api/programs/${benchProgramId}/hold`, {
          method: 'POST',
          token: buyer.token,
          body: { ticketNumbers: ['0001'] },
        });
        if (res.status === 201) return 'ok';
        if (res.status === 409) return 'conflict';
        return 'error';
      },
    }));

    // Print Markdown-friendly summary table
    console.log('| Scenario | Reqs | Conc | OK | 409 | Err | RPS | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | SLA p95 | Status |');
    console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
    for (const r of results) {
      console.log(
        `| ${r.scenario} | ${r.requests} | ${r.concurrency} | ${r.successes} | ${r.expectedConflicts} | ${r.errors} | ${r.rps} | ${r.avgMs} | ${r.p50Ms} | ${r.p95Ms} | ${r.p99Ms} | <=${r.slaTargetP95Ms}ms | ${r.passed ? 'PASS' : 'WARN'} |`,
      );
    }

    const failed = results.filter((r) => r.errors > 0);
    if (failed.length > 0) {
      console.error(`\n${failed.length} benchmark scenario(s) had unexpected errors.`);
      process.exitCode = 1;
    }
  } finally {
    if (localServer) {
      await localServer.close();
      const { closeDatabaseConnection } = await import('../backend/src/db.js');
      await closeDatabaseConnection();
    }
  }
}

void main();
