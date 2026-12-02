import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { z } from 'zod';
import { pool } from './db.js';
import * as authController from './controllers/auth.controller.js';
import { config } from './config/env.js';
import { isCloudinaryConfigured, uploadMediaToCloudinary } from './services/cloudinary.service.js';
import {
  buildDrawRandomness,
  buildProgramCommitment,
  computeResultHash,
  deriveDeterministicDraw,
} from './services/draw.service.js';
import { verifyHashChainRows, writeAuditLog } from './services/audit.service.js';
import { logEvent, requestLogger } from './middleware/logger.js';
import { createRateLimiter, parsePositiveIntParam, securityHeaders } from './middleware/security.js';
import {
  asyncRoute,
  optionalAuth,
  requireAdmin,
  requireAuth,
  requireBuyer,
  requireDrawOperator,
  requireProgramManager,
} from './middleware/auth.js';
import type { AuthenticatedRequest } from './types/http.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeaders);
app.use(requestLogger);

class CorsOriginError extends Error {
  statusCode = 403;
}

const allowedOrigins = new Set([
  config.frontendOrigin,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
]);
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin)) {
      callback(null, true);
      return;
    }
    callback(new CorsOriginError(`Origin không được phép: ${origin}`));
  },
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

const authRateLimiter = createRateLimiter({
  name: 'auth',
  windowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
  maxRequests: Number(process.env.AUTH_RATE_LIMIT_MAX ?? 30),
  message: 'Quá nhiều yêu cầu xác thực. Vui lòng thử lại sau ít phút.',
});

const apiRateLimiter = createRateLimiter({
  name: 'api',
  windowMs: Number(process.env.API_RATE_LIMIT_WINDOW_MS ?? 60 * 1000),
  maxRequests: Number(process.env.API_RATE_LIMIT_MAX ?? 300),
  message: 'Hệ thống nhận quá nhiều yêu cầu từ địa chỉ IP của bạn. Vui lòng chậm lại.',
});

app.use('/api', apiRateLimiter);

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_request, file, callback) => {
    const allowed = file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/');
    if (!allowed) {
      callback(new Error('Chỉ hỗ trợ file ảnh hoặc video.'));
      return;
    }
    callback(null, true);
  },
});

app.get('/', (_request, response) => {
  response.redirect(`${config.frontendOrigin}/dang-nhap`);
});

const organizerSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(6).max(128),
  confirmPassword: z.string().min(6).max(128),
  fullName: z.string().trim().min(2).max(150),
  username: z.string().trim().min(3).max(50).regex(
    /^[A-Za-z0-9_.-]+$/,
    'Tên đăng nhập chỉ được chứa chữ không dấu, số, dấu gạch dưới (_), dấu chấm (.) hoặc dấu gạch ngang (-).',
  ),
  role: z.enum(['ORGANIZER', 'DRAW_OPERATOR']).default('ORGANIZER'),
}).refine((input) => input.password === input.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Mật khẩu xác nhận không khớp.',
});

const programSchema = z.object({
  programCode: z.string().trim().min(1).max(50),
  programName: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional(),
  rules: z.string().max(10000).optional(),
  ticketPrice: z.number().nonnegative(),
  totalTickets: z.number().int().positive().max(100_000),
  startTime: z.string().datetime().optional(),
  endTime: z.string().datetime().optional(),
  drawTime: z.string().datetime().optional(),
  commitHash: z.string().regex(/^[a-fA-F0-9]{64}$/, 'Commitment phải là chuỗi SHA-256 64 ký tự hex.').optional(),
  status: z.enum([
    'draft', 'pending_review', 'rejected', 'upcoming', 'active', 'ended',
    'published', 'closed', 'drawing', 'completed', 'cancelled', 'suspended',
  ]).optional(),
});

app.get('/api/health', asyncRoute(async (_request, response) => {
  await pool.query('SELECT 1');
  response.json({
    status: 'ok',
    database: 'connected',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
}));

app.post('/api/organizer/media', requireAuth, requireProgramManager, (request, response, next) => {
  if (!isCloudinaryConfigured()) {
    response.status(503).json({
      error: 'Thiếu cấu hình Cloudinary. Hãy thiết lập CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY và CLOUDINARY_API_SECRET trong .env rồi khởi động lại backend.',
    });
    return;
  }
  mediaUpload.single('file')(request, response, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      response.status(413).json({ error: 'File quá lớn. Ảnh tối đa 10MB và video tối đa 100MB.' });
      return;
    }
    if (error instanceof Error) {
      response.status(400).json({ error: error.message });
      return;
    }
    next();
  });
}, asyncRoute(async (request, response) => {
  if (!request.file) {
    response.status(400).json({ error: 'Vui lòng chọn một file ảnh hoặc video.' });
    return;
  }
  const isImage = request.file.mimetype.startsWith('image/');
  if (isImage && request.file.size > 10 * 1024 * 1024) {
    response.status(413).json({ error: 'Ảnh quá lớn. Kích thước tối đa là 10MB.' });
    return;
  }
  try {
    const uploaded = await uploadMediaToCloudinary(request.file);
    response.status(201).json(uploaded);
  } catch (error) {
    logEvent('ERROR', 'cloudinary_upload_failed', {
      requestId: request.requestId,
      message: error instanceof Error ? error.message : 'Unknown error',
    });
    response.status(502).json({ error: 'Không thể lưu tệp trên Cloudinary. Vui lòng kiểm tra cấu hình và thử lại.' });
  }
}));

app.post('/api/auth/register', authRateLimiter, asyncRoute(authController.register));
app.post('/api/auth/verify-email', authRateLimiter, asyncRoute(authController.verifyEmail));
app.post('/api/auth/resend-verification', authRateLimiter, asyncRoute(authController.resendVerificationCode));
app.post('/api/auth/recovery/request', authRateLimiter, asyncRoute(authController.requestRecoveryOtp));
app.post('/api/auth/recovery/username', authRateLimiter, asyncRoute(authController.recoverUsername));
app.post('/api/auth/recovery/reset-password', authRateLimiter, asyncRoute(authController.resetForgottenPassword));
app.post('/api/auth/login', authRateLimiter, asyncRoute(authController.login));
app.get('/api/auth/me', requireAuth, asyncRoute(authController.me));
app.patch('/api/auth/profile', requireAuth, asyncRoute(authController.updateProfile));
app.post('/api/auth/security-otp', authRateLimiter, requireAuth, asyncRoute(authController.requestSecurityOtp));
app.post('/api/auth/change-username', requireAuth, asyncRoute(authController.changeUsername));
app.post('/api/auth/change-password', requireAuth, asyncRoute(authController.changePassword));

