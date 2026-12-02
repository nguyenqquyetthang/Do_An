import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { issueToken } from '../middleware/auth.js';
import type { AuthenticatedRequest } from '../types/http.js';
import type { Response } from 'express';
import { sendVerificationEmail } from '../services/email.service.js';
import { logEvent } from '../middleware/logger.js';
import { writeAuditLog } from '../services/audit.service.js';

const credentialsSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(6).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().min(3).max(255),
  password: z.string().min(6).max(128),
});

const registerSchema = credentialsSchema.extend({
  fullName: z.string().trim().min(2).max(150),
  username: z.string().trim().min(3).max(50).regex(
    /^[A-Za-z0-9_.-]+$/,
    'Tên đăng nhập chỉ được chứa chữ không dấu, số, dấu gạch dưới, chấm hoặc gạch ngang.',
  ),
  confirmPassword: z.string().min(6).max(128),
}).refine((input) => input.password === input.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Mật khẩu xác nhận không khớp.',
});

const verificationSchema = z.object({
  email: z.string().email().max(255),
  otp: z.string().regex(/^\d{6}$/, 'Mã OTP phải gồm 6 chữ số.'),
});

const usernameSchema = z.string().trim().min(3).max(50).regex(
  /^[A-Za-z0-9_.-]+$/,
  'Tên tài khoản chỉ được chứa chữ không dấu, số, dấu gạch dưới, dấu chấm hoặc dấu gạch ngang.',
);

const securityOtpRequestSchema = z.object({
  purpose: z.enum(['change_username', 'change_password']),
});

const recoveryOtpRequestSchema = z.object({
  email: z.string().email().max(255),
  purpose: z.enum(['recover_username', 'reset_password']),
});

const otpSchema = z.string().regex(/^\d{6}$/, 'Mã OTP phải gồm 6 chữ số.');

const changeUsernameSchema = z.object({
  username: usernameSchema,
  otp: otpSchema,
});

const passwordChangeSchema = z.object({
  otp: otpSchema,
  newPassword: z.string().min(6).max(128),
  confirmPassword: z.string().min(6).max(128),
}).refine((input) => input.newPassword === input.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Mật khẩu xác nhận không khớp.',
});

const passwordRecoverySchema = passwordChangeSchema.extend({
  email: z.string().email().max(255),
});

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  phone: z.string().trim().max(20).optional().or(z.literal('')),
  address: z.string().trim().max(500).optional().or(z.literal('')),
  province: z.string().trim().max(100).optional().or(z.literal('')),
  district: z.string().trim().max(100).optional().or(z.literal('')),
  ward: z.string().trim().max(100).optional().or(z.literal('')),
  preferredContactMethod: z.enum(['email', 'phone', 'zalo']).optional(),
});

type SecurityOtpPurpose =
  | 'change_username'
  | 'change_password'
  | 'recover_username'
  | 'reset_password';

async function issueSecurityOtp(userId: number, purpose: SecurityOtpPurpose) {
  const result = await pool.query(
    `SELECT u.email, u.status, u.email_verified
     FROM users u
     WHERE u.user_id = $1`,
    [userId],
  );
  const user = result.rows[0];
  if (!user || user.status !== 'active' || !user.email_verified) {
    return { status: 'unavailable' as const };
  }
  const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex');
  const codeResult = await pool.query(
    `INSERT INTO account_security_codes
       (user_id, purpose, otp_hash, otp_salt, expires_at, attempts, last_sent_at)
     VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP + INTERVAL '10 minutes', 0, CURRENT_TIMESTAMP)
     ON CONFLICT (user_id) DO UPDATE
       SET purpose = EXCLUDED.purpose,
           otp_hash = EXCLUDED.otp_hash,
           otp_salt = EXCLUDED.otp_salt,
           expires_at = EXCLUDED.expires_at,
           attempts = 0,
           last_sent_at = EXCLUDED.last_sent_at
     WHERE account_security_codes.last_sent_at <= CURRENT_TIMESTAMP - INTERVAL '60 seconds'
     RETURNING user_id`,
    [userId, purpose, otpHash, salt],
  );
  if (codeResult.rowCount === 0) {
    return { status: 'cooldown' as const };
  }
  await sendVerificationEmail(user.email, otp);
  return { status: 'sent' as const, email: user.email };
}

