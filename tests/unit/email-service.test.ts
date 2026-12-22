import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

process.env.JWT_SECRET ??= 'unit-test-jwt-secret-that-is-at-least-32-characters';

const [{ config }, { sendVerificationEmail }] = await Promise.all([
  import('../../backend/src/config/env.js'),
  import('../../backend/src/services/email.service.js'),
]);

describe('email service', () => {
  it('reports missing SMTP configuration instead of silently sending', async () => {
    const previousUser = config.smtpUser;
    const previousPassword = config.smtpAppPassword;

    try {
      config.smtpUser = '';
      config.smtpAppPassword = '';

      await assert.rejects(
        sendVerificationEmail('buyer@example.test', '123456'),
        /SMTP_USER and SMTP_APP_PASSWORD must be configured/,
      );
    } finally {
      config.smtpUser = previousUser;
      config.smtpAppPassword = previousPassword;
    }
  });
});
