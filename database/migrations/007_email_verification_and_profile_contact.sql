ALTER TABLE users
    ADD COLUMN IF NOT EXISTS preferred_contact_method VARCHAR(20);

ALTER TABLE users
    ALTER COLUMN email_verified SET DEFAULT FALSE;

UPDATE users
SET email_verified = TRUE
WHERE status = 'active' AND email_verified = FALSE;

CREATE TABLE IF NOT EXISTS email_verification_codes (
    user_id BIGINT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    otp_hash CHAR(64) NOT NULL,
    otp_salt CHAR(32) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_sent_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_email_verification_attempts CHECK (attempts >= 0)
);
