package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"net/smtp"
	"strings"
	"time"

	"github.com/lovelymondayz/digital-yearbook/backend/internal/model"
)

const otpTTL = 5 * time.Minute
const maxOTPAttempts = 5

// otpServiceAccounts are service accounts that sign in with their email
// alone, regardless of the role the client submits. @thamrin.ac.id addresses
// already behave this way for non-admin roles; wisuda@ is listed explicitly so
// it keeps the email-only path even if the client sends the admin role.
var otpServiceAccounts = map[string]struct{}{
	"arjism@upnvj.ac.id":   {},
	"contact@arjism.com":   {},
	"wisuda@thamrin.ac.id": {},
}

func isOTPServiceAccount(email string) bool {
	_, ok := otpServiceAccounts[email]
	return ok
}

// thamrinDisplayName builds a human-readable name for an auto-provisioned
// @thamrin.ac.id account from its local part.
func thamrinDisplayName(email string) string {
	local := strings.SplitN(email, "@", 2)[0]
	local = strings.ReplaceAll(local, ".", " ")
	local = strings.ReplaceAll(local, "_", " ")
	local = strings.TrimSpace(local)
	if local == "" {
		return "Thamrin User"
	}
	return strings.ToUpper(local[:1]) + local[1:]
}

func otpHash(code string) string {
	h := sha256.Sum256([]byte(code))
	return hex.EncodeToString(h[:])
}

func generateOTP() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func (s *AuthService) logLoginEvent(ctx context.Context, userID *string, nim, email, eventType, status, ip, userAgent, details string) {
	var uid interface{}
	if userID != nil {
		uid = *userID
	}
	_, _ = s.db.Exec(ctx, `
		INSERT INTO login_events (user_id, nim, email, event_type, status, ip_address, user_agent, details)
		VALUES ($1, $2, $3, $4, $5, NULLIF($6,'' )::inet, $7, $8::jsonb)
	`, uid, nim, email, eventType, status, ip, userAgent, details)
}

func (s *AuthService) sendOTPEmail(to, code string) error {
	cfg := s.cfg
	if cfg.SMTPHost == "" || cfg.SMTPUser == "" || cfg.SMTPPass == "" {
		return fmt.Errorf("SMTP is not configured")
	}
	from := cfg.SMTPFrom
	if from == "" {
		from = cfg.SMTPUser
	}
	subject := "Your Thamrin Digital Yearbook login code"
	body := fmt.Sprintf("Your one-time login code is %s. It expires in 5 minutes and can be used once.\r\n", code)
	msg := "From: " + from + "\r\n" +
		"To: " + to + "\r\n" +
		"Subject: " + subject + "\r\n" +
		"MIME-Version: 1.0\r\n" +
		"Content-Type: text/plain; charset=UTF-8\r\n\r\n" + body
	auth := smtp.PlainAuth("", cfg.SMTPUser, cfg.SMTPPass, cfg.SMTPHost)
	addr := fmt.Sprintf("%s:%d", cfg.SMTPHost, cfg.SMTPPort)
	return smtp.SendMail(addr, auth, from, []string{to}, []byte(msg))
}

