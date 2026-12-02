import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildProgramCommitment,
  deriveDeterministicDraw,
} from '../../backend/src/services/draw.service.js';
import {
  apiRequest,
  buildFutureSchedule,
  loginAs,
  startTestServer,
  type TestServerHandle,
} from '../helpers/http.js';

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe(
  'End-to-End Integration — Program → Purchase → Draw → Verification → Winner Fulfillment',
  { skip: !hasDatabase ? 'Set DATABASE_URL to run integration tests against PostgreSQL' : false },
  () => {
    let server: TestServerHandle;
    let adminToken: string;
    let organizerToken: string;
    let operatorToken: string;
    let operatorUserId: number;
    let buyerToken: string;

    let programId: number;
    let programCode: string;
    let commitment: string;
    let prizeId: number;
    let guaranteedWinningTicket: string;
    let orderId: number;
    let winnerId: number;

    const publicSeed = `E2E-PUBLIC-SEED-${Date.now()}`;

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
    });

    after(async () => {
      if (server) {
        await server.close();
      }
      const { closeDatabaseConnection } = await import('../../backend/src/db.js');
      await closeDatabaseConnection();
    });

    it('Step 1: GET /api/health returns database connected and security headers', async () => {
      const res = await apiRequest<{ status: string; database: string }>(server.baseUrl, '/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'ok');
      assert.equal(res.body.database, 'connected');
      assert.ok(res.headers.get('x-request-id'));
    });

    it('Step 2: Organizer creates program with pre-sale commitment and submits for review', async () => {
      programCode = `E2E-${Date.now().toString(36).toUpperCase()}`;
      commitment = buildProgramCommitment(programCode, 'e2e-pre-sale-secret');
      const schedule = buildFutureSchedule();

      const createRes = await apiRequest<{
        program_id: number;
        program_code: string;
        status: string;
        seed_commitment: string;
        prizes: Array<{ prize_id: number; prize_name: string; quantity: number }>;
      }>(server.baseUrl, '/api/admin/programs', {
        method: 'POST',
        token: organizerToken,
        body: {
          programCode,
          programName: `Chương trình E2E ${programCode}`,
          description: 'Chương trình kiểm thử tích hợp end-to-end.',
          rules: 'Áp dụng Commit-Reveal SHA-256.',
          ticketPrice: 50000,
          totalTickets: 20,
          ...schedule,
          commitHash: commitment,
          prizeName: 'Giải Đặc Biệt E2E',
          prizeValue: 5_000_000,
          status: 'draft',
        },
      });

      assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
      assert.equal(createRes.body.status, 'draft');
      assert.equal(createRes.body.seed_commitment, commitment);
      programId = Number(createRes.body.program_id);
      prizeId = Number(createRes.body.prizes[0].prize_id);

      // Compute deterministic winning ticket for our known commitment + publicSeed so we guarantee a winner
      const expectedDraw = deriveDeterministicDraw({
        commitment,
        seed: publicSeed,
        totalNumbers: 20,
        prizes: [{ prizeId, prizeName: 'Giải Đặc Biệt E2E', quantity: 1 }],
      });
      guaranteedWinningTicket = expectedDraw[0].ticketNumber;

      const submitRes = await apiRequest<{ status: string }>(
        server.baseUrl,
        `/api/organizer/programs/${programId}/submit`,
        { method: 'POST', token: organizerToken },
      );
      assert.equal(submitRes.status, 200);
      assert.equal(submitRes.body.status, 'pending_review');
    });

    it('Step 3: Admin assigns Draw Operator and approves program to active status', async () => {
      const assignRes = await apiRequest(
        server.baseUrl,
        `/api/admin/programs/${programId}/operators`,
        {
          method: 'POST',
          token: adminToken,
          body: { operatorUserId },
        },
      );
      assert.equal(assignRes.status, 201, JSON.stringify(assignRes.body));

      const approveRes = await apiRequest<{ status: string }>(
        server.baseUrl,
        `/api/admin/programs/${programId}/status`,
        {
          method: 'PATCH',
          token: adminToken,
          body: { status: 'upcoming' },
        },
      );
      assert.equal(approveRes.status, 200, JSON.stringify(approveRes.body));
      // Because startTime is in the past and endTime in the future, status activates immediately
      assert.equal(approveRes.body.status, 'active');
    });

    it('Step 4: Buyer holds tickets, creates order, retrieves QR, and pays idempotently', async () => {
      const secondTicket = guaranteedWinningTicket === '01' ? '02' : '01';
      const chosenTickets = [guaranteedWinningTicket, secondTicket];

      const holdRes = await apiRequest<{ tickets: Array<{ ticket_number: string }> }>(
        server.baseUrl,
        `/api/programs/${programId}/hold`,
        {
          method: 'POST',
          token: buyerToken,
          body: { ticketNumbers: chosenTickets },
        },
      );
      assert.equal(holdRes.status, 201, JSON.stringify(holdRes.body));
      assert.equal(holdRes.body.tickets.length, 2);

      // Check tickets endpoint marks held tickets as is_mine = true for the buyer
      const ticketsRes = await apiRequest<Array<{ ticket_number: string; status: string; is_mine: boolean }>>(
        server.baseUrl,
        `/api/programs/${programId}/tickets`,
        { token: buyerToken },
      );
      assert.equal(ticketsRes.status, 200);
      const winningTicketRow = ticketsRes.body.find((t) => t.ticket_number === guaranteedWinningTicket);
      assert.equal(winningTicketRow?.status, 'held');
      assert.equal(winningTicketRow?.is_mine, true);

      const orderRes = await apiRequest<{ order: { order_id: number; status: string; total_amount: string } }>(
        server.baseUrl,
        '/api/orders',
        {
          method: 'POST',
          token: buyerToken,
          body: { programId, ticketNumbers: chosenTickets },
        },
      );
      assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
      assert.equal(orderRes.body.order.status, 'pending');
      assert.equal(Number(orderRes.body.order.total_amount), 100000);
      orderId = Number(orderRes.body.order.order_id);

      const qrRes = await apiRequest<{ qrCodeUrl: string; amount: number }>(
        server.baseUrl,
        `/api/orders/${orderId}/payment-qr`,
        { token: buyerToken },
      );
      assert.equal(qrRes.status, 200);
      assert.equal(qrRes.body.amount, 100000);
      assert.ok(qrRes.body.qrCodeUrl.includes('vietqr.io'));

      const idempotencyKey = `e2e-pay-${crypto.randomUUID()}`;
      const payRes1 = await apiRequest<{ order: { status: string }; replayed: boolean; payment: { payment_id: number } }>(
        server.baseUrl,
        `/api/orders/${orderId}/pay`,
        {
          method: 'POST',
          token: buyerToken,
          headers: { 'Idempotency-Key': idempotencyKey },
          body: { paymentMethod: 'qr_simulation' },
        },
      );
      assert.equal(payRes1.status, 200, JSON.stringify(payRes1.body));
      assert.equal(payRes1.body.order.status, 'confirmed');
      assert.equal(payRes1.body.replayed, false);

      // Replay with the exact same Idempotency-Key must not charge twice
      const payRes2 = await apiRequest<{ order: { status: string }; payment: { payment_id: number } }>(
        server.baseUrl,
        `/api/orders/${orderId}/pay`,
        {
          method: 'POST',
          token: buyerToken,
          headers: { 'Idempotency-Key': idempotencyKey },
          body: { paymentMethod: 'qr_simulation' },
        },
      );
      assert.equal(payRes2.status, 200);
      assert.equal(payRes2.headers.get('x-idempotent-replayed'), 'true');
      assert.equal(payRes2.body.payment.payment_id, payRes1.body.payment.payment_id);
    });

    it('Step 5: Admin closes sale, Operator executes Commit-Reveal draw, and public verification passes', async () => {
      const closeRes = await apiRequest<{ status: string }>(
        server.baseUrl,
        `/api/admin/programs/${programId}/status`,
        {
          method: 'PATCH',
          token: adminToken,
          body: { status: 'ended' },
        },
      );
      assert.equal(closeRes.status, 200);
      assert.equal(closeRes.body.status, 'ended');

      const drawRes = await apiRequest<{
        draw_id: number;
        seed_commitment: string;
        revealed_seed: string;
        winner_count: number;
        results: Array<{ ticket_number: string; is_winner: boolean }>;
      }>(server.baseUrl, `/api/admin/programs/${programId}/draw`, {
        method: 'POST',
        token: operatorToken,
        body: { seed: publicSeed },
      });
      assert.equal(drawRes.status, 201, JSON.stringify(drawRes.body));
      assert.equal(drawRes.body.seed_commitment, commitment);
      assert.equal(drawRes.body.revealed_seed, publicSeed);
      assert.equal(drawRes.body.winner_count, 1);
      assert.equal(drawRes.body.results[0].ticket_number, guaranteedWinningTicket);
      assert.equal(drawRes.body.results[0].is_winner, true);

      // Public cryptographic verification endpoint (no auth required)
      const verifyRes = await apiRequest<{
        verifiableCommitReveal: boolean;
        verified: boolean;
        commitment: string;
        publicSeed: string;
        storedResultHash: string;
        recomputedResultHash: string;
      }>(server.baseUrl, `/api/programs/${programId}/verify`);
      assert.equal(verifyRes.status, 200);
      assert.equal(verifyRes.body.verifiableCommitReveal, true);
      assert.equal(verifyRes.body.verified, true);
      assert.equal(verifyRes.body.commitment, commitment);
      assert.equal(verifyRes.body.publicSeed, publicSeed);
      assert.equal(verifyRes.body.storedResultHash, verifyRes.body.recomputedResultHash);
    });

    it('Step 6: Operator & Admin manage winner lifecycle and Buyer sees awarded prize', async () => {
      const operatorWinners = await apiRequest<Array<{ winner_id: number; program_id: number; ticket_number: string; claim_status: string }>>(
        server.baseUrl,
        `/api/operator/winners?programId=${programId}`,
        { token: operatorToken },
      );
      assert.equal(operatorWinners.status, 200);
      assert.equal(operatorWinners.body.length, 1);
      assert.equal(operatorWinners.body[0].ticket_number, guaranteedWinningTicket);
      assert.equal(operatorWinners.body[0].claim_status, 'pending');
      winnerId = Number(operatorWinners.body[0].winner_id);

      // Admin oversight endpoint also returns the winner
      const adminWinners = await apiRequest<Array<{ winner_id: number }>>(
        server.baseUrl,
        `/api/admin/winners?programId=${programId}`,
        { token: adminToken },
      );
      assert.equal(adminWinners.status, 200);
      assert.ok(adminWinners.body.some((w) => Number(w.winner_id) === winnerId));

      // Progress claim lifecycle: contacted -> verified -> awarded
      for (const nextStatus of ['contacted', 'verified', 'awarded'] as const) {
        const updateRes = await apiRequest<{ claim_status: string }>(
          server.baseUrl,
          `/api/operator/winners/${winnerId}/status`,
          {
            method: 'PATCH',
            token: operatorToken,
            body: {
              status: nextStatus,
              notes: `Cập nhật E2E sang trạng thái ${nextStatus}`,
              evidenceUrl: nextStatus === 'awarded' ? 'https://example.com/evidence/e2e.jpg' : '',
            },
          },
        );
        assert.equal(updateRes.status, 200, JSON.stringify(updateRes.body));
        assert.equal(updateRes.body.claim_status, nextStatus);
      }

      // Buyer checks /api/me/prizes
      const myPrizes = await apiRequest<Array<{ winner_id: number; claim_status: string; prize_value: string }>>(
        server.baseUrl,
        '/api/me/prizes',
        { token: buyerToken },
      );
      assert.equal(myPrizes.status, 200);
      const myWin = myPrizes.body.find((p) => Number(p.winner_id) === winnerId);
      assert.ok(myWin, 'Buyer should see their awarded prize');
      assert.equal(myWin.claim_status, 'awarded');
      assert.equal(Number(myWin.prize_value), 5_000_000);
    });

    it('Step 7: Admin audit hash chain remains 100% intact after full E2E lifecycle', async () => {
      const verifyChain = await apiRequest<{ intact: boolean; checkedRecords: number; brokenAtAuditId: number | null }>(
        server.baseUrl,
        '/api/admin/audit/verify',
        { token: adminToken },
      );
      assert.equal(verifyChain.status, 200);
      assert.equal(verifyChain.body.intact, true, JSON.stringify(verifyChain.body));
      assert.ok(verifyChain.body.checkedRecords > 0);
      assert.equal(verifyChain.body.brokenAtAuditId, null);
    });
  },
);
