-- Migration 009: Program pre-sale Commit-Reveal seed_commitment, audit log hash chain, and performance indexes
ALTER TABLE lottery_programs
    ADD COLUMN IF NOT EXISTS seed_commitment CHAR(64);

ALTER TABLE audit_logs
    ADD COLUMN IF NOT EXISTS prev_hash CHAR(64),
    ADD COLUMN IF NOT EXISTS entry_hash CHAR(64);

CREATE INDEX IF NOT EXISTS idx_orders_pending_expires
    ON orders(expires_at)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_programs_schedule
    ON lottery_programs(status, start_time, end_time);
