-- OTP login support: NIM identity, one-time codes and login activity events.
ALTER TABLE users ADD COLUMN IF NOT EXISTS nim VARCHAR(50);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nim ON users (nim) WHERE nim IS NOT NULL;

ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_hash VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_attempts INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS login_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    nim VARCHAR(50),
    email VARCHAR(255),
    event_type VARCHAR(50) NOT NULL,
    status VARCHAR(20) NOT NULL,
    ip_address INET,
    user_agent TEXT,
    details JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_events_created_at ON login_events (created_at);
CREATE INDEX IF NOT EXISTS idx_login_events_nim ON login_events (nim);
CREATE INDEX IF NOT EXISTS idx_login_events_event_type ON login_events (event_type);