async function verifySecurityOtp(
  client: PoolClient,
  userId: number | string,
  purpose: SecurityOtpPurpose,
  otp: string,
) {
  const result = await client.query(
    `SELECT otp_hash, otp_salt, expires_at, attempts
     FROM account_security_codes
     WHERE user_id = $1 AND purpose = $2
     FOR UPDATE`,
    [userId, purpose],
  );
  const savedCode = result.rows[0];
  if (!savedCode) {
    return { valid: false as const, status: 400, error: 'Mã OTP không đúng hoặc đã hết hạn.' };
  }
  if (new Date(savedCode.expires_at).getTime() <= Date.now()) {
    await client.query('DELETE FROM account_security_codes WHERE user_id = $1', [userId]);
    return { valid: false as const, status: 400, error: 'Mã OTP đã hết hạn. Vui lòng yêu cầu mã mới.' };
  }
  if (savedCode.attempts >= 5) {
    return { valid: false as const, status: 429, error: 'Bạn đã nhập sai OTP quá số lần cho phép. Vui lòng yêu cầu mã mới.' };
  }

  const candidateHash = crypto.createHash('sha256')
    .update(`${savedCode.otp_salt}:${otp}`)
    .digest();
  const expectedHash = Buffer.from(savedCode.otp_hash, 'hex');
  if (!crypto.timingSafeEqual(candidateHash, expectedHash)) {
    await client.query(
      'UPDATE account_security_codes SET attempts = attempts + 1 WHERE user_id = $1',
      [userId],
    );
    return { valid: false as const, status: 400, error: 'Mã OTP không đúng.' };
  }
  return { valid: true as const };
}

