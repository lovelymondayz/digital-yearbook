-- Restore the (empty) NIK column. Original values were intentionally dropped.
ALTER TABLE users ADD COLUMN IF NOT EXISTS nik VARCHAR;
