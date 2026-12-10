-- NIK is no longer used anywhere in auth/OTP. NIM is the sole identity field
-- for admin, mahasiswa and super_admin; service accounts stay email-only.
UPDATE users SET nik = NULL;

ALTER TABLE users DROP COLUMN IF EXISTS nik;
