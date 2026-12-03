package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lovelymondayz/digital-yearbook/backend/internal/config"
	"github.com/lovelymondayz/digital-yearbook/backend/internal/model"
	"golang.org/x/crypto/bcrypt"
)

type AuthService struct {
	cfg   *config.Config
	db    *pgxpool.Pool
}

func NewAuthService(cfg *config.Config, db *pgxpool.Pool) *AuthService {
	return &AuthService{cfg: cfg, db: db}
}

func (s *AuthService) Register(ctx context.Context, req model.RegisterRequest) (*model.User, *model.TokenPair, error) {
	// Hash password
	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		return nil, nil, fmt.Errorf("hash password: %w", err)
	}

	// Create user
	var user model.User
	err = s.db.QueryRow(ctx, `
		INSERT INTO users (email, password_hash, full_name, role, status)
		VALUES ($1, $2, $3, 'admin', 'active')
		RETURNING id, email, full_name, role, status, created_at, updated_at
	`, req.Email, string(hash), req.FullName).Scan(
		&user.ID, &user.Email, &user.FullName, &user.Role, &user.Status, &user.CreatedAt, &user.UpdatedAt,
	)
	if err != nil {
		return nil, nil, fmt.Errorf("create user: %w", err)
	}

	// Generate tokens
	tokens, err := s.generateTokenPair(ctx, user.ID, user.Role)
	if err != nil {
		return nil, nil, err
	}

	return &user, tokens, nil
}

// Update login to OTP-based: verify identity, send OTP, then verify OTP to get tokens
func (s *AuthService) Login(ctx context.Context, req model.LoginRequest) (*model.User, *model.TokenPair, error) {
	// Determine identity fields based on role
	nim := strings.TrimSpace(req.NIM)
	nik := strings.TrimSpace(req.NIK)
	email := strings.ToLower(strings.TrimSpace(req.Email))

	if email == "" {
		return nil, nil, fmt.Errorf("email is required")
	}

	// Get user by email
	var user model.User
	var passwordHash string
	var query string
	var args []interface{}

	if req.Role != "" {
		// Admin: NIK + email
		if req.Role == "admin" {
			query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url, created_at, updated_at
					FROM users WHERE email = $1 AND nik = $2 AND deleted_at IS NULL`
			args = []interface{}{email, nik}
		} else if req.Role == "karyawan" {
			// Karyawan: email only
			query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url, created_at, updated_at
					FROM users WHERE email = $1 AND deleted_at IS NULL`
			args = []interface{}{email}
		} else if req.Role == "mahasiswa" {
			// Mahasiswa: NIM + email
			query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url, created_at, updated_at
					FROM users WHERE email = $1 AND nim = $2 AND deleted_at IS NULL`
			args = []interface{}{email, nim}
		} else {
			return nil, nil, fmt.Errorf("invalid role")
		}
	} else {
		// Auto-detect role based on available identity fields
		query = `
			SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url, created_at, updated_at
			FROM users WHERE email = $1 AND deleted_at IS NULL
		`
		args = []interface{}{email}

		// If NIM is provided, try mahasiswa
		if nim != "" {
			query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url, created_at, updated_at
					FROM users WHERE email = $1 AND nim = $2 AND deleted_at IS NULL`
			args = []interface{}{email, nim}
		}
		// If NIK is provided, try admin
		if nik != "" {
			query = `SELECT id, email, password_hash, full_name, role, status, university_id, avatar_url, created_at, updated_at
					FROM users WHERE email = $1 AND nik = $2 AND deleted_at IS NULL`
			args = []interface{}{email, nik}
		}
	}

	err := s.db.QueryRow(ctx, query, args...).Scan(
		&user.ID, &user.Email, &passwordHash, &user.FullName, &user.Role, &user.Status,
		&user.UniversityID, &user.AvatarURL, &user.CreatedAt, &user.UpdatedAt,
	)
	if err != nil {
		s.logLoginEvent(ctx, nil, nim, email, "otp_requested", "rejected", "", "", `{"reason":"identity_not_found"}`)
		return nil, nil, fmt.Errorf("invalid credentials")
	}

	if user.Status != "active" {
		return nil, nil, fmt.Errorf("account is inactive")
	}

	// Verify password for password-based login
	if req.Password != "" {
		if err := bcrypt.CompareHashAndPassword([]byte(passwordHash), []byte(req.Password)); err != nil {
			s.logLoginEvent(ctx, nil, nim, email, "login", "failed", "", "", `{"reason":"wrong_password"}`)
			return nil, nil, fmt.Errorf("invalid credentials")
		}
	}

	// Check if OTP was recently sent
	var otpExpires time.Time
	err = s.db.QueryRow(ctx, `SELECT otp_expires_at FROM users WHERE id = $1`, user.ID).Scan(&otpExpires)
	if err == nil && otpExpires.After(time.Now().Add(-4*time.Minute)) {
		return nil, nil, fmt.Errorf("otp_already_sent")
	}

	// Generate OTP
	code, err := generateOTP()
	if err != nil {
		return nil, nil, err
	}

	// Store OTP hash
	otpHash := otpHash(code)
	if _, err := s.db.Exec(ctx, `
		UPDATE users SET otp_hash = $1, otp_expires_at = $2, otp_attempts = 0 WHERE id = $3
	`, otpHash, time.Now().Add(otpTTL), user.ID); err != nil {
		return nil, nil, err
	}

	// Send OTP email
	if err := s.sendOTPEmail(email, code); err != nil {
		s.logLoginEvent(ctx, &user.ID, nim, email, "otp_sent", "failed", "", "", `{"reason":"smtp_error"}`)
		return nil, nil, err
	}

	s.logLoginEvent(ctx, &user.ID, nim, email, "otp_sent", "success", "", "", `{}`)

	// Return user info and OTP details
	return &user, nil, nil
}

