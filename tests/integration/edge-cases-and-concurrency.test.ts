import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  apiRequest,
  buildFutureSchedule,
  loginAs,
  startTestServer,
  type TestServerHandle,
} from '../helpers/http.js';

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe(
  'Edge Cases & Concurrency — Race Conditions, Deadlocks, Expiry & Business Guardrails',
  { skip: !hasDatabase ? 'Set DATABASE_URL to run concurrency & edge-case tests against PostgreSQL' : false },
  () => {
    let server: TestServerHandle;
    let adminToken: string;
    let organizerToken: string;
    let operatorToken: string;
    let operatorUserId: number;
    let buyerToken: string;
    let activeProgramId: number;
    const tempBuyerTokens: string[] = [];
    const tempBuyerIds: number[] = [];

    before(async () => {
      server = await startTestServer({ disableRateLimit: true });

      const admin = await loginAs(server.baseUrl, 'admin@luckydraw.vn', 'admin123');
      adminToken = admin.token;

      const organizer = await loginAs(server.baseUrl, 'organizer@luckydraw.vn', 'organizer123');
      organizerToken = organizer.token;

      const operator = await loginAs(server.baseUrl, 'operator@luckydraw.vn', 'admin123');
      operatorToken = operator.token;
      operatorUserId = operator.user.userId;

      const buyer = await loginAs(server.baseUrl, 'user@luckydraw.vn', 'user123');
      buyerToken = buyer.token;

      // Provision 25 verified buyer accounts for genuine multi-user concurrency race testing
      const { pool } = await import('../../backend/src/db.js');
      const { issueToken } = await import('../../backend/src/middleware/auth.js');
      const runTag = Date.now().toString(36);
      const roleRow = await pool.query(`SELECT role_id FROM roles WHERE role_name = 'USER'`);
      const userRoleId = Number(roleRow.rows[0].role_id);

      for (let i = 1; i <= 25; i += 1) {
        const username = `race_${runTag}_${i}`;
        const email = `${username}@test.luckydraw.vn`;
        const inserted = await pool.query(
          `INSERT INTO users (
             role_id, username, email, password_hash, full_name,
             phone, address, preferred_contact_method, status, email_verified
           )
           VALUES ($1, $2, $3, '$2b$10$pCmainLKMjCh4CIn/M4BvOK5tdwx4Tkmx.Ix4z95NLdiRkKz8.bca', $4,
                   '0900000001', 'Hà Nội', 'phone', 'active', true)
           RETURNING user_id, username, email`,
          [userRoleId, username, email, `Race Tester ${i}`],
        );
        const userId = Number(inserted.rows[0].user_id);
        tempBuyerIds.push(userId);
        tempBuyerTokens.push(issueToken(userId, 'USER'));
      }

      // Create and activate a dedicated program for concurrency & expiry tests
      const code = `RACE-${runTag.toUpperCase()}`;
      const createRes = await apiRequest<{ program_id: number }>(
        server.baseUrl,
        '/api/admin/programs',
        {
          method: 'POST',
          token: adminToken,
          body: {
            programCode: code,
            programName: `Chương trình Race ${code}`,
            ticketPrice: 20000,
            totalTickets: 50,
            ...buildFutureSchedule(),
            prizeName: 'Giải Race Test',
            prizeValue: 1_000_000,
            status: 'pending_review',
          },
        },
      );
      assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
      activeProgramId = Number(createRes.body.program_id);

      await apiRequest(server.baseUrl, `/api/admin/programs/${activeProgramId}/operators`, {
        method: 'POST',
        token: adminToken,
        body: { operatorUserId },
      });
      const approveRes = await apiRequest(server.baseUrl, `/api/admin/programs/${activeProgramId}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'upcoming' },
      });
      assert.equal(approveRes.status, 200);
    });

    after(async () => {
      // Mark temporary test accounts inactive without deleting (preserves audit_logs FK & hash chain)
      if (tempBuyerIds.length > 0) {
        const { pool } = await import('../../backend/src/db.js');
        await pool.query(`UPDATE users SET status = 'inactive' WHERE user_id = ANY($1::bigint[])`, [tempBuyerIds]);
      }
      if (server) {
        await server.close();
      }
      const { closeDatabaseConnection } = await import('../../backend/src/db.js');
      await closeDatabaseConnection();
    });

    it('Concurrency 1: 25 simultaneous buyers racing for ticket "01" -> exactly 1 wins (201), 24 get 409 with takenNumbers', async () => {
      const results = await Promise.all(
        tempBuyerTokens.map((token) =>
          apiRequest<{ tickets?: unknown[]; takenNumbers?: string[]; error?: string }>(
            server.baseUrl,
            `/api/programs/${activeProgramId}/hold`,
            {
              method: 'POST',
              token,
              body: { ticketNumbers: ['01'] },
            },
          ),
        ),
      );

      const winners = results.filter((r) => r.status === 201);
      const conflicts = results.filter((r) => r.status === 409);
      const unexpected = results.filter((r) => r.status !== 201 && r.status !== 409);

      assert.equal(unexpected.length, 0, `Unexpected statuses: ${JSON.stringify(unexpected)}`);
      assert.equal(winners.length, 1, `Expected exactly 1 winner, got ${winners.length}`);
      assert.equal(conflicts.length, 24, `Expected 24 conflicts, got ${conflicts.length}`);
      for (const conflict of conflicts) {
        assert.ok(
          Array.isArray(conflict.body.takenNumbers) && conflict.body.takenNumbers.includes('01'),
          `Conflict must include takenNumbers ['01'], got: ${JSON.stringify(conflict.body)}`,
        );
      }
    });

    it('Concurrency 2: Cross-order ticket locks ([02, 03] vs [03, 02]) complete cleanly without PostgreSQL deadlock', async () => {
      const [resA, resB] = await Promise.all([
        apiRequest(server.baseUrl, `/api/programs/${activeProgramId}/hold`, {
          method: 'POST',
          token: tempBuyerTokens[0],
          body: { ticketNumbers: ['02', '03'] },
        }),
        apiRequest(server.baseUrl, `/api/programs/${activeProgramId}/hold`, {
          method: 'POST',
          token: tempBuyerTokens[1],
          body: { ticketNumbers: ['03', '02'] },
        }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      assert.deepEqual(statuses, [201, 409], `Expected [201, 409] without deadlock, got ${JSON.stringify(statuses)}`);
    });

    it('Concurrency 3: 10 parallel payment requests with identical Idempotency-Key create only 1 payment row', async () => {
      const hold = await apiRequest(server.baseUrl, `/api/programs/${activeProgramId}/hold`, {
        method: 'POST',
        token: buyerToken,
        body: { ticketNumbers: ['10'] },
      });
      assert.equal(hold.status, 201);

      const orderRes = await apiRequest<{ order: { order_id: number } }>(
        server.baseUrl,
        '/api/orders',
        {
          method: 'POST',
          token: buyerToken,
          body: { programId: activeProgramId, ticketNumbers: ['10'] },
        },
      );
      assert.equal(orderRes.status, 201);
      const orderId = Number(orderRes.body.order.order_id);

      const sharedKey = `race-pay-${crypto.randomUUID()}`;
      const payResults = await Promise.all(
        Array.from({ length: 10 }, () =>
          apiRequest<{ order?: { status: string }; payment?: { payment_id: number } }>(
            server.baseUrl,
            `/api/orders/${orderId}/pay`,
            {
              method: 'POST',
              token: buyerToken,
              headers: { 'Idempotency-Key': sharedKey },
              body: { paymentMethod: 'qr_simulation' },
            },
          ),
        ),
      );

      for (const r of payResults) {
        assert.equal(r.status, 200, `Unexpected payment response: ${JSON.stringify(r.body)}`);
        assert.equal(r.body.order?.status, 'confirmed');
      }

      const { pool } = await import('../../backend/src/db.js');
      const countRes = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM payments WHERE order_id = $1`,
        [orderId],
      );
      assert.equal(countRes.rows[0].cnt, 1, 'Exactly one payment row must exist for the order');
    });

    it('Edge Case 1: Expired order rejects payment and releases ticket back to available pool', async () => {
      const hold = await apiRequest(server.baseUrl, `/api/programs/${activeProgramId}/hold`, {
        method: 'POST',
        token: tempBuyerTokens[2],
        body: { ticketNumbers: ['11'] },
      });
      assert.equal(hold.status, 201);

      const orderRes = await apiRequest<{ order: { order_id: number } }>(
        server.baseUrl,
        '/api/orders',
        {
          method: 'POST',
          token: tempBuyerTokens[2],
          body: { programId: activeProgramId, ticketNumbers: ['11'] },
        },
      );
      assert.equal(orderRes.status, 201);
      const expiredOrderId = Number(orderRes.body.order.order_id);

      // Force order expiry in DB
      const { pool } = await import('../../backend/src/db.js');
      await pool.query(
        `UPDATE orders SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute' WHERE order_id = $1`,
        [expiredOrderId],
      );

      const payRes = await apiRequest(server.baseUrl, `/api/orders/${expiredOrderId}/pay`, {
        method: 'POST',
        token: tempBuyerTokens[2],
        body: { paymentMethod: 'qr_simulation' },
      });
      assert.equal(payRes.status, 400);

      // Ticket '11' must now be available for another buyer to hold
      const rehold = await apiRequest(server.baseUrl, `/api/programs/${activeProgramId}/hold`, {
        method: 'POST',
        token: tempBuyerTokens[3],
        body: { ticketNumbers: ['11'] },
      });
      assert.equal(rehold.status, 201, 'Released ticket should be holdable by another buyer');
    });

    it('Edge Case 2: Invalid schedule, invalid numeric path params, and approval without operator are cleanly rejected', async () => {
      // Invalid numeric IDs -> 400 (never 500 PG 22P02)
      const badHold = await apiRequest(server.baseUrl, '/api/programs/not-a-number/hold', {
        method: 'POST',
        token: buyerToken,
        body: { ticketNumbers: ['01'] },
      });
      assert.equal(badHold.status, 400);

      const badStatus = await apiRequest(server.baseUrl, '/api/admin/programs/-5/status', {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'ended' },
      });
      assert.equal(badStatus.status, 400);

      // Invalid schedule: startTime >= endTime -> 400
      const now = Date.now();
      const badSchedule = await apiRequest(server.baseUrl, '/api/admin/programs', {
        method: 'POST',
        token: organizerToken,
        body: {
          programCode: `BADSCHED-${now.toString(36).toUpperCase()}`,
          programName: 'Lịch không hợp lệ',
          ticketPrice: 10000,
          totalTickets: 10,
          startTime: new Date(now + 3600_000).toISOString(),
          endTime: new Date(now + 1800_000).toISOString(),
          prizeName: 'Giải 1',
          prizeValue: 100000,
        },
      });
      assert.equal(badSchedule.status, 400);

      // Program submitted without assigned Draw Operator cannot be approved -> 409
      const noOpCreate = await apiRequest<{ program_id: number }>(server.baseUrl, '/api/admin/programs', {
        method: 'POST',
        token: organizerToken,
        body: {
          programCode: `NOOP-${now.toString(36).toUpperCase()}`,
          programName: 'Chưa gán ban quay thưởng',
          ticketPrice: 10000,
          totalTickets: 10,
          ...buildFutureSchedule(),
          prizeName: 'Giải 1',
          prizeValue: 100000,
          status: 'pending_review',
        },
      });
      assert.equal(noOpCreate.status, 201);
      const noOpProgramId = Number(noOpCreate.body.program_id);

      const approveWithoutOp = await apiRequest(
        server.baseUrl,
        `/api/admin/programs/${noOpProgramId}/status`,
        {
          method: 'PATCH',
          token: adminToken,
          body: { status: 'upcoming' },
        },
      );
      assert.equal(approveWithoutOp.status, 409);
    });

    it('Edge Case 3: Draw blocked when 0 sold tickets, blocked when active pending order exists, and double-draw/status-mutation blocked after completion', async () => {
      const tag = Date.now().toString(36).toUpperCase();
      // Create a closed program with 0 sold tickets
      const emptyProg = await apiRequest<{ program_id: number }>(server.baseUrl, '/api/admin/programs', {
        method: 'POST',
        token: adminToken,
        body: {
          programCode: `ZERO-${tag}`,
          programName: 'Không có vé bán',
          ticketPrice: 10000,
          totalTickets: 10,
          ...buildFutureSchedule(),
          prizeName: 'Giải 1',
          prizeValue: 100000,
          status: 'ended',
        },
      });
      assert.equal(emptyProg.status, 201);
      const emptyProgramId = Number(emptyProg.body.program_id);
      await apiRequest(server.baseUrl, `/api/admin/programs/${emptyProgramId}/operators`, {
        method: 'POST',
        token: adminToken,
        body: { operatorUserId },
      });

      const zeroDraw = await apiRequest(server.baseUrl, `/api/admin/programs/${emptyProgramId}/draw`, {
        method: 'POST',
        token: operatorToken,
        body: { seed: 'SEED-ZERO-TICKETS-123' },
      });
      assert.equal(zeroDraw.status, 409);

      // On activeProgramId (which has 1 sold ticket '10'), create a pending order on '20' then close program
      const holdPending = await apiRequest(server.baseUrl, `/api/programs/${activeProgramId}/hold`, {
        method: 'POST',
        token: tempBuyerTokens[4],
        body: { ticketNumbers: ['20'] },
      });
      assert.equal(holdPending.status, 201);
      const pendingOrder = await apiRequest<{ order: { order_id: number } }>(server.baseUrl, '/api/orders', {
        method: 'POST',
        token: tempBuyerTokens[4],
        body: { programId: activeProgramId, ticketNumbers: ['20'] },
      });
      assert.equal(pendingOrder.status, 201);
      const pendingOrderId = Number(pendingOrder.body.order.order_id);

      await apiRequest(server.baseUrl, `/api/admin/programs/${activeProgramId}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'ended' },
      });

      // Draw must fail while active pending order exists -> 409
      const drawWithPending = await apiRequest(server.baseUrl, `/api/admin/programs/${activeProgramId}/draw`, {
        method: 'POST',
        token: operatorToken,
        body: { seed: 'SEED-BLOCKED-BY-PENDING' },
      });
      assert.equal(drawWithPending.status, 409);

      // Cancel the pending order -> now draw succeeds -> 201
      const cancelPending = await apiRequest(server.baseUrl, `/api/orders/${pendingOrderId}/cancel`, {
        method: 'POST',
        token: tempBuyerTokens[4],
      });
      assert.equal(cancelPending.status, 200);

      const drawOk = await apiRequest(server.baseUrl, `/api/admin/programs/${activeProgramId}/draw`, {
        method: 'POST',
        token: operatorToken,
        body: { seed: 'SEED-FINAL-SUCCESS-2026' },
      });
      assert.equal(drawOk.status, 201, JSON.stringify(drawOk.body));

      // Second draw on completed program -> 409 (or 404 because status is completed, not ended)
      const secondDraw = await apiRequest(server.baseUrl, `/api/admin/programs/${activeProgramId}/draw`, {
        method: 'POST',
        token: operatorToken,
        body: { seed: 'SEED-DOUBLE-DRAW-2026' },
      });
      assert.ok(secondDraw.status === 404 || secondDraw.status === 409, `Expected 404/409, got ${secondDraw.status}`);

      // Admin cannot mutate status of a completed program -> 409
      const mutateCompleted = await apiRequest(
        server.baseUrl,
        `/api/admin/programs/${activeProgramId}/status`,
        {
          method: 'PATCH',
          token: adminToken,
          body: { status: 'cancelled' },
        },
      );
      assert.equal(mutateCompleted.status, 409);
    });
  },
);