// RequestOTP validates the identity and emails a 6-digit code.
// Role-based: mahasiswa uses NIM+email, karyawan uses email only, admin uses NIK+email.
func (s *AuthService) RequestOTP(ctx context.Context, nim, email, role, ip, userAgent string) error {
	email = strings.ToLower(strings.TrimSpace(email))

	var userID string
	var query string
	var args []interface{}

	// Service accounts and non-admin @thamrin.ac.id addresses authenticate by
	// email alone. Admin keeps NIK+email for every other address; gmail
	// students keep NIM+email; karyawan/unknown stay email-only.
	switch {
	case isOTPServiceAccount(email):
		query = `SELECT id FROM users WHERE email = $1 AND status = 'active' AND deleted_at IS NULL`
		args = []interface{}{email}
	case role == "admin":
		query = `SELECT id FROM users WHERE nik = $1 AND email = $2 AND status = 'active' AND deleted_at IS NULL`
		args = []interface{}{nim, email}
	case strings.HasSuffix(email, "@thamrin.ac.id"):
		query = `SELECT id FROM users WHERE email = $1 AND status = 'active' AND deleted_at IS NULL`
		args = []interface{}{email}
	case role == "mahasiswa" || role == "super_admin":
		query = `SELECT id FROM users WHERE nim = $1 AND email = $2 AND status = 'active' AND deleted_at IS NULL`
		args = []interface{}{nim, email}
	default:
		// karyawan or unknown: email only
		query = `SELECT id FROM users WHERE email = $1 AND status = 'active' AND deleted_at IS NULL`
		args = []interface{}{email}
	}

	err := s.db.QueryRow(ctx, query, args...).Scan(&userID)
	if err != nil {
		// Domain-allowed flow: every @thamrin.ac.id address may receive an OTP
		// even before it exists in `users`. Auto-provision a viewer with no NIM
		// (NIM stays NULL; nothing is invented) and keep the generic response.
		if !strings.HasSuffix(email, "@thamrin.ac.id") {
			s.logLoginEvent(ctx, nil, nim, email, "otp_requested", "rejected", ip, userAgent, `{"reason":"identity_not_found","message":"No active account matches this identity"}`)
			return nil
		}
		if _, perr := s.db.Exec(ctx, `
			INSERT INTO users (email, password_hash, full_name, role, status)
			SELECT $1::varchar, 'otp-only', $2::varchar, 'viewer', 'active'
			WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = $1::varchar)
		`, email, thamrinDisplayName(email)); perr != nil {
			s.logLoginEvent(ctx, nil, nim, email, "otp_requested", "rejected", ip, userAgent, `{"reason":"provision_failed","message":"Domain account could not be provisioned"}`)
			return nil
		}
		if serr := s.db.QueryRow(ctx, `SELECT id FROM users WHERE email = $1 AND status = 'active' AND deleted_at IS NULL`, email).Scan(&userID); serr != nil {
			s.logLoginEvent(ctx, nil, nim, email, "otp_requested", "rejected", ip, userAgent, `{"reason":"identity_not_found","message":"No active account matches this identity"}`)
			return nil
		}
		s.logLoginEvent(ctx, &userID, nim, email, "otp_provisioned", "success", ip, userAgent, `{"reason":"domain_auto_provision","message":"Account auto-created for @thamrin.ac.id address"}`)
	}

	var expires time.Time
	_ = s.db.QueryRow(ctx, `SELECT otp_expires_at FROM users WHERE id = $1`, userID).Scan(&expires)
	if expires.After(time.Now().Add(-4 * time.Minute)) {
		s.logLoginEvent(ctx, &userID, nim, email, "otp_cooldown", "throttled", ip, userAgent, `{"reason":"cooldown","message":"An OTP was sent recently; please wait before requesting another"}`)
		return nil
	}

	code, err := generateOTP()
	if err != nil {
		return err
	}
	if _, err := s.db.Exec(ctx, `
		UPDATE users SET otp_hash = $1, otp_expires_at = $2, otp_attempts = 0 WHERE id = $3
	`, otpHash(code), time.Now().Add(otpTTL), userID); err != nil {
		return err
	}
	if err := s.sendOTPEmail(email, code); err != nil {
		s.logLoginEvent(ctx, &userID, nim, email, "otp_sent", "failed", ip, userAgent, `{"reason":"smtp_error","message":"OTP generated but email delivery failed"}`)
		return err
	}
	s.logLoginEvent(ctx, &userID, nim, email, "otp_sent", "success", ip, userAgent, `{"reason":"otp_sent","message":"6-digit OTP emailed to the registered address"}`)
	return nil
}