export async function register(request: AuthenticatedRequest, response: Response) {
  const input = registerSchema.parse(request.body);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const client = await pool.connect();
  let user: { user_id: number | string; email: string };
  const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex');
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO users (role_id, username, email, password_hash, full_name, status, email_verified)
       SELECT role_id, $1, LOWER($2), $3, $4, 'inactive', FALSE
       FROM roles WHERE role_name = 'USER'
       RETURNING user_id, username, email, full_name`,
      [input.username, input.email, passwordHash, input.fullName],
    );
    user = result.rows[0];
    await client.query(
      `INSERT INTO email_verification_codes (user_id, otp_hash, otp_salt, expires_at, last_sent_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '10 minutes', CURRENT_TIMESTAMP)`,
      [user.user_id, otpHash, salt],
    );
    await client.query('COMMIT');
  } catch (error: unknown) {
    await client.query('ROLLBACK');
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      const constraint = 'constraint' in error && error.constraint === 'users_email_key' ? 'email' : 'username';
      response.status(409).json({
        error: constraint === 'email'
          ? 'Email này đã được đăng ký. Vui lòng dùng email khác hoặc đăng nhập.'
          : 'Tên đăng nhập đã tồn tại. Vui lòng chọn tên khác.',
      });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
  await sendVerificationEmail(user.email, otp);
  response.status(201).json({
    message: 'Tài khoản đã được tạo. Vui lòng nhập mã OTP gửi đến Gmail để kích hoạt.',
    email: user.email,
  });
}

export async function verifyEmail(request: AuthenticatedRequest, response: Response) {
  const input = verificationSchema.parse(request.body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userResult = await client.query(
      `SELECT u.user_id FROM users u
       JOIN roles r ON r.role_id = u.role_id
       WHERE LOWER(u.email) = LOWER($1) AND r.role_name = 'USER'
         AND u.status = 'inactive' AND u.email_verified = FALSE
       FOR UPDATE OF u`,
      [input.email],
    );
    const user = userResult.rows[0];
    if (!user) {
      await client.query('ROLLBACK');
      response.status(400).json({ error: 'Tài khoản hoặc mã xác minh không hợp lệ.' });
      return;
    }

    const codeResult = await client.query(
      `SELECT otp_hash, otp_salt, expires_at, attempts
       FROM email_verification_codes WHERE user_id = $1 FOR UPDATE`,
      [user.user_id],
    );
    const savedCode = codeResult.rows[0];
    if (!savedCode || new Date(savedCode.expires_at).getTime() <= Date.now()) {
      await client.query('ROLLBACK');
      response.status(400).json({ error: 'Mã OTP đã hết hạn. Vui lòng yêu cầu gửi mã mới.' });
      return;
    }
    if (savedCode.attempts >= 5) {
      await client.query('ROLLBACK');
      response.status(429).json({ error: 'Bạn đã nhập sai OTP quá số lần cho phép. Vui lòng yêu cầu mã mới.' });
      return;
    }

    const candidateHash = crypto.createHash('sha256')
      .update(`${savedCode.otp_salt}:${input.otp}`)
      .digest();
    const expectedHash = Buffer.from(savedCode.otp_hash, 'hex');
    if (!crypto.timingSafeEqual(candidateHash, expectedHash)) {
      await client.query(
        'UPDATE email_verification_codes SET attempts = attempts + 1 WHERE user_id = $1',
        [user.user_id],
      );
      await client.query('COMMIT');
      response.status(400).json({ error: 'Mã OTP không đúng.' });
      return;
    }

    await client.query(
      `UPDATE users SET status = 'active', email_verified = TRUE, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $1`,
      [user.user_id],
    );
    await client.query('DELETE FROM email_verification_codes WHERE user_id = $1', [user.user_id]);
    await client.query('COMMIT');
    response.json({ message: 'Xác minh Gmail thành công. Tài khoản đã được kích hoạt.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function resendVerificationCode(request: AuthenticatedRequest, response: Response) {
  const input = z.object({ email: z.string().email().max(255) }).parse(request.body);
  const result = await pool.query(
    `SELECT u.user_id, u.email, c.last_sent_at
     FROM users u
     JOIN roles r ON r.role_id = u.role_id
     LEFT JOIN email_verification_codes c ON c.user_id = u.user_id
     WHERE LOWER(u.email) = LOWER($1) AND r.role_name = 'USER'
       AND u.status = 'inactive' AND u.email_verified = FALSE`,
    [input.email],
  );
  const user = result.rows[0];
  if (!user) {
    response.json({ message: 'Nếu tài khoản đang chờ xác minh, mã OTP sẽ được gửi đến Gmail.' });
    return;
  }
  if (user.last_sent_at && Date.now() - new Date(user.last_sent_at).getTime() < 60_000) {
    response.status(429).json({ error: 'Vui lòng đợi 60 giây trước khi yêu cầu gửi lại mã OTP.' });
    return;
  }

  const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex');
  await pool.query(
    `INSERT INTO email_verification_codes (user_id, otp_hash, otp_salt, expires_at, attempts, last_sent_at)
     VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '10 minutes', 0, CURRENT_TIMESTAMP)
     ON CONFLICT (user_id) DO UPDATE
       SET otp_hash = EXCLUDED.otp_hash, otp_salt = EXCLUDED.otp_salt,
           expires_at = EXCLUDED.expires_at, attempts = 0, last_sent_at = EXCLUDED.last_sent_at`,
    [user.user_id, otpHash, salt],
  );
  await sendVerificationEmail(user.email, otp);
  response.json({ message: 'Mã OTP mới đã được gửi đến Gmail của bạn.' });
}

export async function requestSecurityOtp(request: AuthenticatedRequest, response: Response) {
  const input = securityOtpRequestSchema.parse(request.body);
  const result = await issueSecurityOtp(request.user!.userId, input.purpose);
  if (result.status === 'unavailable') {
    response.status(403).json({ error: 'Tài khoản cần có Gmail đã xác minh để thực hiện thao tác này.' });
    return;
  }
  if (result.status === 'cooldown') {
    response.status(429).json({ error: 'Vui lòng đợi 60 giây trước khi yêu cầu gửi mã OTP mới.' });
    return;
  }
  response.json({
    message: 'Mã OTP đã được gửi đến Gmail đăng ký của bạn.',
    email: result.email,
  });
}

export async function requestRecoveryOtp(request: AuthenticatedRequest, response: Response) {
  const input = recoveryOtpRequestSchema.parse(request.body);
  const result = await pool.query(
    `SELECT user_id FROM users
     WHERE LOWER(email) = LOWER($1) AND status = 'active' AND email_verified = TRUE`,
    [input.email],
  );
  const user = result.rows[0];
  if (user) {
    await issueSecurityOtp(user.user_id, input.purpose);
  }
  response.json({
    message: 'Nếu Gmail thuộc tài khoản đã xác minh, mã OTP sẽ được gửi đến hộp thư đó.',
  });
}

export async function login(request: AuthenticatedRequest, response: Response) {
  const input = loginSchema.parse(request.body);
  const result = await pool.query(
    `SELECT u.user_id, u.username, u.email, u.full_name, u.password_hash, u.status,
            u.email_verified, u.phone, u.address, u.preferred_contact_method, r.role_name
     FROM users u JOIN roles r ON r.role_id = u.role_id
     WHERE LOWER(u.email) = LOWER($1) OR u.username = $1
     ORDER BY CASE WHEN LOWER(u.email) = LOWER($1) THEN 0 ELSE 1 END
     LIMIT 1`,
    [input.email],
  );
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(input.password, user.password_hash))) {
    logEvent('SECURITY', 'login_failed', {
      requestId: request.requestId,
      identifier: input.email,
      ip: request.ip,
      reason: 'invalid_credentials',
    });
    response.status(401).json({ error: 'Gmail/tên tài khoản hoặc mật khẩu chưa đúng.' });
    return;
  }
  if (user.role_name === 'USER' && !user.email_verified) {
    logEvent('SECURITY', 'login_blocked_unverified', {
      requestId: request.requestId,
      userId: user.user_id,
      ip: request.ip,
    });
    response.status(403).json({ error: 'Tài khoản chưa được kích hoạt. Hãy xác minh Gmail bằng mã OTP trước khi đăng nhập.' });
    return;
  }
  if (user.status !== 'active') {
    logEvent('SECURITY', 'login_blocked_status', {
      requestId: request.requestId,
      userId: user.user_id,
      status: user.status,
      ip: request.ip,
    });
    response.status(401).json({ error: 'Gmail/tên tài khoản hoặc mật khẩu chưa đúng.' });
    return;
  }
  await writeAuditLog({
    actorUserId: Number(user.user_id),
    action: 'LOGIN_SUCCESS',
    entityType: 'USER',
    entityId: user.user_id,
    newData: { role: user.role_name, username: user.username },
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'],
  }).catch(() => undefined);
  response.json({
    user: {
      userId: Number(user.user_id),
      username: user.username,
      email: user.email,
      fullName: user.full_name,
      phone: user.phone,
      address: user.address,
      preferredContactMethod: user.preferred_contact_method,
      profileComplete: Boolean(user.phone?.trim() && user.address?.trim() && user.preferred_contact_method),
      role: user.role_name,
    },
    token: issueToken(Number(user.user_id), user.role_name),
  });
}

export async function me(request: AuthenticatedRequest, response: Response) {
  const result = await pool.query(
    `SELECT u.user_id, u.username, u.email, u.full_name, u.phone, u.address,
            u.province, u.district, u.ward, u.preferred_contact_method,
            u.email_verified, r.role_name
     FROM users u
     JOIN roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1`,
    [request.user?.userId],
  );
  const user = result.rows[0];
  if (!user) {
    response.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return;
  }

  response.json({
    user: {
      userId: user.user_id,
      username: user.username,
      email: user.email,
      fullName: user.full_name,
      phone: user.phone,
      address: user.address,
      province: user.province,
      district: user.district,
      ward: user.ward,
      preferredContactMethod: user.preferred_contact_method,
      profileComplete: Boolean(
        user.role_name !== 'USER'
        || (user.email_verified && user.phone?.trim() && user.address?.trim() && user.preferred_contact_method),
      ),
      balance: 0,
      role: user.role_name,
    },
  });
}

export async function updateProfile(request: AuthenticatedRequest, response: Response) {
  const input = profileSchema.parse(request.body);
  if (
    request.user?.role === 'USER'
    && (!input.phone?.trim() || !input.address?.trim() || !input.preferredContactMethod)
  ) {
    response.status(400).json({ error: 'Vui lòng nhập số điện thoại, địa chỉ và phương thức liên lạc.' });
    return;
  }
  const result = await pool.query(
    `UPDATE users
       SET full_name = $1, phone = NULLIF($2, ''), address = NULLIF($3, ''),
           province = NULLIF($4, ''), district = NULLIF($5, ''), ward = NULLIF($6, ''),
           preferred_contact_method = COALESCE($7, preferred_contact_method),
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $8
       RETURNING user_id, username, email, full_name, phone, address, province, district, ward, preferred_contact_method`,
      [
        input.fullName, input.phone ?? '', input.address ?? '', input.province ?? '',
        input.district ?? '', input.ward ?? '', input.preferredContactMethod ?? null,
        request.user?.userId,
    ],
  );
  if (!result.rows[0]) {
    response.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return;
  }

  const user = result.rows[0];
  response.json({ user: {
    userId: user.user_id,
    username: user.username,
    email: user.email,
    fullName: user.full_name,
    phone: user.phone,
    address: user.address,
    province: user.province,
    district: user.district,
    ward: user.ward,
    preferredContactMethod: user.preferred_contact_method,
    profileComplete: Boolean(
      request.user?.role !== 'USER'
      || (user.phone?.trim() && user.address?.trim() && user.preferred_contact_method),
    ),
    role: request.user?.role ?? 'USER',
  } });
}

export async function changeUsername(request: AuthenticatedRequest, response: Response) {
  const input = changeUsernameSchema.parse(request.body);
  const userId = request.user!.userId;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const verification = await verifySecurityOtp(client, userId, 'change_username', input.otp);
    if (!verification.valid) {
      await client.query('COMMIT');
      response.status(verification.status).json({ error: verification.error });
      return;
    }

    const result = await client.query(
      `UPDATE users SET username = $1, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $2
       RETURNING username`,
      [input.username, userId],
    );
    await client.query('DELETE FROM account_security_codes WHERE user_id = $1', [userId]);
    await client.query('COMMIT');
    response.json({ message: 'Đã đổi tên tài khoản.', username: result.rows[0].username });
  } catch (error: unknown) {
    await client.query('ROLLBACK');
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      response.status(409).json({ error: 'Tên tài khoản đã được sử dụng. Hãy chọn tên khác.' });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function changePassword(request: AuthenticatedRequest, response: Response) {
  const input = passwordChangeSchema.parse(request.body);
  const userId = request.user!.userId;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const verification = await verifySecurityOtp(client, userId, 'change_password', input.otp);
    if (!verification.valid) {
      await client.query('COMMIT');
      response.status(verification.status).json({ error: verification.error });
      return;
    }

    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    await client.query(
      'UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2',
      [passwordHash, userId],
    );
    await client.query('DELETE FROM account_security_codes WHERE user_id = $1', [userId]);
    await client.query('COMMIT');
    response.json({ message: 'Đổi mật khẩu thành công.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function recoverUsername(request: AuthenticatedRequest, response: Response) {
  const input = verificationSchema.parse(request.body);
  const accountResult = await pool.query(
    `SELECT user_id FROM users
     WHERE LOWER(email) = LOWER($1) AND status = 'active' AND email_verified = TRUE`,
    [input.email],
  );
  const user = accountResult.rows[0];
  if (!user) {
    response.status(400).json({ error: 'Gmail hoặc mã OTP không hợp lệ.' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const verification = await verifySecurityOtp(client, user.user_id, 'recover_username', input.otp);
    if (!verification.valid) {
      await client.query('COMMIT');
      response.status(400).json({ error: 'Gmail hoặc mã OTP không hợp lệ hoặc đã hết hạn.' });
      return;
    }
    const result = await client.query('SELECT username FROM users WHERE user_id = $1', [user.user_id]);
    await client.query('DELETE FROM account_security_codes WHERE user_id = $1', [user.user_id]);
    await client.query('COMMIT');
    response.json({ username: result.rows[0].username });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function resetForgottenPassword(request: AuthenticatedRequest, response: Response) {
  const input = passwordRecoverySchema.parse(request.body);
  const accountResult = await pool.query(
    `SELECT user_id FROM users
     WHERE LOWER(email) = LOWER($1) AND status = 'active' AND email_verified = TRUE`,
    [input.email],
  );
  const user = accountResult.rows[0];
  if (!user) {
    response.status(400).json({ error: 'Gmail hoặc mã OTP không hợp lệ.' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const verification = await verifySecurityOtp(client, user.user_id, 'reset_password', input.otp);
    if (!verification.valid) {
      await client.query('COMMIT');
      response.status(400).json({ error: 'Gmail hoặc mã OTP không hợp lệ hoặc đã hết hạn.' });
      return;
    }
    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    await client.query(
      'UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2',
      [passwordHash, user.user_id],
    );
    await client.query('DELETE FROM account_security_codes WHERE user_id = $1', [user.user_id]);
    await client.query('COMMIT');
    response.json({ message: 'Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