let isSyncing = false;
export async function syncProgramStatuses() {
  if (isSyncing) return;
  isSyncing = true;
  try {
    // Tự động chuyển 'upcoming' / 'published' sang 'active' khi start_time <= CURRENT_TIMESTAMP
    await pool.query(`
      UPDATE lottery_programs
      SET status = 'active', updated_at = CURRENT_TIMESTAMP
      WHERE status IN ('upcoming', 'published')
        AND start_time IS NOT NULL
        AND start_time <= CURRENT_TIMESTAMP
        AND (end_time IS NULL OR end_time > CURRENT_TIMESTAMP);
    `);

    // Tự động chuyển sang 'ended' khi end_time <= CURRENT_TIMESTAMP
    await pool.query(`
      UPDATE lottery_programs
      SET status = 'ended', updated_at = CURRENT_TIMESTAMP
      WHERE status IN ('active', 'upcoming', 'published')
        AND end_time IS NOT NULL
        AND end_time <= CURRENT_TIMESTAMP;
    `);

    // Đánh dấu đơn hàng pending quá hạn sang 'expired' và giải phóng vé giữ liên quan
    await pool.query(`
      WITH expired_orders AS (
        UPDATE orders
        SET status = 'expired', updated_at = CURRENT_TIMESTAMP
        WHERE status = 'pending'
          AND expires_at IS NOT NULL
          AND expires_at <= CURRENT_TIMESTAMP
        RETURNING order_id
      )
      UPDATE lottery_tickets t
      SET status = 'available', held_by = NULL, held_until = NULL
      FROM order_items oi
      JOIN expired_orders eo ON eo.order_id = oi.order_id
      WHERE oi.ticket_id = t.ticket_id AND t.status = 'held';
    `);

    // Giải phóng các vé giữ quá hạn độc lập (chưa tạo đơn)
    await pool.query(`
      UPDATE lottery_tickets
      SET status = 'available', held_by = NULL, held_until = NULL
      WHERE status = 'held'
        AND held_until IS NOT NULL
        AND held_until <= CURRENT_TIMESTAMP;
    `);
  } catch (error) {
    logEvent('ERROR', 'sync_program_statuses_failed', {
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  } finally {
    isSyncing = false;
  }
}

const PROGRAM_ENRICHED_SELECT = `
  p.*,
  COALESCE((SELECT COUNT(*) FROM lottery_tickets t WHERE t.program_id = p.program_id AND t.status IN ('held', 'sold')), 0)::int AS reserved_tickets,
  COALESCE((SELECT MAX(pr.estimated_value) FROM prizes pr WHERE pr.program_id = p.program_id), 0)::numeric AS prize_value,
  COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'prize_id', pr.prize_id,
              'prize_name', pr.prize_name,
              'estimated_value', pr.estimated_value,
              'quantity', pr.quantity,
              'image_url', pr.image_url,
              'video_url', pr.video_url
            ) ORDER BY pr.prize_id)
            FROM prizes pr WHERE pr.program_id = p.program_id), '[]'::jsonb) AS prizes,
  (SELECT d.revealed_seed FROM draws d WHERE d.program_id = p.program_id AND d.status = 'completed' ORDER BY d.completed_at DESC LIMIT 1) AS public_seed,
  COALESCE(
    (SELECT d.seed_commitment FROM draws d WHERE d.program_id = p.program_id AND d.status = 'completed' ORDER BY d.completed_at DESC LIMIT 1),
    p.seed_commitment
  ) AS draw_commitment,
  (SELECT d.completed_at FROM draws d WHERE d.program_id = p.program_id AND d.status = 'completed' ORDER BY d.completed_at DESC LIMIT 1) AS draw_completed_at,
  (SELECT d.algorithm_version FROM draws d WHERE d.program_id = p.program_id AND d.status = 'completed' ORDER BY d.completed_at DESC LIMIT 1) AS algorithm_version,
  (SELECT jsonb_agg(jsonb_build_object(
    'termId', pr.prize_id, 'termLabel', pr.prize_name,
    'number', t.ticket_number::int, 'ownerName', u.full_name,
    'status', w.claim_status
  ) ORDER BY dr.result_rank)
   FROM draws d
   JOIN draw_results dr ON dr.draw_id = d.draw_id
   JOIN lottery_tickets t ON t.ticket_id = dr.ticket_id
   JOIN prizes pr ON pr.prize_id = dr.prize_id
   JOIN winners w ON w.result_id = dr.result_id
   JOIN users u ON u.user_id = w.user_id
   WHERE d.program_id = p.program_id AND d.status = 'completed') AS winners,
  (SELECT jsonb_agg(jsonb_build_object(
    'prizeId', pr.prize_id, 'prizeName', pr.prize_name,
    'ticketNumber', dr.announced_number, 'isWinner', dr.is_winner
  ) ORDER BY dr.result_rank)
   FROM draws d
   JOIN draw_results dr ON dr.draw_id = d.draw_id
   LEFT JOIN prizes pr ON pr.prize_id = dr.prize_id
   WHERE d.program_id = p.program_id AND d.status = 'completed') AS result_entries
`;

app.get('/api/programs', asyncRoute(async (_request, response) => {
  await syncProgramStatuses();
  const result = await pool.query(
    `SELECT ${PROGRAM_ENRICHED_SELECT}
     FROM lottery_programs p
     WHERE p.status IN ('upcoming', 'active', 'ended', 'published', 'closed', 'completed')
     ORDER BY p.created_at DESC`,
  );
  response.json(result.rows);
}));

app.get('/api/programs/:programId', asyncRoute(async (request, response) => {
  await syncProgramStatuses();
  const result = await pool.query(
    `SELECT ${PROGRAM_ENRICHED_SELECT}
     FROM lottery_programs p
     WHERE (
       p.program_id::text = $1
       OR LPAD(p.program_id::text, 3, '0') = $1
       OR p.program_code = $1
     )
       AND p.status IN ('upcoming', 'active', 'ended', 'published', 'closed', 'completed')`,
    [request.params.programId],
  );
  if (!result.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy chương trình.' });
    return;
  }
  response.json(result.rows[0]);
}));

app.get('/api/programs/:programId/verify', asyncRoute(async (request, response) => {
  const programResult = await pool.query(
    `SELECT p.program_id, p.program_code, p.program_name, p.total_tickets, p.seed_commitment,
            d.draw_id, d.draw_code, d.algorithm_version, d.seed_commitment AS draw_commitment,
            d.revealed_seed, d.result_hash, d.completed_at
     FROM lottery_programs p
     JOIN draws d ON d.program_id = p.program_id AND d.status = 'completed'
     WHERE p.program_id::text = $1 OR p.program_code = $1
     ORDER BY d.completed_at DESC
     LIMIT 1`,
    [request.params.programId],
  );
  const row = programResult.rows[0];
  if (!row) {
    response.status(404).json({ error: 'Chương trình chưa có kết quả quay để xác minh.' });
    return;
  }

  const [prizesResult, resultsResult] = await Promise.all([
    pool.query(
      `SELECT prize_id, prize_name, quantity FROM prizes WHERE program_id = $1 ORDER BY prize_id`,
      [row.program_id],
    ),
    pool.query(
      `SELECT dr.result_rank, dr.prize_id, pr.prize_name, dr.announced_number, dr.is_winner
       FROM draw_results dr
       LEFT JOIN prizes pr ON pr.prize_id = dr.prize_id
       WHERE dr.draw_id = $1
       ORDER BY dr.result_rank`,
      [row.draw_id],
    ),
  ]);

  const commitment: string | null = row.draw_commitment ?? row.seed_commitment ?? null;
  const seed: string | null = row.revealed_seed ?? null;
  const publishedEntries = resultsResult.rows.map((entry) => ({
    rank: Number(entry.result_rank),
    prizeId: Number(entry.prize_id),
    prizeName: String(entry.prize_name ?? 'Giải thưởng'),
    ticketNumber: String(entry.announced_number),
    isWinner: Boolean(entry.is_winner),
  }));

  if (!commitment || !seed) {
    response.json({
      programId: row.program_id,
      programCode: row.program_code,
      drawCode: row.draw_code,
      algorithm: row.algorithm_version,
      verifiableCommitReveal: false,
      verified: null,
      completedAt: row.completed_at,
      publishedResults: publishedEntries,
    });
    return;
  }

  const derived = deriveDeterministicDraw({
    commitment,
    seed,
    totalNumbers: Number(row.total_tickets),
    prizes: prizesResult.rows.map((prize) => ({
      prizeId: Number(prize.prize_id),
      prizeName: String(prize.prize_name),
      quantity: Number(prize.quantity),
    })),
  });
  const recomputedHash = computeResultHash(commitment, seed, derived);
  const numbersMatch = derived.length === publishedEntries.length
    && derived.every((entry, idx) =>
      entry.prizeId === publishedEntries[idx].prizeId
      && entry.ticketNumber === publishedEntries[idx].ticketNumber,
    );
  const hashMatch = !row.result_hash || row.result_hash === recomputedHash;

  response.json({
    programId: row.program_id,
    programCode: row.program_code,
    drawCode: row.draw_code,
    algorithm: row.algorithm_version,
    verifiableCommitReveal: true,
    verified: numbersMatch && hashMatch,
    commitment,
    publicSeed: seed,
    randomness: buildDrawRandomness(commitment, seed),
    storedResultHash: row.result_hash ?? null,
    recomputedResultHash: recomputedHash,
    completedAt: row.completed_at,
    publishedResults: publishedEntries,
    recomputedResults: derived.map((entry) => ({
      rank: entry.rank,
      prizeId: entry.prizeId,
      prizeName: entry.prizeName,
      ticketNumber: entry.ticketNumber,
    })),
  });
}));

app.get('/api/programs/:programId/tickets', optionalAuth, asyncRoute(async (request, response) => {
  const programLookup = await pool.query(
    `SELECT program_id, status, created_by
     FROM lottery_programs
     WHERE program_id::text = $1
        OR LPAD(program_id::text, 3, '0') = $1
        OR program_code = $1
     LIMIT 1`,
    [request.params.programId],
  );
  const program = programLookup.rows[0];
  if (!program) {
    response.status(404).json({ error: 'Không tìm thấy chương trình.' });
    return;
  }
  const publicStatuses = new Set(['upcoming', 'active', 'ended', 'published', 'closed', 'completed']);
  const canViewNonPublic = request.user?.role === 'ADMIN'
    || (request.user?.role === 'ORGANIZER' && Number(program.created_by) === request.user.userId);
  if (!publicStatuses.has(program.status) && !canViewNonPublic) {
    response.status(404).json({ error: 'Không tìm thấy chương trình.' });
    return;
  }

  const userId = request.user?.userId ?? null;
  const result = await pool.query(
    `SELECT t.ticket_id, t.ticket_number, t.price, t.status, t.held_until,
            CASE
              WHEN $2::bigint IS NULL THEN FALSE
              WHEN t.status = 'held' AND t.held_by = $2::bigint THEN TRUE
              WHEN t.status = 'sold' AND EXISTS (
                SELECT 1 FROM order_items oi
                JOIN orders o ON o.order_id = oi.order_id
                WHERE oi.ticket_id = t.ticket_id AND o.status = 'confirmed' AND o.user_id = $2::bigint
              ) THEN TRUE
              ELSE FALSE
            END AS is_mine
     FROM lottery_tickets t
     WHERE t.program_id = $1
     ORDER BY t.ticket_number`,
    [program.program_id, userId],
  );
  response.json(result.rows);
}));

app.post('/api/programs/:programId/hold', requireAuth, requireBuyer, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId, 'programId');
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const numbersSchema = z.object({ ticketNumbers: z.array(z.string().trim().min(1).max(30)).min(1).max(10) });
  const parsed = numbersSchema.parse(request.body);
  const ticketNumbers = [...new Set(parsed.ticketNumbers)];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const buyer = await client.query(
      `SELECT email_verified, phone, address, preferred_contact_method
       FROM users WHERE user_id = $1`,
      [request.user?.userId],
    );
    const buyerProfile = buyer.rows[0];
    if (
      !buyerProfile?.email_verified
      || !buyerProfile.phone?.trim()
      || !buyerProfile.address?.trim()
      || !buyerProfile.preferred_contact_method
    ) {
      await client.query('ROLLBACK');
      response.status(403).json({ error: 'Xác minh Gmail và hoàn thiện hồ sơ trước khi chọn vé.' });
      return;
    }

    const programResult = await client.query(
      `SELECT program_id, status, start_time, end_time
       FROM lottery_programs
       WHERE program_id = $1`,
      [programId],
    );
    const program = programResult.rows[0];
    if (!program) {
      await client.query('ROLLBACK');
      response.status(404).json({ error: 'Không tìm thấy chương trình.' });
      return;
    }
    const nowMs = Date.now();
    const isStarted = !program.start_time || new Date(program.start_time).getTime() <= nowMs;
    const isEnded = Boolean(program.end_time && new Date(program.end_time).getTime() <= nowMs);
    if (program.status !== 'active' || !isStarted || isEnded) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Chương trình không ở trạng thái mở bán, không thể giữ vé.' });
      return;
    }

    await client.query(
      `UPDATE lottery_tickets
       SET status = 'available', held_by = NULL, held_until = NULL
       WHERE program_id = $1 AND status = 'held' AND held_until <= CURRENT_TIMESTAMP`,
      [programId],
    );

    // Lock rows in deterministic ticket_id order to eliminate cross-transaction deadlocks
    const locked = await client.query(
      `SELECT ticket_id, ticket_number, price, status
       FROM lottery_tickets
       WHERE program_id = $1 AND ticket_number = ANY($2::varchar[])
       ORDER BY ticket_id ASC
       FOR UPDATE`,
      [programId, ticketNumbers],
    );
    const availableTickets = locked.rows.filter((row: { status: string }) => row.status === 'available');
    if (availableTickets.length !== ticketNumbers.length) {
      const availableSet = new Set(availableTickets.map((row: { ticket_number: string }) => row.ticket_number));
      const takenNumbers = ticketNumbers.filter((num) => !availableSet.has(num));
      await client.query('ROLLBACK');
      response.status(409).json({
        error: 'Một hoặc nhiều số vừa được người khác giữ, đã bán hoặc không tồn tại.',
        takenNumbers,
      });
      return;
    }

    await client.query(
      `UPDATE lottery_tickets
       SET status = 'held', held_by = $1, held_until = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
       WHERE program_id = $2 AND ticket_number = ANY($3::varchar[])`,
      [request.user?.userId, programId, ticketNumbers],
    );
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'HOLD_TICKET',
      entityType: 'PROGRAM',
      entityId: programId,
      newData: { ticketNumbers },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);
    await client.query('COMMIT');
    response.status(201).json({ tickets: availableTickets });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.post('/api/orders', requireAuth, requireBuyer, asyncRoute(async (request, response) => {
  const rawInput = z.object({
    programId: z.number().int().positive(),
    ticketNumbers: z.array(z.string().trim().min(1).max(30)).min(1).max(10),
  }).parse(request.body);
  const ticketNumbers = [...new Set(rawInput.ticketNumbers)];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const buyer = await client.query(
      `SELECT email_verified, phone, address, preferred_contact_method
       FROM users WHERE user_id = $1`,
      [request.user?.userId],
    );
    const buyerProfile = buyer.rows[0];
    if (!buyerProfile?.email_verified) {
      await client.query('ROLLBACK');
      response.status(403).json({ error: 'Vui lòng xác minh Gmail trước khi mua vé.' });
      return;
    }
    if (
      !buyerProfile.phone?.trim()
      || !buyerProfile.address?.trim()
      || !buyerProfile.preferred_contact_method
    ) {
      await client.query('ROLLBACK');
      response.status(403).json({ error: 'Hãy hoàn thiện số điện thoại, địa chỉ và phương thức liên lạc trước khi mua vé.' });
      return;
    }

    const programResult = await client.query(
      `SELECT program_id, status, end_time FROM lottery_programs WHERE program_id = $1`,
      [rawInput.programId],
    );
    const program = programResult.rows[0];
    if (!program || program.status !== 'active' || (program.end_time && new Date(program.end_time).getTime() <= Date.now())) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Chương trình đã đóng hoặc không ở trạng thái mở bán.' });
      return;
    }

    const tickets = await client.query(
      `SELECT t.ticket_id, t.ticket_number, t.price
       FROM lottery_tickets t
       WHERE t.program_id = $1
         AND t.ticket_number = ANY($2::varchar[])
         AND t.held_by = $3
         AND t.status = 'held'
         AND t.held_until > CURRENT_TIMESTAMP
         AND NOT EXISTS (
           SELECT 1 FROM order_items oi
           JOIN orders o ON o.order_id = oi.order_id
           WHERE oi.ticket_id = t.ticket_id AND o.status IN ('pending', 'confirmed')
         )
       ORDER BY t.ticket_id ASC
       FOR UPDATE`,
      [rawInput.programId, ticketNumbers, request.user?.userId],
    );
    if (tickets.rowCount !== ticketNumbers.length) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Vé đã hết thời gian giữ hoặc đã thuộc một đơn hàng khác. Vui lòng chọn lại.' });
      return;
    }
    const total = tickets.rows.reduce((sum: number, ticket: { price: string }) => sum + Number(ticket.price), 0);
    const order = await client.query(
      `INSERT INTO orders (user_id, order_code, total_amount, expires_at)
       VALUES ($1, 'ORD-' || UPPER(SUBSTRING(MD5(RANDOM()::text || CLOCK_TIMESTAMP()::text), 1, 10)), $2, CURRENT_TIMESTAMP + INTERVAL '10 minutes')
       RETURNING *`,
      [request.user?.userId, total],
    );
    for (const ticket of tickets.rows) {
      await client.query(
        'INSERT INTO order_items (order_id, ticket_id, unit_price) VALUES ($1, $2, $3)',
        [order.rows[0].order_id, ticket.ticket_id, ticket.price],
      );
    }
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'CREATE_ORDER',
      entityType: 'ORDER',
      entityId: order.rows[0].order_code,
      newData: { order_id: order.rows[0].order_id, program_id: rawInput.programId, ticketNumbers, total },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);
    const formattedTickets = tickets.rows.map((t: { ticket_id: number; ticket_number: string }) => ({
      ticketId: t.ticket_id,
      ticketNumber: t.ticket_number,
      programId: rawInput.programId,
    }));
    await client.query('COMMIT');
    response.status(201).json({
      order: {
        ...order.rows[0],
        tickets: formattedTickets,
      },
      tickets: tickets.rows,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.get('/api/orders/:orderId/payment-qr', requireAuth, requireBuyer, asyncRoute(async (request, response) => {
  const orderId = parsePositiveIntParam(request.params.orderId, 'orderId');
  if (!orderId) {
    response.status(400).json({ error: 'Mã đơn hàng không hợp lệ.' });
    return;
  }
  const result = await pool.query(
    `SELECT o.*,
            COUNT(oi.ticket_id)::int AS ticket_count,
            pr.program_id, pr.program_name, pr.program_code
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.order_id
     JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
     JOIN lottery_programs pr ON pr.program_id = t.program_id
     WHERE o.order_id = $1 AND (o.user_id = $2 OR $3 = 'ADMIN')
     GROUP BY o.order_id, pr.program_id`,
    [orderId, request.user?.userId, request.user?.role],
  );
  const order = result.rows[0];
  if (!order) {
    response.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
    return;
  }

  const bankCode = 'MB';
  const bankName = 'MBBank - Ngân hàng TMCP Quân Đội';
  const accountNumber = '999988886666';
  const accountName = 'LUCKYDRAW LOTTERY PORTAL';
  const amount = Number(order.total_amount);
  const transferContent = `LUCKYDRAW ${order.order_code}`;
  const qrCodeUrl = `https://img.vietqr.io/image/${bankCode}-${accountNumber}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(accountName)}`;

  response.json({
    orderId: order.order_id,
    orderCode: order.order_code,
    orderStatus: order.status,
    amount,
    bankCode,
    bankName,
    accountNumber,
    accountName,
    transferContent,
    qrCodeUrl,
    expiresAt: order.expires_at,
    isSimulated: true,
  });
}));

app.post('/api/orders/:orderId/pay', requireAuth, requireBuyer, asyncRoute(async (request, response) => {
  const orderId = parsePositiveIntParam(request.params.orderId, 'orderId');
  if (!orderId) {
    response.status(400).json({ error: 'Mã đơn hàng không hợp lệ.' });
    return;
  }

  const idempotencyKey = (
    request.headers['idempotency-key'] ||
    request.headers['x-idempotency-key'] ||
    request.body?.idempotencyKey ||
    ''
  ).toString().trim().slice(0, 120);

  const paymentMethod = typeof request.body?.paymentMethod === 'string' && request.body.paymentMethod.trim()
    ? request.body.paymentMethod.trim().slice(0, 30)
    : 'qr_simulation';
  const client = await pool.connect();

  try {
    // 1. Kiểm tra Idempotency Record đã lưu trước đó nếu có idempotencyKey
    if (idempotencyKey) {
      const existingRecord = await client.query(
        `SELECT response_code, response_body FROM idempotency_records
         WHERE idempotency_key = $1 AND user_id = $2`,
        [idempotencyKey, request.user?.userId],
      );
      if (existingRecord.rows[0]) {
        response.setHeader('X-Idempotent-Replayed', 'true');
        response.status(existingRecord.rows[0].response_code).json(existingRecord.rows[0].response_body);
        return;
      }
    }

    await client.query('BEGIN');
    // 2. Khóa đơn hàng ở mọi trạng thái để xử lý idempotent replay & hết hạn chính xác
    const orderResult = await client.query(
      `SELECT * FROM orders
       WHERE order_id = $1 AND user_id = $2
       FOR UPDATE`,
      [orderId, request.user?.userId],
    );
    const order = orderResult.rows[0];
    if (!order) {
      await client.query('ROLLBACK');
      response.status(404).json({ error: 'Đơn hàng không tồn tại hoặc không thuộc quyền sở hữu của bạn.' });
      return;
    }

    // 3. Nếu đơn hàng đã được thanh toán trước đó (idempotency an toàn trên cấp độ đơn hàng)
    if (order.status === 'confirmed') {
      const existingPayment = await client.query(
        `SELECT * FROM payments WHERE order_id = $1 AND status = 'success' ORDER BY payment_id DESC LIMIT 1`,
        [order.order_id],
      );
      const responsePayload = {
        order: { ...order, status: 'confirmed' },
        payment: existingPayment.rows[0] ?? null,
        replayed: true,
        message: 'Đơn hàng đã được thanh toán thành công trước đó (Idempotent replay).',
      };
      if (idempotencyKey) {
        await client.query(
          `INSERT INTO idempotency_records (idempotency_key, user_id, endpoint, order_id, response_code, response_body)
           VALUES ($1, $2, '/orders/pay', $3, 200, $4)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [idempotencyKey, request.user?.userId, order.order_id, JSON.stringify(responsePayload)],
        );
      }
      await client.query('COMMIT');
      response.setHeader('X-Idempotent-Replayed', 'true');
      response.json(responsePayload);
      return;
    }

    if (order.status !== 'pending') {
      await client.query('ROLLBACK');
      response.status(400).json({ error: `Đơn hàng đang ở trạng thái "${order.status}", không thể thanh toán.` });
      return;
    }

    // Kiểm tra thời hạn giữ vé của đơn hàng
    if (order.expires_at && new Date(order.expires_at).getTime() <= Date.now()) {
      await client.query(
        `UPDATE orders SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE order_id = $1`,
        [order.order_id],
      );
      await client.query(
        `UPDATE lottery_tickets t SET status = 'available', held_by = NULL, held_until = NULL
         FROM order_items oi WHERE oi.order_id = $1 AND oi.ticket_id = t.ticket_id AND t.status = 'held'`,
        [order.order_id],
      );
      await client.query('COMMIT');
      response.status(400).json({ error: 'Đơn hàng đã hết thời gian giữ vé. Vé đã được trả lại hệ thống.' });
      return;
    }

    // 4. Xác nhận vé vẫn đang được chính người dùng này giữ trước khi chuyển sang 'sold'
    const heldCheck = await client.query(
      `SELECT t.ticket_id
       FROM order_items oi
       JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
       WHERE oi.order_id = $1 AND t.status = 'held' AND t.held_by = $2
       ORDER BY t.ticket_id ASC
       FOR UPDATE`,
      [order.order_id, request.user?.userId],
    );
    const totalOrderItems = await client.query(
      `SELECT COUNT(*)::int AS count FROM order_items WHERE order_id = $1`,
      [order.order_id],
    );
    if (heldCheck.rowCount !== totalOrderItems.rows[0].count) {
      await client.query(
        `UPDATE orders SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE order_id = $1`,
        [order.order_id],
      );
      await client.query('COMMIT');
      response.status(409).json({ error: 'Một số vé trong đơn hàng đã hết hạn giữ. Vui lòng tạo đơn mới.' });
      return;
    }

    await client.query(
      `UPDATE lottery_tickets t SET status = 'sold', held_by = NULL, held_until = NULL
       FROM order_items oi WHERE oi.order_id = $1 AND oi.ticket_id = t.ticket_id`,
      [order.order_id],
    );

    // 5. Tạo mã giao dịch và ghi nhận thanh toán
    const paymentCode = 'PAY-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 10000).toString().padStart(4, '0');
    const transactionRef = 'TXN-QR-' + Date.now() + '-' + Math.floor(Math.random() * 10000).toString().padStart(4, '0');
    const qrUrl = `https://img.vietqr.io/image/MB-999988886666-compact2.png?amount=${Number(order.total_amount)}&addInfo=${encodeURIComponent('LUCKYDRAW ' + order.order_code)}&accountName=${encodeURIComponent('LUCKYDRAW LOTTERY PORTAL')}`;

    const paymentResult = await client.query(
      `INSERT INTO payments (
         order_id, payment_code, payment_method, amount, status,
         is_simulated, transaction_reference, paid_at, idempotency_key, qr_code_url, metadata
       )
       VALUES ($1, $2, $3, $4, 'success', TRUE, $5, CURRENT_TIMESTAMP, $6, $7, $8)
       RETURNING *`,
      [
        order.order_id,
        paymentCode,
        paymentMethod,
        order.total_amount,
        transactionRef,
        idempotencyKey || null,
        qrUrl,
        JSON.stringify({
          bank: 'MBBank',
          accountNumber: '999988886666',
          transferContent: `LUCKYDRAW ${order.order_code}`,
          paidVia: paymentMethod.toUpperCase(),
          clientIp: request.ip,
          userAgent: request.headers['user-agent'],
        }),
      ],
    );
    const payment = paymentResult.rows[0];

    // Cập nhật trạng thái đơn hàng sang 'confirmed'
    const updatedOrderResult = await client.query(
      `UPDATE orders SET status = 'confirmed', updated_at = CURRENT_TIMESTAMP WHERE order_id = $1 RETURNING *`,
      [order.order_id],
    );
    const updatedOrder = updatedOrderResult.rows[0];

    // 6. Ghi log giao dịch chi tiết (hash-chained) vào audit_logs
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'PAYMENT_QR_SIMULATION_SUCCESS',
      entityType: 'PAYMENT',
      entityId: payment.payment_code,
      oldData: { order_id: order.order_id, status: order.status },
      newData: {
        order_id: order.order_id,
        order_code: order.order_code,
        payment_id: payment.payment_id,
        payment_code: payment.payment_code,
        amount: Number(payment.amount),
        payment_method: payment.payment_method,
        transaction_reference: payment.transaction_reference,
        idempotency_key: idempotencyKey || null,
        is_simulated: true,
        paid_at: payment.paid_at,
      },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);

    // 7. Lưu Idempotency Record
    const responsePayload = {
      order: updatedOrder,
      payment,
      replayed: false,
      message: 'Thanh toán mô phỏng thành công.',
    };

    if (idempotencyKey) {
      await client.query(
        `INSERT INTO idempotency_records (idempotency_key, user_id, endpoint, order_id, response_code, response_body)
         VALUES ($1, $2, '/orders/pay', $3, 200, $4)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [idempotencyKey, request.user?.userId, order.order_id, JSON.stringify(responsePayload)],
      );
    }

    await client.query('COMMIT');
    response.status(200).json(responsePayload);
  } catch (error: unknown) {
    await client.query('ROLLBACK');
    // Race condition when two identical Idempotency-Keys hit simultaneously
    if (
      idempotencyKey
      && typeof error === 'object'
      && error !== null
      && 'code' in error
      && error.code === '23505'
    ) {
      const replay = await pool.query(
        `SELECT response_code, response_body FROM idempotency_records
         WHERE idempotency_key = $1 AND user_id = $2`,
        [idempotencyKey, request.user?.userId],
      );
      if (replay.rows[0]) {
        response.setHeader('X-Idempotent-Replayed', 'true');
        response.status(replay.rows[0].response_code).json(replay.rows[0].response_body);
        return;
      }
    }
    throw error;
  } finally {
    client.release();
  }
}));

app.get('/api/me/payments', requireAuth, requireBuyer, asyncRoute(async (request, response) => {
  const result = await pool.query(
    `SELECT p.*, o.order_code, pr.program_name
     FROM payments p
     JOIN orders o ON o.order_id = p.order_id
     LEFT JOIN order_items oi ON oi.order_id = o.order_id
     LEFT JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
     LEFT JOIN lottery_programs pr ON pr.program_id = t.program_id
     WHERE o.user_id = $1
     GROUP BY p.payment_id, o.order_id, pr.program_name
     ORDER BY p.created_at DESC LIMIT 50`,
    [request.user?.userId],
  );
  response.json(result.rows);
}));

app.post('/api/orders/:orderId/cancel', requireAuth, requireBuyer, asyncRoute(async (request, response) => {
  const orderId = parsePositiveIntParam(request.params.orderId, 'orderId');
  if (!orderId) {
    response.status(400).json({ error: 'Mã đơn hàng không hợp lệ.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const order = await client.query(
      `UPDATE orders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
       WHERE order_id = $1 AND user_id = $2 AND status = 'pending'
       RETURNING *`,
      [orderId, request.user?.userId],
    );
    if (!order.rows[0]) {
      await client.query('ROLLBACK');
      response.status(404).json({ error: 'Đơn hàng không tồn tại hoặc không thể huỷ.' });
      return;
    }
    await client.query(
      `UPDATE lottery_tickets t SET status = 'available', held_by = NULL, held_until = NULL
       FROM order_items oi
       WHERE oi.order_id = $1 AND oi.ticket_id = t.ticket_id AND t.status = 'held'`,
      [orderId],
    );
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'CANCEL_ORDER',
      entityType: 'ORDER',
      entityId: order.rows[0].order_code,
      newData: { order_id: orderId, status: 'cancelled' },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);
    await client.query('COMMIT');
    response.json({ order: order.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.get('/api/me/orders', requireAuth, requireBuyer, asyncRoute(async (request, response) => {
  const result = await pool.query(
    `SELECT o.*, jsonb_agg(jsonb_build_object('ticketId', t.ticket_id, 'ticketNumber', t.ticket_number, 'programId', p.program_id, 'programName', p.program_name))
     AS tickets FROM orders o
     JOIN order_items oi ON oi.order_id = o.order_id
     JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
     JOIN lottery_programs p ON p.program_id = t.program_id
     WHERE o.user_id = $1 GROUP BY o.order_id ORDER BY o.created_at DESC`,
    [request.user?.userId],
  );
  response.json(result.rows);
}));

app.get('/api/me/prizes', requireAuth, requireBuyer, asyncRoute(async (request, response) => {
  const result = await pool.query(
    `SELECT w.winner_id, w.claim_status, w.won_at, w.claimed_at, w.awarded_at,
            t.ticket_number, o.order_code, p.program_id, p.program_name,
            pr.prize_name, pr.estimated_value AS prize_value
     FROM winners w
     JOIN draw_results dr ON dr.result_id = w.result_id
     JOIN lottery_tickets t ON t.ticket_id = dr.ticket_id
     JOIN order_items oi ON oi.ticket_id = t.ticket_id
     JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
     JOIN lottery_programs p ON p.program_id = t.program_id
     JOIN prizes pr ON pr.prize_id = dr.prize_id
     WHERE w.user_id = $1
     ORDER BY w.won_at DESC`,
    [request.user?.userId],
  );
  response.json(result.rows);
}));

app.get('/api/results', asyncRoute(async (_request, response) => {
  const result = await pool.query(
    `SELECT d.draw_id, d.draw_code, d.completed_at, d.seed_commitment, d.revealed_seed,
            d.result_hash, d.algorithm_version, p.program_id, p.program_name,
            jsonb_agg(jsonb_build_object(
              'ticketNumber', dr.announced_number, 'prizeName', pr.prize_name,
              'rank', dr.result_rank, 'isWinner', dr.is_winner
            ) ORDER BY dr.result_rank) AS results
     FROM draws d JOIN lottery_programs p ON p.program_id = d.program_id
     JOIN draw_results dr ON dr.draw_id = d.draw_id
     LEFT JOIN prizes pr ON pr.prize_id = dr.prize_id
     WHERE d.status = 'completed' GROUP BY d.draw_id, p.program_id ORDER BY d.completed_at DESC`,
  );
  response.json(result.rows);
}));

app.get('/api/organizer/programs', requireAuth, requireProgramManager, asyncRoute(async (request, response) => {
  await syncProgramStatuses();
  const result = await pool.query(
    `SELECT ${PROGRAM_ENRICHED_SELECT},
            (SELECT operator_user_id FROM program_draw_operators
             WHERE program_id = p.program_id ORDER BY assignment_id DESC LIMIT 1) AS assigned_operator_id
     FROM lottery_programs p
     WHERE $1 = 'ADMIN' OR p.created_by = $2
     ORDER BY p.created_at DESC`,
    [request.user?.role, request.user?.userId],
  );
  response.json(result.rows);
}));

app.get('/api/organizer/stats', requireAuth, requireProgramManager, asyncRoute(async (request, response) => {
  const ownerFilter = request.user?.role === 'ADMIN' ? '' : 'AND p.created_by = $1';
  const params = request.user?.role === 'ADMIN' ? [] : [request.user?.userId];
  const programs = await pool.query(
    `SELECT p.program_id, p.program_code, p.program_name, p.total_tickets,
            COUNT(DISTINCT t.ticket_id) FILTER (WHERE t.status = 'sold')::int AS sold_tickets,
            COUNT(DISTINCT t.ticket_id) FILTER (WHERE t.status IN ('available', 'held'))::int AS remaining_tickets,
            COUNT(DISTINCT o.order_id) FILTER (WHERE o.status = 'confirmed')::int AS successful_orders,
            COUNT(DISTINCT o.order_id) FILTER (WHERE o.status IN ('cancelled', 'expired', 'refunded'))::int AS failed_orders,
            COALESCE(SUM(oi.unit_price) FILTER (WHERE o.status = 'confirmed'), 0) AS revenue
     FROM lottery_programs p
     LEFT JOIN lottery_tickets t ON t.program_id = p.program_id
     LEFT JOIN order_items oi ON oi.ticket_id = t.ticket_id
     LEFT JOIN orders o ON o.order_id = oi.order_id
     WHERE 1 = 1 ${ownerFilter}
     GROUP BY p.program_id ORDER BY p.created_at DESC`,
    params,
  );
  const daily = await pool.query(
    `SELECT DATE(o.updated_at) AS day, COUNT(oi.ticket_id)::int AS sold_tickets
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.order_id
     JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
     JOIN lottery_programs p ON p.program_id = t.program_id
     WHERE o.status = 'confirmed' ${ownerFilter}
     GROUP BY DATE(o.updated_at) ORDER BY day`,
    params,
  );
  response.json({ programs: programs.rows, daily: daily.rows });
}));

app.post('/api/organizer/programs/:programId/submit', requireAuth, requireProgramManager, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const result = await pool.query(
    `UPDATE lottery_programs
     SET status = 'pending_review', rejection_reason = NULL, updated_at = CURRENT_TIMESTAMP
     WHERE program_id = $1 AND ($2 = 'ADMIN' OR created_by = $3) AND status IN ('draft', 'rejected')
     RETURNING *`,
    [programId, request.user?.role, request.user?.userId],
  );
  if (!result.rows[0]) {
    response.status(409).json({ error: 'Chỉ bản nháp hoặc chương trình bị từ chối mới được gửi duyệt.' });
    return;
  }
  await writeAuditLog({
    actorUserId: request.user?.userId,
    action: 'SUBMIT_REVIEW',
    entityType: 'PROGRAM',
    entityId: programId,
    newData: { status: 'pending_review' },
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'],
  });
  response.json(result.rows[0]);
}));

app.get('/api/organizer/programs/:programId/tickets', requireAuth, requireProgramManager, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const result = await pool.query(
    `SELECT t.ticket_id, t.ticket_number, t.price, t.status, t.held_until,
            u.username, u.full_name, lo.order_code
     FROM lottery_tickets t
     JOIN lottery_programs p ON p.program_id = t.program_id
     LEFT JOIN LATERAL (
       SELECT o.order_code, o.user_id
       FROM order_items oi
       JOIN orders o ON o.order_id = oi.order_id
       WHERE oi.ticket_id = t.ticket_id AND o.status IN ('confirmed', 'pending')
       ORDER BY CASE WHEN o.status = 'confirmed' THEN 0 ELSE 1 END, o.created_at DESC
       LIMIT 1
     ) lo ON TRUE
     LEFT JOIN users u ON u.user_id = COALESCE(lo.user_id, t.held_by)
     WHERE t.program_id = $1 AND ($2 = 'ADMIN' OR p.created_by = $3)
     ORDER BY t.ticket_number`,
    [programId, request.user?.role, request.user?.userId],
  );
  response.json(result.rows);
}));

app.get('/api/organizer/orders', requireAuth, requireProgramManager, asyncRoute(async (request, response) => {
  const result = await pool.query(
    `SELECT o.order_id, o.order_code, o.status, o.total_amount, o.created_at,
            u.username, u.full_name,
            p.program_id, p.program_name,
            COUNT(oi.ticket_id)::int AS ticket_count
     FROM orders o
     JOIN users u ON u.user_id = o.user_id
     JOIN order_items oi ON oi.order_id = o.order_id
     JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
     JOIN lottery_programs p ON p.program_id = t.program_id
     WHERE $1 = 'ADMIN' OR p.created_by = $2
     GROUP BY o.order_id, u.user_id, p.program_id
     ORDER BY o.created_at DESC LIMIT 100`,
    [request.user?.role, request.user?.userId],
  );
  response.json(result.rows);
}));

app.get('/api/organizer/audit', requireAuth, requireProgramManager, asyncRoute(async (request, response) => {
  const result = await pool.query(
    `SELECT al.audit_id, al.action, al.entity_type, al.entity_id, al.new_data, al.created_at,
            COALESCE(u.username, 'system') AS username, u.full_name AS actor_name
     FROM audit_logs al
     LEFT JOIN users u ON u.user_id = al.actor_user_id
     WHERE $1 = 'ADMIN'
        OR al.actor_user_id = $2
        OR (al.entity_type = 'PROGRAM' AND EXISTS (
          SELECT 1 FROM lottery_programs p
          WHERE p.program_id::text = al.entity_id AND p.created_by = $2
        ))
     ORDER BY al.created_at DESC
     LIMIT 200`,
    [request.user?.role, request.user?.userId],
  );
  response.json(result.rows);
}));

app.get('/api/operator/programs', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  await syncProgramStatuses();
  const result = await pool.query(
    `SELECT p.*,
            COUNT(DISTINCT t.ticket_id) FILTER (WHERE t.status = 'sold')::int AS sold_tickets,
            d.draw_id, d.status AS draw_status
     FROM lottery_programs p
     LEFT JOIN program_draw_operators a ON a.program_id = p.program_id
     LEFT JOIN lottery_tickets t ON t.program_id = p.program_id
     LEFT JOIN draws d ON d.program_id = p.program_id
     WHERE $1 = 'ADMIN' OR a.operator_user_id = $2
     GROUP BY p.program_id, d.draw_id
     ORDER BY p.draw_time NULLS LAST, p.created_at DESC`,
    [request.user?.role, request.user?.userId],
  );
  response.json(result.rows);
}));

app.get('/api/operator/programs/:programId/overview', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  await syncProgramStatuses();
  const result = await pool.query(
    `SELECT p.program_id, p.program_code, p.program_name, p.description, p.rules,
            p.ticket_price, p.total_tickets, p.start_time, p.end_time, p.draw_time, p.status,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'prizeId', pr.prize_id, 'name', pr.prize_name, 'type', pr.prize_type,
              'description', pr.description, 'quantity', pr.quantity,
              'estimatedValue', pr.estimated_value, 'imageUrl', pr.image_url, 'videoUrl', pr.video_url
            ) ORDER BY pr.prize_id) FROM prizes pr WHERE pr.program_id = p.program_id), '[]'::jsonb) AS prizes,
            COALESCE((SELECT COUNT(*) FROM lottery_tickets t
              JOIN order_items oi ON oi.ticket_id = t.ticket_id
              JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
              WHERE t.program_id = p.program_id AND t.status = 'sold'), 0)::int AS eligible_ticket_count,
            COALESCE((SELECT COUNT(DISTINCT o.order_id) FROM orders o
              JOIN order_items oi ON oi.order_id = o.order_id
              JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
              WHERE t.program_id = p.program_id AND o.status = 'pending'
                AND (o.expires_at IS NULL OR o.expires_at > CURRENT_TIMESTAMP)), 0)::int AS pending_order_count,
            EXISTS (SELECT 1 FROM draws d WHERE d.program_id = p.program_id AND d.status = 'completed') AS already_drawn
     FROM lottery_programs p
     WHERE p.program_id = $1
       AND ($2 = 'ADMIN' OR EXISTS (
         SELECT 1 FROM program_draw_operators a
         WHERE a.program_id = p.program_id AND a.operator_user_id = $3
       ))`,
    [programId, request.user?.role, request.user?.userId],
  );
  if (!result.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy chương trình được phân công.' });
    return;
  }
  const program = result.rows[0];
  response.json({
    ...program,
    checks: {
      ended: program.status === 'ended' || program.status === 'closed'
        || (program.end_time && new Date(program.end_time) <= new Date()),
      noPendingOrders: program.pending_order_count === 0,
      hasEligibleTickets: program.eligible_ticket_count > 0,
      hasPrizes: program.prizes.length > 0,
      notDrawn: !program.already_drawn,
    },
  });
}));

app.get('/api/operator/programs/:programId/tickets/:ticketNumber/winner', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const ticketNumberParam = request.params.ticketNumber;
  const requestedNumber = Array.isArray(ticketNumberParam) ? ticketNumberParam[0] : ticketNumberParam;
  const ticketNumber = z.string().min(1).max(30).regex(/^\d+$/).parse(requestedNumber);
  const assignment = await pool.query(
    `SELECT p.total_tickets
     FROM lottery_programs p
     WHERE p.program_id = $1
       AND ($2 = 'ADMIN' OR EXISTS (
         SELECT 1 FROM program_draw_operators a
         WHERE a.program_id = p.program_id AND a.operator_user_id = $3
       ))`,
    [programId, request.user?.role, request.user?.userId],
  );
  if (!assignment.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy chương trình được phân công.' });
    return;
  }
  const announcedNumber = ticketNumber.padStart(
    String(assignment.rows[0].total_tickets).length,
    '0',
  );
  const result = await pool.query(
    `SELECT t.ticket_id, t.ticket_number, o.order_code,
            u.full_name AS winner_name, u.email AS winner_email, u.phone AS winner_phone
     FROM lottery_tickets t
     JOIN order_items oi ON oi.ticket_id = t.ticket_id
     JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
     JOIN users u ON u.user_id = o.user_id
     WHERE t.program_id = $1 AND t.ticket_number = $2 AND t.status = 'sold'
     LIMIT 1`,
    [programId, announcedNumber],
  );
  if (!result.rows[0]) {
    response.json({ ticket_number: announcedNumber, matched: false });
    return;
  }
  response.json({ ...result.rows[0], matched: true });
}));

app.get('/api/operator/programs/:programId/results', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const assignment = await pool.query(
    `SELECT 1 FROM lottery_programs p
     WHERE p.program_id = $1
       AND ($2 = 'ADMIN' OR EXISTS (
         SELECT 1 FROM program_draw_operators a
         WHERE a.program_id = p.program_id AND a.operator_user_id = $3
       ))`,
    [programId, request.user?.role, request.user?.userId],
  );
  if (!assignment.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy chương trình được phân công.' });
    return;
  }
  const result = await pool.query(
    `SELECT dr.result_id, dr.announced_number, dr.result_rank, dr.is_winner,
            pr.prize_id, pr.prize_name,
            w.winner_id, w.claim_status,
            u.full_name AS winner_name, u.email AS winner_email, u.phone AS winner_phone,
            lo.order_code
     FROM draws d
     JOIN draw_results dr ON dr.draw_id = d.draw_id
     LEFT JOIN prizes pr ON pr.prize_id = dr.prize_id
     LEFT JOIN lottery_tickets t ON t.ticket_id = dr.ticket_id
     LEFT JOIN LATERAL (
       SELECT o.order_code
       FROM order_items oi
       JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
       WHERE oi.ticket_id = t.ticket_id
       LIMIT 1
     ) lo ON TRUE
     LEFT JOIN winners w ON w.result_id = dr.result_id
     LEFT JOIN users u ON u.user_id = w.user_id
     WHERE d.program_id = $1 AND d.status = 'completed'
     ORDER BY dr.result_rank`,
    [programId],
  );
  response.json(result.rows);
}));

app.post('/api/operator/programs/:programId/results', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const input = z.object({
    entries: z.array(z.object({
      prizeId: z.number().int().positive(),
      announcedNumber: z.string().trim().min(1).max(30).regex(/^\d+$/, 'Số trúng thưởng chỉ được chứa chữ số.'),
    })).min(1).max(500)
      .refine(
        (entries) => new Set(entries.map((entry) => entry.announcedNumber)).size === entries.length,
        'Mỗi số trúng thưởng chỉ được nhập một lần.',
      ),
  }).parse(request.body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const program = await client.query(
      `SELECT p.program_id, p.total_tickets FROM lottery_programs p
       WHERE p.program_id = $1
         AND (p.status IN ('ended', 'closed')
           OR (p.end_time IS NOT NULL AND p.end_time <= CURRENT_TIMESTAMP))
         AND ($2 = 'ADMIN' OR EXISTS (
           SELECT 1 FROM program_draw_operators a
           WHERE a.program_id = p.program_id AND a.operator_user_id = $3
         ))
       FOR UPDATE`,
      [programId, request.user?.role, request.user?.userId],
    );
    if (!program.rows[0]) {
      await client.query('ROLLBACK');
      response.status(404).json({ error: 'Không tìm thấy chương trình đã kết thúc được phân công.' });
      return;
    }
    const totalTickets = Number(program.rows[0].total_tickets);
    const numberLength = String(totalTickets).length;
    const entries = input.entries.map((entry) => ({
      ...entry,
      numericValue: Number.parseInt(entry.announcedNumber, 10),
      announcedNumber: entry.announcedNumber.padStart(numberLength, '0'),
    }));
    if (entries.some((entry) => entry.numericValue < 1 || entry.numericValue > totalTickets)) {
      await client.query('ROLLBACK');
      response.status(400).json({ error: `Số trúng thưởng phải nằm trong dải từ 1 đến ${totalTickets}.` });
      return;
    }
    if (new Set(entries.map((entry) => entry.announcedNumber)).size !== entries.length) {
      await client.query('ROLLBACK');
      response.status(400).json({ error: 'Mỗi số trúng thưởng chỉ được nhập cho một giải.' });
      return;
    }

    const existing = await client.query(
      `SELECT 1 FROM draws WHERE program_id = $1 AND status = 'completed' LIMIT 1`,
      [programId],
    );
    if (existing.rowCount) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Chương trình đã có kết quả và không thể nhập lại.' });
      return;
    }

    const pending = await client.query(
      `SELECT 1 FROM orders o
       JOIN order_items oi ON oi.order_id = o.order_id
       JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
       WHERE t.program_id = $1 AND o.status = 'pending'
         AND (o.expires_at IS NULL OR o.expires_at > CURRENT_TIMESTAMP)
       LIMIT 1`,
      [programId],
    );
    if (pending.rowCount) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Vẫn còn đơn hàng chờ thanh toán, chưa thể chốt kết quả.' });
      return;
    }

    const prizes = await client.query(
      `SELECT prize_id, quantity FROM prizes WHERE program_id = $1 ORDER BY prize_id`,
      [programId],
    );
    const expectedCount = prizes.rows.reduce((sum, prize) => sum + Number(prize.quantity), 0);
    if (expectedCount !== entries.length) {
      await client.query('ROLLBACK');
      response.status(400).json({ error: 'Cần nhập đúng số lượng kết quả theo số lượng giải đã cấu hình.' });
      return;
    }
    const prizeCounts = new Map<number, number>();
    for (const entry of entries) {
      prizeCounts.set(entry.prizeId, (prizeCounts.get(entry.prizeId) ?? 0) + 1);
    }
    if (prizes.rows.some((prize) => prizeCounts.get(Number(prize.prize_id)) !== Number(prize.quantity))
      || [...prizeCounts.keys()].some((prizeId) => !prizes.rows.some((prize) => Number(prize.prize_id) === prizeId))) {
      await client.query('ROLLBACK');
      response.status(400).json({ error: 'Số kết quả nhập vào không khớp với số lượng từng giải.' });
      return;
    }

    const announcedNumbers = entries.map((entry) => entry.announcedNumber);
    const tickets = await client.query(
      `SELECT t.ticket_id, t.ticket_number, o.user_id
       FROM lottery_tickets t
       JOIN order_items oi ON oi.ticket_id = t.ticket_id
       JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
       WHERE t.program_id = $1 AND t.ticket_number = ANY($2::varchar[]) AND t.status = 'sold'`,
      [programId, announcedNumbers],
    );

    const draw = await client.query(
      `INSERT INTO draws (program_id, executed_by, draw_code, status, algorithm_version, started_at, completed_at)
       VALUES ($1, $2, 'BROADCAST-' || UPPER(SUBSTRING(MD5(RANDOM()::text), 1, 12)), 'completed', 'Broadcast number matching', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       RETURNING draw_id, draw_code`,
      [programId, request.user?.userId],
    );
    const ticketByNumber = new Map<string, { ticket_id: number; ticket_number: string; user_id: number }>(
      tickets.rows.map((ticket: { ticket_id: number; ticket_number: string; user_id: number }) => [
        String(ticket.ticket_number),
        ticket,
      ] as const),
    );
    for (const [index, entry] of entries.entries()) {
      const ticket = ticketByNumber.get(entry.announcedNumber);
      const result = await client.query(
        `INSERT INTO draw_results (draw_id, program_id, ticket_id, prize_id, announced_number, result_rank, is_winner, verification_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, jsonb_build_object('source', 'broadcast', 'enteredBy', $8::bigint))
         RETURNING result_id`,
        [
          draw.rows[0].draw_id,
          programId,
          ticket?.ticket_id ?? null,
          entry.prizeId,
          entry.announcedNumber,
          index + 1,
          Boolean(ticket),
          request.user?.userId,
        ],
      );
      if (ticket) {
        await client.query(
          `INSERT INTO winners (result_id, user_id, claim_status, responsible_user_id)
           VALUES ($1, $2, 'pending', $3)`,
          [result.rows[0].result_id, ticket.user_id, request.user?.userId],
        );
      }
    }
    await client.query(
      `UPDATE lottery_programs SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE program_id = $1`,
      [programId],
    );
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'WINNERS_ENTERED_MANUALLY',
      entityType: 'PROGRAM',
      entityId: programId,
      newData: {
        drawId: draw.rows[0].draw_id,
        winnerCount: tickets.rowCount ?? 0,
        noWinnerCount: entries.length - (tickets.rowCount ?? 0),
      },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);
    await client.query('COMMIT');
    response.status(201).json({
      draw_id: draw.rows[0].draw_id,
      draw_code: draw.rows[0].draw_code,
      result_count: entries.length,
      winner_count: tickets.rowCount ?? 0,
      no_winner_count: entries.length - (tickets.rowCount ?? 0),
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.get('/api/operator/stats', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const isAdmin = request.user?.role === 'ADMIN';
  const result = isAdmin
    ? await pool.query(
        `SELECT
           COUNT(DISTINCT p.program_id)::int AS assigned,
           COUNT(DISTINCT d.program_id) FILTER (WHERE d.status = 'completed')::int AS drawn,
           COUNT(DISTINCT p.program_id) FILTER (WHERE d.draw_id IS NULL OR d.status <> 'completed')::int AS waiting,
           COUNT(DISTINCT w.winner_id)::int AS prizes,
           COUNT(DISTINCT w.winner_id) FILTER (WHERE w.claim_status = 'awarded')::int AS awarded,
           COUNT(DISTINCT w.winner_id) FILTER (WHERE w.claim_status IN ('pending', 'contacted', 'verified'))::int AS pending,
           COUNT(DISTINCT w.winner_id) FILTER (WHERE w.claim_status = 'processing')::int AS processing
         FROM lottery_programs p
         LEFT JOIN draws d ON d.program_id = p.program_id
         LEFT JOIN draw_results dr ON dr.draw_id = d.draw_id AND dr.is_winner = TRUE
         LEFT JOIN winners w ON w.result_id = dr.result_id`,
      )
    : await pool.query(
        `SELECT
           COUNT(DISTINCT a.program_id)::int AS assigned,
           COUNT(DISTINCT d.program_id) FILTER (WHERE d.status = 'completed')::int AS drawn,
           COUNT(DISTINCT a.program_id) FILTER (WHERE d.draw_id IS NULL OR d.status <> 'completed')::int AS waiting,
           COUNT(DISTINCT w.winner_id)::int AS prizes,
           COUNT(DISTINCT w.winner_id) FILTER (WHERE w.claim_status = 'awarded')::int AS awarded,
           COUNT(DISTINCT w.winner_id) FILTER (WHERE w.claim_status IN ('pending', 'contacted', 'verified'))::int AS pending,
           COUNT(DISTINCT w.winner_id) FILTER (WHERE w.claim_status = 'processing')::int AS processing
         FROM program_draw_operators a
         LEFT JOIN draws d ON d.program_id = a.program_id
         LEFT JOIN draw_results dr ON dr.draw_id = d.draw_id AND dr.is_winner = TRUE
         LEFT JOIN winners w ON w.result_id = dr.result_id
         WHERE a.operator_user_id = $1`,
        [request.user?.userId],
      );
  response.json(result.rows[0]);
}));

app.get('/api/operator/winners', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const statusFilter = typeof request.query.status === 'string' && request.query.status.trim() !== ''
    ? request.query.status.trim()
    : null;
  const programIdFilter = request.query.programId ? parsePositiveIntParam(String(request.query.programId)) : null;
  const searchFilter = typeof request.query.search === 'string' && request.query.search.trim() !== ''
    ? `%${request.query.search.trim().toLowerCase()}%`
    : null;

  const result = await pool.query(
    `SELECT w.winner_id, w.claim_status, w.won_at, w.contacted_at, w.verified_at,
            w.awarded_at, w.evidence_url, w.notes,
            t.ticket_number, o.order_code, p.program_id, p.program_code, p.program_name,
            pr.prize_name, pr.estimated_value AS prize_value,
            u.full_name AS winner_name, u.email AS winner_email,
            u.phone AS winner_phone, responsible.full_name AS responsible_name
     FROM winners w
     JOIN draw_results dr ON dr.result_id = w.result_id
     JOIN draws d ON d.draw_id = dr.draw_id
     JOIN lottery_tickets t ON t.ticket_id = dr.ticket_id
     JOIN order_items oi ON oi.ticket_id = t.ticket_id
     JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
     JOIN lottery_programs p ON p.program_id = d.program_id
     JOIN prizes pr ON pr.prize_id = dr.prize_id
     JOIN users u ON u.user_id = w.user_id
     LEFT JOIN users responsible ON responsible.user_id = w.responsible_user_id
     WHERE ($1 = 'ADMIN' OR EXISTS (
       SELECT 1 FROM program_draw_operators a
       WHERE a.program_id = d.program_id AND a.operator_user_id = $2
     ))
       AND ($3::text IS NULL OR w.claim_status = $3)
       AND ($4::bigint IS NULL OR p.program_id = $4)
       AND ($5::text IS NULL OR (
         LOWER(u.full_name) LIKE $5
         OR LOWER(u.email) LIKE $5
         OR LOWER(o.order_code) LIKE $5
         OR LOWER(t.ticket_number) LIKE $5
         OR LOWER(p.program_name) LIKE $5
       ))
     ORDER BY w.won_at DESC`,
    [request.user?.role, request.user?.userId, statusFilter, programIdFilter, searchFilter],
  );
  response.json(result.rows);
}));

app.patch('/api/operator/winners/:winnerId/status', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const winnerId = parsePositiveIntParam(request.params.winnerId);
  if (!winnerId) {
    response.status(400).json({ error: 'Mã người trúng thưởng không hợp lệ.' });
    return;
  }
  const input = z.object({
    status: z.enum(['pending', 'contacted', 'verified', 'processing', 'awarded', 'failed', 'disputed']),
    evidenceUrl: z.string().trim().max(1000).optional().or(z.literal('')),
    notes: z.string().trim().max(5000).optional().or(z.literal('')),
  }).parse(request.body);
  const result = await pool.query(
    `UPDATE winners w
     SET claim_status = $1::varchar,
         responsible_user_id = $2,
         contacted_at = CASE WHEN $1::text = 'contacted' AND contacted_at IS NULL THEN CURRENT_TIMESTAMP ELSE contacted_at END,
         verified_at = CASE WHEN $1::text = 'verified' AND verified_at IS NULL THEN CURRENT_TIMESTAMP ELSE verified_at END,
         awarded_at = CASE WHEN $1::text = 'awarded' THEN CURRENT_TIMESTAMP ELSE awarded_at END,
         claimed_at = CASE WHEN $1::text = 'awarded' THEN CURRENT_TIMESTAMP ELSE claimed_at END,
         evidence_url = CASE WHEN $3::text <> '' THEN $3::text ELSE evidence_url END,
         notes = CASE WHEN $4::text <> '' THEN $4::text ELSE notes END
     FROM draw_results dr
     JOIN draws d ON d.draw_id = dr.draw_id
     WHERE w.winner_id = $5 AND w.result_id = dr.result_id
       AND ($6::text = 'ADMIN' OR EXISTS (
         SELECT 1 FROM program_draw_operators a
         WHERE a.program_id = d.program_id AND a.operator_user_id = $2
       ))
     RETURNING w.*`,
    [input.status, request.user?.userId, input.evidenceUrl ?? '', input.notes ?? '', winnerId, request.user?.role],
  );
  if (!result.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy người thắng thuộc chương trình được phân công.' });
    return;
  }
  await writeAuditLog({
    actorUserId: request.user?.userId,
    action: 'UPDATE_WINNER_CLAIM_STATUS',
    entityType: 'WINNER',
    entityId: winnerId,
    newData: { status: input.status, evidenceUrl: input.evidenceUrl || null, notes: input.notes || null },
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'],
  });
  response.json(result.rows[0]);
}));

app.get('/api/operator/draws/:programId/record', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const result = await pool.query(
    `SELECT d.draw_code, d.algorithm_version, d.seed_commitment, d.revealed_seed, d.result_hash,
            d.started_at, d.completed_at, p.program_code, p.program_name,
            jsonb_agg(jsonb_build_object(
              'ticketNumber', dr.announced_number,
              'prizeName', pr.prize_name,
              'winnerName', u.full_name,
              'claimStatus', w.claim_status,
              'isWinner', dr.is_winner
            ) ORDER BY dr.result_rank) AS winners
     FROM draws d
     JOIN lottery_programs p ON p.program_id = d.program_id
     JOIN draw_results dr ON dr.draw_id = d.draw_id
     LEFT JOIN prizes pr ON pr.prize_id = dr.prize_id
     LEFT JOIN winners w ON w.result_id = dr.result_id
     LEFT JOIN users u ON u.user_id = w.user_id
     WHERE d.program_id = $1 AND d.status = 'completed'
       AND ($2 = 'ADMIN' OR EXISTS (
         SELECT 1 FROM program_draw_operators a
         WHERE a.program_id = d.program_id AND a.operator_user_id = $3
       ))
     GROUP BY d.draw_id, p.program_id`,
    [programId, request.user?.role, request.user?.userId],
  );
  if (!result.rows[0]) {
    response.status(404).json({ error: 'Chưa có biên bản quay hoặc chương trình không được phân công.' });
    return;
  }
  response.json(result.rows[0]);
}));

app.get('/api/operator/draws', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const result = await pool.query(
    `SELECT d.draw_id, d.draw_code, d.program_id, p.program_code, p.program_name,
            d.completed_at, d.algorithm_version,
            COUNT(dr.result_id) FILTER (WHERE dr.is_winner = TRUE)::int AS winner_count
     FROM draws d
     JOIN lottery_programs p ON p.program_id = d.program_id
     LEFT JOIN draw_results dr ON dr.draw_id = d.draw_id
     WHERE d.status = 'completed'
       AND ($1 = 'ADMIN' OR EXISTS (
         SELECT 1 FROM program_draw_operators a
         WHERE a.program_id = d.program_id AND a.operator_user_id = $2
       ))
     GROUP BY d.draw_id, p.program_id
     ORDER BY d.completed_at DESC`,
    [request.user?.role, request.user?.userId],
  );
  response.json(result.rows);
}));

app.get('/api/operator/audit', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const result = await pool.query(
    `SELECT al.audit_id, al.action, al.entity_type, al.entity_id, al.new_data, al.created_at,
            COALESCE(u.username, 'system') AS actor_username, u.full_name AS actor_name
     FROM audit_logs al
     LEFT JOIN users u ON u.user_id = al.actor_user_id
     WHERE $1 = 'ADMIN'
        OR al.actor_user_id = $2
        OR (al.entity_type = 'PROGRAM' AND EXISTS (
          SELECT 1 FROM program_draw_operators a
          WHERE a.program_id::text = al.entity_id AND a.operator_user_id = $2
        ))
     ORDER BY al.created_at DESC
     LIMIT 200`,
    [request.user?.role, request.user?.userId],
  );
  response.json(result.rows);
}));

app.post('/api/admin/programs/:programId/operators', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const input = z.object({ operatorUserId: z.coerce.number().int().positive() }).parse(request.body);
  const program = await pool.query('SELECT program_id FROM lottery_programs WHERE program_id = $1', [programId]);
  if (!program.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy chương trình.' });
    return;
  }
  const operator = await pool.query(
    `SELECT u.user_id FROM users u JOIN roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1 AND u.status = 'active' AND r.role_name = 'DRAW_OPERATOR'`,
    [input.operatorUserId],
  );
  if (!operator.rows[0]) {
    response.status(400).json({ error: 'Tài khoản không phải DRAW_OPERATOR hoặc đã bị khóa.' });
    return;
  }
  const client = await pool.connect();
  let result;
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM program_draw_operators WHERE program_id = $1', [programId]);
    result = await client.query(
      `INSERT INTO program_draw_operators (program_id, operator_user_id, assigned_by)
       VALUES ($1, $2, $3) RETURNING *`,
      [programId, input.operatorUserId, request.user?.userId],
    );
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'ASSIGN_DRAW_OPERATOR',
      entityType: 'PROGRAM',
      entityId: programId,
      newData: { operatorUserId: input.operatorUserId },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  response.status(201).json(result.rows[0]);
}));

app.get('/api/admin/stats', requireAuth, requireAdmin, asyncRoute(async (_request, response) => {
  await syncProgramStatuses();
  const [stats, monthly, statuses, roles, programs] = await Promise.all([
    pool.query(`SELECT
      (SELECT COUNT(*)::int FROM lottery_programs) AS programs,
      (SELECT COUNT(*)::int FROM lottery_programs WHERE status = 'pending_review') AS pending_review_programs,
      (SELECT COUNT(*)::int FROM orders) AS orders,
      (SELECT COUNT(*)::int FROM orders WHERE status = 'confirmed') AS confirmed_orders,
      (SELECT COUNT(*)::int FROM users) AS users,
      (SELECT COUNT(*)::int FROM lottery_tickets WHERE status = 'sold') AS sold_tickets,
      (SELECT COUNT(*)::int FROM winners) AS total_winners,
      (SELECT COUNT(*)::int FROM winners WHERE claim_status = 'awarded') AS awarded_winners,
      (SELECT COUNT(*)::int FROM winners WHERE claim_status IN ('pending', 'contacted', 'verified', 'processing')) AS pending_winners,
      COALESCE((SELECT SUM(amount) FROM payments WHERE status = 'success'), 0) AS revenue`),
    pool.query(`SELECT TO_CHAR(date_trunc('month', created_at), 'Mon') AS name,
      COUNT(*)::int AS orders, COALESCE(SUM(total_amount) FILTER (WHERE status = 'confirmed'), 0) AS revenue
      FROM orders WHERE created_at >= CURRENT_DATE - INTERVAL '6 months'
      GROUP BY date_trunc('month', created_at) ORDER BY date_trunc('month', created_at)`),
    pool.query(`SELECT status AS name, COUNT(*)::int AS value
      FROM lottery_programs GROUP BY status ORDER BY status`),
    pool.query(`SELECT r.role_name AS role, COUNT(u.user_id)::int AS count
      FROM roles r LEFT JOIN users u ON u.role_id = r.role_id
      GROUP BY r.role_name ORDER BY r.role_name`),
    pool.query(`SELECT p.*, COUNT(t.ticket_id) FILTER (WHERE t.status IN ('held', 'sold'))::int AS reserved_tickets
      FROM lottery_programs p LEFT JOIN lottery_tickets t ON t.program_id = p.program_id
      GROUP BY p.program_id ORDER BY p.created_at DESC LIMIT 10`),
  ]);
  response.json({
    stats: stats.rows[0],
    monthly: monthly.rows,
    statuses: statuses.rows,
    roles: roles.rows,
    programs: programs.rows,
  });
}));

app.get('/api/admin/users', requireAuth, requireAdmin, asyncRoute(async (_request, response) => {
  const result = await pool.query(
    `SELECT u.user_id, u.username, u.email, u.full_name, u.status, u.created_at,
            r.role_name,
            COALESCE((
              SELECT COUNT(oi.ticket_id)::int
              FROM orders o
              JOIN order_items oi ON oi.order_id = o.order_id
              WHERE o.user_id = u.user_id AND o.status = 'confirmed'
            ), 0) AS total_tickets,
            COALESCE((
              SELECT SUM(p.amount)
              FROM payments p
              JOIN orders o ON o.order_id = p.order_id
              WHERE o.user_id = u.user_id AND p.status = 'success'
            ), 0) AS total_spent
     FROM users u
     JOIN roles r ON r.role_id = u.role_id
     ORDER BY u.created_at DESC`,
  );
  response.json(result.rows.map((user) => ({
    userId: user.user_id,
    username: user.username,
    email: user.email,
    fullName: user.full_name,
    role: user.role_name,
    status: user.status,
    createdAt: user.created_at,
    totalTickets: user.total_tickets,
    totalSpent: user.total_spent,
  })));
}));

app.get('/api/admin/draw-operators', requireAuth, requireAdmin, asyncRoute(async (_request, response) => {
  const result = await pool.query(
    `SELECT u.user_id, u.username, u.full_name, u.email
     FROM users u JOIN roles r ON r.role_id = u.role_id
     WHERE r.role_name = 'DRAW_OPERATOR' AND u.status = 'active'
     ORDER BY u.full_name, u.username`,
  );
  response.json(result.rows);
}));

app.patch('/api/admin/users/:userId/status', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const userId = parsePositiveIntParam(request.params.userId);
  if (!userId) {
    response.status(400).json({ error: 'Mã tài khoản không hợp lệ.' });
    return;
  }
  const input = z.object({ status: z.enum(['active', 'inactive', 'locked']) }).parse(request.body);
  if (request.user?.userId === userId) {
    response.status(400).json({ error: 'Không thể khóa hoặc vô hiệu hóa chính tài khoản đang đăng nhập.' });
    return;
  }
  const result = await pool.query(
    `UPDATE users SET status = $1, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $2 RETURNING user_id, username, email, full_name, status`,
    [input.status, userId],
  );
  if (!result.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return;
  }
  await writeAuditLog({
    actorUserId: request.user?.userId,
    action: 'UPDATE_STATUS',
    entityType: 'USER',
    entityId: userId,
    newData: { status: input.status },
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'],
  });
  response.json(result.rows[0]);
}));

app.patch('/api/admin/users/:userId/revoke-role', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const userId = parsePositiveIntParam(request.params.userId);
  if (!userId) {
    response.status(400).json({ error: 'Mã tài khoản không hợp lệ.' });
    return;
  }
  const result = await pool.query(
    `UPDATE users SET role_id = (SELECT role_id FROM roles WHERE role_name = 'USER'),
            status = 'active', updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $1 AND role_id <> (SELECT role_id FROM roles WHERE role_name = 'ADMIN')
     RETURNING user_id, username, email`,
    [userId],
  );
  if (!result.rows[0]) {
    response.status(404).json({ error: 'Không thể thu hồi quyền tài khoản này.' });
    return;
  }
  await writeAuditLog({
    actorUserId: request.user?.userId,
    action: 'REVOKE_ROLE',
    entityType: 'USER',
    entityId: userId,
    newData: { newRole: 'USER' },
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'],
  });
  response.json(result.rows[0]);
}));

app.post('/api/admin/organizers', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const input = organizerSchema.parse(request.body);
  const passwordHash = await bcrypt.hash(input.password, 12);
  try {
    const result = await pool.query(
      `INSERT INTO users (role_id, username, email, password_hash, full_name, status, email_verified)
       SELECT role_id, $1, LOWER($2), $3, $4, 'active', TRUE FROM roles WHERE role_name = $5
       RETURNING user_id, username, email, full_name, status, created_at`,
      [input.username, input.email, passwordHash, input.fullName, input.role],
    );
    const user = result.rows[0];
    if (!user) {
      response.status(503).json({
        error: `Database chưa được cấu hình vai trò ${input.role}. Hãy chạy database/migrations/003_draw_operator_workflow.sql rồi thử lại.`,
      });
      return;
    }
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'CREATE',
      entityType: 'USER',
      entityId: user.user_id,
      newData: { role: input.role, username: user.username },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    });
    response.status(201).json({
      user: {
        userId: user.user_id,
        username: user.username,
        email: user.email,
        fullName: user.full_name,
        role: input.role,
      },
    });
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      response.status(409).json({ error: 'Tên đăng nhập hoặc email đã tồn tại.' });
      return;
    }
    throw error;
  }
}));

app.get('/api/admin/orders', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const statusFilter = typeof request.query.status === 'string' && request.query.status.trim() !== ''
    ? request.query.status.trim()
    : null;
  const programIdFilter = request.query.programId ? parsePositiveIntParam(String(request.query.programId)) : null;
  const searchFilter = typeof request.query.search === 'string' && request.query.search.trim() !== ''
    ? `%${request.query.search.trim().toLowerCase()}%`
    : null;

  const result = await pool.query(
    `SELECT o.*, u.username, u.full_name, u.email,
            jsonb_agg(jsonb_build_object(
              'ticketId', t.ticket_id,
              'ticketNumber', t.ticket_number,
              'programId', p.program_id,
              'programName', p.program_name
            ) ORDER BY t.ticket_number) AS tickets
     FROM orders o
     JOIN users u ON u.user_id = o.user_id
     JOIN order_items oi ON oi.order_id = o.order_id
     JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
     JOIN lottery_programs p ON p.program_id = t.program_id
     WHERE ($1::text IS NULL OR o.status = $1)
       AND ($2::bigint IS NULL OR p.program_id = $2)
       AND ($3::text IS NULL OR (
         LOWER(o.order_code) LIKE $3
         OR LOWER(u.username) LIKE $3
         OR LOWER(u.full_name) LIKE $3
         OR LOWER(p.program_name) LIKE $3
       ))
     GROUP BY o.order_id, u.user_id
     ORDER BY o.created_at DESC
     LIMIT 200`,
    [statusFilter, programIdFilter, searchFilter],
  );
  response.json(result.rows);
}));

app.get('/api/admin/tickets', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const programIdFilter = request.query.programId ? parsePositiveIntParam(String(request.query.programId)) : null;
  const statusFilter = typeof request.query.status === 'string' && request.query.status.trim() !== ''
    ? request.query.status.trim()
    : null;
  const result = await pool.query(
    `SELECT t.ticket_id, t.program_id, t.ticket_number, t.price, t.status, t.held_until,
            u.username, u.full_name, lo.order_code, p.program_name
     FROM lottery_tickets t
     JOIN lottery_programs p ON p.program_id = t.program_id
     LEFT JOIN LATERAL (
       SELECT o.order_code, o.user_id
       FROM order_items oi
       JOIN orders o ON o.order_id = oi.order_id
       WHERE oi.ticket_id = t.ticket_id AND o.status IN ('confirmed', 'pending')
       ORDER BY CASE WHEN o.status = 'confirmed' THEN 0 ELSE 1 END, o.created_at DESC
       LIMIT 1
     ) lo ON TRUE
     LEFT JOIN users u ON u.user_id = COALESCE(lo.user_id, t.held_by)
     WHERE ($1::bigint IS NULL OR t.program_id = $1)
       AND ($2::text IS NULL OR t.status = $2)
     ORDER BY t.program_id DESC, t.ticket_number ASC
     LIMIT 1000`,
    [programIdFilter, statusFilter],
  );
  response.json(result.rows);
}));

app.get('/api/admin/winners', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const statusFilter = typeof request.query.status === 'string' && request.query.status.trim() !== ''
    ? request.query.status.trim()
    : null;
  const programIdFilter = request.query.programId ? parsePositiveIntParam(String(request.query.programId)) : null;
  const searchFilter = typeof request.query.search === 'string' && request.query.search.trim() !== ''
    ? `%${request.query.search.trim().toLowerCase()}%`
    : null;
  const result = await pool.query(
    `SELECT w.winner_id, w.claim_status, w.won_at, w.contacted_at, w.verified_at,
            w.awarded_at, w.evidence_url, w.notes,
            t.ticket_number, o.order_code, p.program_id, p.program_code, p.program_name,
            pr.prize_name, pr.estimated_value AS prize_value,
            u.full_name AS winner_name, u.email AS winner_email, u.phone AS winner_phone,
            responsible.full_name AS responsible_name
     FROM winners w
     JOIN draw_results dr ON dr.result_id = w.result_id
     JOIN draws d ON d.draw_id = dr.draw_id
     JOIN lottery_tickets t ON t.ticket_id = dr.ticket_id
     JOIN order_items oi ON oi.ticket_id = t.ticket_id
     JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
     JOIN lottery_programs p ON p.program_id = d.program_id
     JOIN prizes pr ON pr.prize_id = dr.prize_id
     JOIN users u ON u.user_id = w.user_id
     LEFT JOIN users responsible ON responsible.user_id = w.responsible_user_id
     WHERE ($1::text IS NULL OR w.claim_status = $1)
       AND ($2::bigint IS NULL OR p.program_id = $2)
       AND ($3::text IS NULL OR (
         LOWER(u.full_name) LIKE $3
         OR LOWER(u.email) LIKE $3
         OR LOWER(o.order_code) LIKE $3
         OR LOWER(t.ticket_number) LIKE $3
         OR LOWER(p.program_name) LIKE $3
       ))
     ORDER BY w.won_at DESC`,
    [statusFilter, programIdFilter, searchFilter],
  );
  response.json(result.rows);
}));

app.get('/api/admin/audit', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const limitRaw = request.query.limit ? Number(request.query.limit) : 100;
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 && limitRaw <= 500 ? limitRaw : 100;
  try {
    const result = await pool.query(
      `SELECT a.audit_id, a.created_at, COALESCE(u.username, 'system') AS username,
              a.action, a.entity_type, a.entity_id, a.old_data, a.new_data,
              a.ip_address::text AS ip_address, a.user_agent, a.prev_hash, a.entry_hash
       FROM audit_logs a LEFT JOIN users u ON u.user_id = a.actor_user_id
       ORDER BY a.audit_id DESC LIMIT $1`,
      [limit],
    );
    response.json(result.rows);
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '42703') {
      const result = await pool.query(
        `SELECT a.audit_id, a.created_at, COALESCE(u.username, 'system') AS username,
                a.action, a.entity_type, a.entity_id, a.old_data, a.new_data,
                a.ip_address::text AS ip_address, a.user_agent
         FROM audit_logs a LEFT JOIN users u ON u.user_id = a.actor_user_id
         ORDER BY a.audit_id DESC LIMIT $1`,
        [limit],
      );
      response.json(result.rows);
      return;
    }
    throw error;
  }
}));

app.get('/api/admin/audit/verify', requireAuth, requireAdmin, asyncRoute(async (_request, response) => {
  try {
    const result = await pool.query(
      `SELECT audit_id, actor_user_id, action, entity_type, entity_id, new_data, prev_hash, entry_hash
       FROM audit_logs
       WHERE entry_hash IS NOT NULL
       ORDER BY audit_id ASC`,
    );
    const verification = verifyHashChainRows(result.rows);
    response.json(verification);
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '42703') {
      response.json({
        intact: false,
        checkedRecords: 0,
        brokenAtAuditId: null,
        reason: 'Chưa chạy migration 009_program_commitment_and_audit_hash.sql.',
      });
      return;
    }
    throw error;
  }
}));

app.post('/api/admin/programs', requireAuth, requireProgramManager, asyncRoute(async (request, response) => {
  const input = programSchema.extend({
    prizeName: z.string().trim().min(1).max(200),
    prizeValue: z.number().positive(),
    imageUrl: z.preprocess(
      (value) => value === '' ? undefined : value,
      z.string().max(1000).refine((value) => value.startsWith('/') || /^https?:\/\//.test(value), 'URL ảnh không hợp lệ.').optional(),
    ),
    videoUrl: z.preprocess(
      (value) => value === '' ? undefined : value,
      z.string().max(1000).refine((value) => value.startsWith('/') || /^https?:\/\//.test(value), 'URL video không hợp lệ.').optional(),
    ),
  }).refine((value) => !(value.imageUrl && value.videoUrl), {
    path: ['imageUrl'],
    message: 'Chỉ chọn một ảnh hoặc một video cho giải thưởng.',
  }).parse(request.body);

  if (input.startTime && input.endTime && new Date(input.startTime) >= new Date(input.endTime)) {
    response.status(400).json({ error: 'Thời gian kết thúc bán vé phải sau thời gian bắt đầu.' });
    return;
  }
  if (input.endTime && input.drawTime && new Date(input.drawTime) < new Date(input.endTime)) {
    response.status(400).json({ error: 'Thời gian quay thưởng phải từ sau thời điểm đóng bán.' });
    return;
  }

  const seedCommitment = input.commitHash ?? buildProgramCommitment(input.programCode);
  const effectiveStatus = request.user?.role === 'ADMIN'
    ? (input.status ?? 'draft')
    : (input.status === 'pending_review' ? 'pending_review' : 'draft');
  const numberLength = String(input.totalTickets).length;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO lottery_programs (
         created_by, program_code, program_name, description, rules,
         ticket_price, total_tickets, start_time, end_time, draw_time,
         seed_commitment, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        request.user?.userId, input.programCode, input.programName, input.description, input.rules,
        input.ticketPrice, input.totalTickets, input.startTime, input.endTime, input.drawTime,
        seedCommitment, effectiveStatus,
      ],
    );
    const program = result.rows[0];
    // Bulk insert all tickets in a single SQL statement instead of N round-trips
    await client.query(
      `INSERT INTO lottery_tickets (program_id, ticket_number, price)
       SELECT $1, LPAD(gs::text, $2, '0'), $3
       FROM generate_series(1, $4) AS gs`,
      [program.program_id, numberLength, input.ticketPrice, input.totalTickets],
    );
    const prizeResult = await client.query(
      `INSERT INTO prizes (program_id, prize_name, prize_type, estimated_value, image_url, video_url)
       VALUES ($1, $2, 'main', $3, $4, $5)
       RETURNING *`,
      [program.program_id, input.prizeName, input.prizeValue, input.imageUrl, input.videoUrl],
    );
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'CREATE_PROGRAM',
      entityType: 'PROGRAM',
      entityId: program.program_id,
      newData: {
        programCode: program.program_code,
        totalTickets: input.totalTickets,
        ticketPrice: input.ticketPrice,
        status: effectiveStatus,
        seedCommitment,
      },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);
    await client.query('COMMIT');
    response.status(201).json({
      ...program,
      prize_value: input.prizeValue,
      prizes: [prizeResult.rows[0]],
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.patch('/api/organizer/programs/:programId', requireAuth, requireProgramManager, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const input = z.object({
    programName: z.string().trim().min(1).max(200),
    description: z.string().max(5000).optional(),
    rules: z.string().max(10000).optional(),
    ticketPrice: z.number().nonnegative(),
    totalTickets: z.number().int().positive().max(100_000),
    startTime: z.string().datetime().optional(),
    endTime: z.string().datetime().optional(),
    drawTime: z.string().datetime().optional(),
    prizeName: z.string().trim().min(1).max(200),
    prizeValue: z.number().positive(),
  }).parse(request.body);

  if (input.startTime && input.endTime && new Date(input.startTime) >= new Date(input.endTime)) {
    response.status(400).json({ error: 'Thời gian kết thúc bán vé phải sau thời gian bắt đầu.' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock the program row cleanly without GROUP BY (PostgreSQL forbids FOR UPDATE with GROUP BY)
    const current = await client.query(
      `SELECT p.* FROM lottery_programs p
       WHERE p.program_id = $1 AND ($2 = 'ADMIN' OR p.created_by = $3)
       FOR UPDATE`,
      [programId, request.user?.role, request.user?.userId],
    );
    const program = current.rows[0];
    if (!program) {
      await client.query('ROLLBACK');
      response.status(404).json({ error: 'Không tìm thấy chương trình.' });
      return;
    }
    if (!['draft', 'rejected'].includes(program.status)) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Chỉ chương trình nháp hoặc bị từ chối mới được chỉnh sửa.' });
      return;
    }
    const reservedCount = await client.query(
      `SELECT COUNT(*)::int AS reserved_tickets
       FROM lottery_tickets
       WHERE program_id = $1 AND status IN ('sold', 'held')`,
      [programId],
    );
    if (reservedCount.rows[0].reserved_tickets > 0) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Chương trình đã có vé được giữ hoặc bán, không thể thay đổi dải vé.' });
      return;
    }
    const updated = await client.query(
      `UPDATE lottery_programs
       SET program_name = $1, description = $2, rules = $3, ticket_price = $4,
           total_tickets = $5, start_time = $6, end_time = $7, draw_time = $8,
           updated_at = CURRENT_TIMESTAMP
       WHERE program_id = $9 RETURNING *`,
      [
        input.programName, input.description, input.rules, input.ticketPrice,
        input.totalTickets, input.startTime, input.endTime, input.drawTime, programId,
      ],
    );
    const numberLength = String(input.totalTickets).length;
    await client.query('DELETE FROM lottery_tickets WHERE program_id = $1', [programId]);
    await client.query(
      `INSERT INTO lottery_tickets (program_id, ticket_number, price)
       SELECT $1, LPAD(gs::text, $2, '0'), $3
       FROM generate_series(1, $4) AS gs`,
      [programId, numberLength, input.ticketPrice, input.totalTickets],
    );
    await client.query(
      `UPDATE prizes SET prize_name = $1, estimated_value = $2 WHERE program_id = $3`,
      [input.prizeName, input.prizeValue, programId],
    );
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'UPDATE_PROGRAM',
      entityType: 'PROGRAM',
      entityId: programId,
      newData: { programName: input.programName, totalTickets: input.totalTickets, ticketPrice: input.ticketPrice },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);
    await client.query('COMMIT');
    response.json(updated.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.patch('/api/admin/programs/:programId/status', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const input = z.object({
    status: z.enum(['upcoming', 'active', 'ended', 'closed', 'rejected', 'cancelled', 'draft', 'suspended']),
    rejectionReason: z.string().trim().max(2000).optional(),
  }).parse(request.body);
  if (input.status === 'rejected' && !input.rejectionReason) {
    response.status(400).json({ error: 'Vui lòng nhập lý do từ chối chương trình.' });
    return;
  }

  const review = await pool.query(
    `SELECT p.status,
            EXISTS (
              SELECT 1 FROM program_draw_operators a
              WHERE a.program_id = p.program_id
            ) AS has_operator
     FROM lottery_programs p WHERE p.program_id = $1`,
    [programId],
  );
  if (!review.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy chương trình.' });
    return;
  }
  if (review.rows[0].status === 'completed') {
    response.status(409).json({ error: 'Chương trình đã hoàn tất quay thưởng, không thể thay đổi trạng thái.' });
    return;
  }
  if (input.status === 'upcoming' || input.status === 'active') {
    if (review.rows[0].status !== 'pending_review' && review.rows[0].status !== 'suspended') {
      response.status(409).json({ error: 'Chỉ chương trình đang chờ duyệt hoặc tạm dừng mới có thể kích hoạt.' });
      return;
    }
    if (!review.rows[0].has_operator) {
      response.status(409).json({ error: 'Vui lòng phân công ban tổ chức quay thưởng trước khi duyệt.' });
      return;
    }
  }

  const result = await pool.query(
    `UPDATE lottery_programs
     SET status = CASE
           WHEN $1 = 'upcoming' AND start_time IS NOT NULL AND start_time <= CURRENT_TIMESTAMP AND (end_time IS NULL OR end_time > CURRENT_TIMESTAMP) THEN 'active'
           WHEN $1 = 'upcoming' AND end_time IS NOT NULL AND end_time <= CURRENT_TIMESTAMP THEN 'ended'
           ELSE $1
         END,
         rejection_reason = CASE WHEN $1 = 'rejected' THEN $3 ELSE NULL END,
         reviewed_by = $4,
         reviewed_at = CURRENT_TIMESTAMP,
         published_at = CASE WHEN $1 IN ('upcoming', 'active') THEN CURRENT_TIMESTAMP ELSE published_at END,
         updated_at = CURRENT_TIMESTAMP
     WHERE program_id = $2
     RETURNING *`,
    [input.status, programId, input.rejectionReason ?? null, request.user?.userId],
  );

  const actionByStatus: Record<string, string> = {
    rejected: 'REJECT',
    cancelled: 'CANCEL',
    suspended: 'SUSPEND',
    ended: 'CLOSE',
    closed: 'CLOSE',
    upcoming: 'APPROVE',
    active: 'APPROVE',
    draft: 'REVERT_DRAFT',
  };
  await writeAuditLog({
    actorUserId: request.user?.userId,
    action: actionByStatus[input.status] ?? 'UPDATE_STATUS',
    entityType: 'PROGRAM',
    entityId: programId,
    oldData: { status: review.rows[0].status },
    newData: { status: result.rows[0].status, rejectionReason: input.rejectionReason ?? null },
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'],
  });
  response.json(result.rows[0]);
}));

app.post('/api/admin/programs/:programId/rerun-request', requireAuth, requireAdmin, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const input = z.object({ reason: z.string().trim().min(5).max(2000) }).parse(request.body);
  const program = await pool.query('SELECT program_id, status FROM lottery_programs WHERE program_id = $1', [programId]);
  if (!program.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy chương trình.' });
    return;
  }
  await writeAuditLog({
    actorUserId: request.user?.userId,
    action: 'REQUEST_RERUN_REVIEW',
    entityType: 'PROGRAM',
    entityId: programId,
    newData: { reason: input.reason, previousStatus: program.rows[0].status },
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'],
  });
  response.status(201).json({ message: 'Đã lập yêu cầu xử lý/quay lại. Kết quả cũ được giữ nguyên.' });
}));

app.post('/api/admin/programs/:programId/draw', requireAuth, requireDrawOperator, asyncRoute(async (request, response) => {
  const programId = parsePositiveIntParam(request.params.programId);
  if (!programId) {
    response.status(400).json({ error: 'Mã chương trình không hợp lệ.' });
    return;
  }
  const input = z.object({ seed: z.string().trim().min(8).max(256) }).parse(request.body);
  const seed = input.seed;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const program = await client.query(
      `SELECT p.* FROM lottery_programs p
       WHERE program_id = $1
       AND (p.status IN ('ended', 'closed')
         OR (p.end_time IS NOT NULL AND p.end_time <= CURRENT_TIMESTAMP))
       AND ($2 = 'ADMIN' OR EXISTS (
         SELECT 1 FROM program_draw_operators a
         WHERE a.program_id = p.program_id AND a.operator_user_id = $3
       ))
       FOR UPDATE`,
      [programId, request.user?.role, request.user?.userId],
    );
    const programRow = program.rows[0];
    if (!programRow) {
      await client.query('ROLLBACK');
      response.status(404).json({ error: 'Không tìm thấy chương trình đã đóng bán hoặc chưa được phân công.' });
      return;
    }

    const existing = await client.query(
      `SELECT 1 FROM draws WHERE program_id = $1 AND status = 'completed' LIMIT 1`,
      [programId],
    );
    if (existing.rowCount) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Chương trình đã có kết quả quay thưởng và không thể quay lại.' });
      return;
    }

    // Expire any stale pending orders before checking active pending orders
    await client.query(
      `WITH expired_orders AS (
         UPDATE orders
         SET status = 'expired', updated_at = CURRENT_TIMESTAMP
         WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= CURRENT_TIMESTAMP
         RETURNING order_id
       )
       UPDATE lottery_tickets t
       SET status = 'available', held_by = NULL, held_until = NULL
       FROM order_items oi
       JOIN expired_orders eo ON eo.order_id = oi.order_id
       WHERE oi.ticket_id = t.ticket_id AND t.status = 'held' AND t.program_id = $1`,
      [programId],
    );
    await client.query(
      `UPDATE lottery_tickets
       SET status = 'available', held_by = NULL, held_until = NULL
       WHERE program_id = $1 AND status = 'held' AND held_until <= CURRENT_TIMESTAMP`,
      [programId],
    );

    const pending = await client.query(
      `SELECT 1 FROM orders o
       JOIN order_items oi ON oi.order_id = o.order_id
       JOIN lottery_tickets t ON t.ticket_id = oi.ticket_id
       WHERE t.program_id = $1 AND o.status = 'pending'
         AND (o.expires_at IS NULL OR o.expires_at > CURRENT_TIMESTAMP)
       LIMIT 1`,
      [programId],
    );
    if (pending.rowCount) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Vẫn còn đơn hàng chờ thanh toán, chưa thể chốt danh sách vé.' });
      return;
    }

    const soldCountResult = await client.query(
      `SELECT COUNT(*)::int AS sold_count
       FROM lottery_tickets t
       JOIN order_items oi ON oi.ticket_id = t.ticket_id
       JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
       WHERE t.program_id = $1 AND t.status = 'sold'`,
      [programId],
    );
    if (soldCountResult.rows[0].sold_count < 1) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Chương trình chưa có vé đã thanh toán để quay thưởng.' });
      return;
    }

    const prizesResult = await client.query(
      `SELECT prize_id, prize_name, quantity FROM prizes WHERE program_id = $1 ORDER BY prize_id`,
      [programId],
    );
    const prizes = prizesResult.rows.map((row) => ({
      prizeId: Number(row.prize_id),
      prizeName: String(row.prize_name),
      quantity: Number(row.quantity),
    }));
    if (prizes.reduce((sum, prize) => sum + prize.quantity, 0) < 1) {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Chương trình chưa cấu hình giải thưởng.' });
      return;
    }

    // Use persisted pre-sale commitment, or generate & store one deterministically for legacy programs
    const commitment: string = programRow.seed_commitment
      || buildProgramCommitment(programRow.program_code, seed);
    if (!programRow.seed_commitment) {
      await client.query(
        `UPDATE lottery_programs SET seed_commitment = $1 WHERE program_id = $2`,
        [commitment, programId],
      );
    }

    const randomness = buildDrawRandomness(commitment, seed);
    const derivedEntries = deriveDeterministicDraw({
      commitment,
      seed,
      totalNumbers: Number(programRow.total_tickets),
      prizes,
    });
    const resultHash = computeResultHash(commitment, seed, derivedEntries);

    const ticketNumbers = derivedEntries.map((entry) => entry.ticketNumber);
    const matchedTicketsResult = await client.query(
      `SELECT t.ticket_id, t.ticket_number, o.user_id
       FROM lottery_tickets t
       JOIN order_items oi ON oi.ticket_id = t.ticket_id
       JOIN orders o ON o.order_id = oi.order_id AND o.status = 'confirmed'
       WHERE t.program_id = $1 AND t.ticket_number = ANY($2::varchar[]) AND t.status = 'sold'`,
      [programId, ticketNumbers],
    );
    const ticketByNumber = new Map<string, { ticket_id: number; ticket_number: string; user_id: number }>(
      matchedTicketsResult.rows.map((ticket: { ticket_id: number; ticket_number: string; user_id: number }) => [
        String(ticket.ticket_number),
        ticket,
      ] as const),
    );

    const draw = await client.query(
      `INSERT INTO draws (
         program_id, executed_by, draw_code, status, algorithm_version,
         seed_commitment, revealed_seed, result_hash, started_at, completed_at
       )
       VALUES (
         $1, $2, 'DRAW-' || UPPER(SUBSTRING(MD5(RANDOM()::text), 1, 12)),
         'completed', 'Commit-Reveal SHA-256 v1', $3, $4, $5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       )
       RETURNING *`,
      [programId, request.user?.userId, commitment, seed, resultHash],
    );

    let winnerCount = 0;
    const savedResults = [];
    for (const entry of derivedEntries) {
      const matched = ticketByNumber.get(entry.ticketNumber);
      const isWinner = Boolean(matched);
      if (isWinner) winnerCount += 1;

      const result = await client.query(
        `INSERT INTO draw_results (
           draw_id, program_id, ticket_id, prize_id,
           announced_number, result_rank, is_winner, verification_data
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         RETURNING result_id`,
        [
          draw.rows[0].draw_id,
          programId,
          matched?.ticket_id ?? null,
          entry.prizeId,
          entry.ticketNumber,
          entry.rank,
          isWinner,
          JSON.stringify({
            algorithm: 'Commit-Reveal SHA-256 v1',
            commitment,
            seed,
            randomness,
            digest: entry.digest,
            resultHash,
          }),
        ],
      );

      if (matched) {
        await client.query(
          `INSERT INTO winners (result_id, user_id, claim_status, responsible_user_id)
           VALUES ($1, $2, 'pending', $3)`,
          [result.rows[0].result_id, matched.user_id, request.user?.userId],
        );
      }

      savedResults.push({
        result_id: result.rows[0].result_id,
        prize_id: entry.prizeId,
        prize_name: entry.prizeName,
        ticket_number: entry.ticketNumber,
        rank: entry.rank,
        is_winner: isWinner,
        digest: entry.digest,
      });
    }

    await client.query(
      `UPDATE lottery_programs SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE program_id = $1`,
      [programId],
    );
    await writeAuditLog({
      actorUserId: request.user?.userId,
      action: 'DRAW_COMPLETED',
      entityType: 'PROGRAM',
      entityId: programId,
      newData: {
        drawId: draw.rows[0].draw_id,
        drawCode: draw.rows[0].draw_code,
        totalSlots: derivedEntries.length,
        winnerCount,
        noWinnerCount: derivedEntries.length - winnerCount,
        seedCommitment: commitment,
        resultHash,
      },
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    }, client);
    await client.query('COMMIT');
    response.status(201).json({
      ...draw.rows[0],
      randomness,
      result_hash: resultHash,
      winner_count: winnerCount,
      no_winner_count: derivedEntries.length - winnerCount,
      results: savedResults,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

app.use((error: unknown, request: Request, response: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) {
    const details = error.flatten();
    const firstFieldError = Object.values(details.fieldErrors).flat()[0];
    response.status(400).json({
      error: typeof firstFieldError === 'string' ? firstFieldError : 'Dữ liệu không hợp lệ.',
      details,
    });
    return;
  }
  if (error instanceof CorsOriginError) {
    logEvent('SECURITY', 'cors_rejected', {
      requestId: (request as AuthenticatedRequest).requestId,
      origin: request.headers.origin,
      path: request.originalUrl,
    });
    response.status(403).json({ error: 'Origin không được phép truy cập API.' });
    return;
  }
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const pgCode = String((error as { code?: unknown }).code);
    if (pgCode === '22P02') {
      response.status(400).json({ error: 'Tham số truy vấn không đúng định dạng.' });
      return;
    }
    if (pgCode === '23505') {
      response.status(409).json({ error: 'Dữ liệu bị trùng lặp với bản ghi đã tồn tại.' });
      return;
    }
    if (pgCode === '23503' || pgCode === '23514') {
      response.status(400).json({ error: 'Dữ liệu vi phạm ràng buộc toàn vẹn.' });
      return;
    }
  }
  logEvent('ERROR', 'unhandled_server_error', {
    requestId: (request as AuthenticatedRequest).requestId,
    method: request.method,
    path: request.originalUrl,
    message: error instanceof Error ? error.message : 'Unknown error',
  });
  response.status(500).json({ error: 'Đã xảy ra lỗi máy chủ.' });
});

export { app };