// VerifyOTP checks the code, issues a token pair and records the login.
// Role-based: mahasiswa uses NIM+email, karyawan uses email only, admin uses NIK+email.
func (s *AuthService) VerifyOTP(ctx context.Context, nim, email, role, code, ip, userAgent string) (*model.User, *model.TokenPair, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	nim = strings.TrimSpace(nim)
	code = strings.TrimSpace(code)

	var user model.User
	var hash string
	var expires time.Time
	var attempts int

	var query string
	var args []interface{}

	// Same ordering as RequestOTP: service accounts and non-admin @thamrin.ac.id
	// addresses verify by email alone; admin keeps NIK+email; gmail students
	// verify by NIM+email.
	switch {
	case isOTPServiceAccount(email):
		query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url,
			created_at, updated_at, otp_hash, otp_expires_at, otp_attempts
			FROM users WHERE email = $1 AND deleted_at IS NULL`
		args = []interface{}{email}
	case role == "admin":
		query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url,
		created_at, updated_at, otp_hash, otp_expires_at, otp_attempts
		FROM users WHERE nik = $1 AND email = $2 AND deleted_at IS NULL`
		args = []interface{}{nim, email}
	case strings.HasSuffix(email, "@thamrin.ac.id"):
		query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url,
			created_at, updated_at, otp_hash, otp_expires_at, otp_attempts
			FROM users WHERE email = $1 AND deleted_at IS NULL`
		args = []interface{}{email}
	case role == "mahasiswa" || role == "super_admin":
		query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url,
			created_at, updated_at, otp_hash, otp_expires_at, otp_attempts
			FROM users WHERE nim = $1 AND email = $2 AND deleted_at IS NULL`
		args = []interface{}{nim, email}
	default:
		// karyawan or unknown: email only
		query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url,
		created_at, updated_at, otp_hash, otp_expires_at, otp_attempts
		FROM users WHERE email = $1 AND deleted_at IS NULL`
		args = []interface{}{email}
	}

	err := s.db.QueryRow(ctx, query, args...).Scan(
		&user.ID, &user.Email, new(string), &user.FullName, &user.Role, &user.Status,
		&user.UniversityID, &user.AvatarURL,
		&user.CreatedAt, &user.UpdatedAt, &hash, &expires, &attempts,
	)
	if err != nil {
		s.logLoginEvent(ctx, nil, nim, email, "login", "failed", ip, userAgent, `{"reason":"identity_not_found","message":"No active account matches this identity"}`)
		return nil, nil, fmt.Errorf("invalid credentials")
	}

	fail := func(reason, message string) (*model.User, *model.TokenPair, error) {
		_, _ = s.db.Exec(ctx, `UPDATE users SET otp_attempts = otp_attempts + 1 WHERE id = $1`, user.ID)
		details, _ := json.Marshal(map[string]string{"reason": reason, "message": message})
		s.logLoginEvent(ctx, &user.ID, nim, email, "login", "failed", ip, userAgent, string(details))
		return nil, nil, fmt.Errorf("invalid or expired code")
	}

	if attempts >= maxOTPAttempts || hash == "" || time.Now().After(expires) {
		return fail("otp_expired_or_attempts", "OTP has expired or exceeded the maximum attempts")
	}
	if otpHash(code) != hash {
		return fail("wrong_code", "Incorrect OTP code")
	}

	if _, err := s.db.Exec(ctx, `
		UPDATE users SET last_login_at = NOW(), otp_hash = NULL, otp_expires_at = NULL, otp_attempts = 0 WHERE id = $1
	`, user.ID); err != nil {
		return nil, nil, err
	}
	tokens, err := s.generateTokenPair(ctx, user.ID, user.Role)
	if err != nil {
		return nil, nil, err
	}
	s.logLoginEvent(ctx, &user.ID, nim, email, "login", "success", ip, userAgent, `{"method":"otp","reason":"otp_verified","message":"OTP verified; session issued"}`)
	return &user, tokens, nil
}
