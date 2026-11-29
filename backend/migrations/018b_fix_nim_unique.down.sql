DROP INDEX IF EXISTS idx_users_nim;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nim ON users (nim) WHERE nim IS NOT NULL;
