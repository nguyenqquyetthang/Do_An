CREATE TABLE IF NOT EXISTS account_security_codes (
    user_id BIGINT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    purpose VARCHAR(30) NOT NULL,
    otp_hash CHAR(64) NOT NULL,
    otp_salt CHAR(32) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_sent_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_account_security_purpose CHECK (
        purpose IN ('change_username', 'change_password', 'recover_username', 'reset_password')
    ),
    CONSTRAINT ck_account_security_attempts CHECK (attempts >= 0)
);