func (s *AuthService) RefreshToken(ctx context.Context, refreshToken string) (*model.TokenPair, error) {
	// Hash the refresh token to look it up
	tokenHash := hashToken(refreshToken)

	var userID, role, sessionID string
	var expiresAt time.Time
	var isRevoked bool

	err := s.db.QueryRow(ctx, `
		SELECT user_id, role, session_id, refresh_expires_at, is_revoked
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.refresh_token_hash = $1 AND u.deleted_at IS NULL
	`, tokenHash).Scan(&userID, &role, &sessionID, &expiresAt, &isRevoked)
	if err != nil {
		return nil, fmt.Errorf("invalid refresh token")
	}

	if isRevoked || time.Now().After(expiresAt) {
		return nil, fmt.Errorf("refresh token expired or revoked")
	}

	// Revoke old session
	s.db.Exec(ctx, `UPDATE sessions SET is_revoked = TRUE WHERE session_id = $1`, sessionID)

	// Generate new token pair
	return s.generateTokenPair(ctx, userID, role)
}

func (s *AuthService) Logout(ctx context.Context, refreshToken string) error {
	tokenHash := hashToken(refreshToken)
	_, err := s.db.Exec(ctx, `UPDATE sessions SET is_revoked = TRUE WHERE refresh_token_hash = $1`, tokenHash)
	return err
}

func (s *AuthService) generateTokenPair(ctx context.Context, userID, role string) (*model.TokenPair, error) {
	// Generate access token
	accessClaims := jwt.MapClaims{
		"user_id": userID,
		"role":    role,
		"iss":     s.cfg.JWTIssuer,
		"exp":     time.Now().Add(s.cfg.AccessExpiry).Unix(),
		"iat":     time.Now().Unix(),
	}
	accessToken := jwt.NewWithClaims(jwt.SigningMethodHS256, accessClaims)
	accessStr, err := accessToken.SignedString([]byte(s.cfg.JWTSecret))
	if err != nil {
		return nil, fmt.Errorf("sign access token: %w", err)
	}

	// Generate refresh token
	refreshBytes := make([]byte, 32)
	rand.Read(refreshBytes)
	refreshStr := hex.EncodeToString(refreshBytes)
	refreshHash := hashToken(refreshStr)

	// Store session
	_, err = s.db.Exec(ctx, `
		INSERT INTO sessions (user_id, token_hash, refresh_token_hash, expires_at, refresh_expires_at)
		VALUES ($1, $2, $3, $4, $5)
	`, userID, hashToken(accessStr), refreshHash,
		time.Now().Add(s.cfg.AccessExpiry), time.Now().Add(s.cfg.RefreshExpiry))
	if err != nil {
		return nil, fmt.Errorf("store session: %w", err)
	}

	return &model.TokenPair{
		AccessToken:  accessStr,
		RefreshToken: refreshStr,
		ExpiresIn:    int(s.cfg.AccessExpiry.Seconds()),
		TokenType:    "Bearer",
	}, nil
}

func hashToken(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}
