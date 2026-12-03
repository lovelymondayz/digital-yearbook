-- Normalize the user dataset for OTP-only access.
--
-- Everyone becomes a viewer with NIM-based identity and no NIK, except:
--   * the three graduation service accounts, which keep their current role and
--     sign in with email alone (see otp.go otpServiceAccounts), and
--   * the platform super admin, because demoting the only super admin would
--     lock the admin panel out entirely.
--
-- password_hash becomes the non-bcrypt sentinel 'otp-only', so password login
-- fails for these accounts while OTP login keeps working.

UPDATE users
SET role = 'viewer',
    nik = NULL,
    password_hash = 'otp-only'
WHERE email NOT IN (
        'arjism@upnvj.ac.id',
        'contact@arjism.com',
        'wisuda@thamrin.ac.id'
      )
  AND role <> 'super_admin';

-- Service accounts must never be able to authenticate with a password.
UPDATE users
SET password_hash = 'otp-only'
WHERE email IN (
        'arjism@upnvj.ac.id',
        'contact@arjism.com',
        'wisuda@thamrin.ac.id'
      )
  AND (password_hash IS NULL OR password_hash = '');
