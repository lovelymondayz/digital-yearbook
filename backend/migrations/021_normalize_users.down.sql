-- Irreversible data normalization: the original per-user roles are not stored.
-- Rolling back is a no-op so migrations stay in sync.
SELECT 1;
