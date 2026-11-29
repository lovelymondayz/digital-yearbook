-- Replace the partial unique index with a full one so ON CONFLICT (nim)
-- in the seed migration can infer the arbiter index.
DROP INDEX IF EXISTS idx_users_nim;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nim ON users (nim);
