import nodemailer from 'nodemailer';
import { config } from '../config/env.js';

export async function sendVerificationEmail(email: string, otp: string): Promise<void> {
  const { smtpUser, smtpAppPassword } = config;
  if (!smtpUser || !smtpAppPassword) {
    throw new Error('SMTP_USER and SMTP_APP_PASSWORD must be configured to send verification emails.');
  }

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user: smtpUser,
      pass: smtpAppPassword.replace(/\s/g, ''),
    },
  });

  await transporter.sendMail({
    from: smtpUser,
    to: email,
    subject: 'Mã xác minh tài khoản LuckyDraw',
    text: `Mã OTP xác minh tài khoản LuckyDraw của bạn là ${otp}. Mã có hiệu lực trong 10 phút.`,
    html: `<p>Mã OTP xác minh tài khoản LuckyDraw của bạn là:</p><p style="font-size:24px;font-weight:bold;letter-spacing:6px">${otp}</p><p>Mã có hiệu lực trong 10 phút. Không chia sẻ mã này với người khác.</p>`,
  });
}
