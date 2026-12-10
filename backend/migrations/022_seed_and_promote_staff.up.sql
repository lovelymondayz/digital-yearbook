-- Add two seed accounts and promote staff accounts to admin.
--
-- The NIM unique index is relaxed only for the shared staff placeholder
-- 9999999999; every real NIM stays unique. Staff also get that value as NIK so
-- the existing admin NIK+email login keeps working end-to-end.

INSERT INTO users (nim, email, password_hash, full_name, role, status)
SELECT '2012201008', 'mchmdirvaan@gmail.com', 'otp-only', 'MUHAMMAD IRFAN', 'viewer', 'active'
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'mchmdirvaan@gmail.com');

INSERT INTO users (nim, email, password_hash, full_name, role, status)
SELECT '5555555555', 'lany.lvien75@gmail.com', 'otp-only', 'LANY LANY', 'viewer', 'active'
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'lany.lvien75@gmail.com');

DROP INDEX IF EXISTS idx_users_nim;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nim
    ON users (nim)
    WHERE nim IS NOT NULL AND nim <> '9999999999';

UPDATE users
SET role = 'admin',
    nim = '9999999999',
    nik = '9999999999',
    password_hash = 'otp-only'
WHERE role = 'karyawan';
