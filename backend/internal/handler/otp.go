package handler

import (
	"encoding/json"
	"net"
	"net/http"
	"strings"

	"github.com/lovelymondayz/digital-yearbook/backend/internal/model"
	"github.com/lovelymondayz/digital-yearbook/backend/pkg/response"
)

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (h *AuthHandler) RequestOTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Role  string `json:"role"`
		NIM   string `json:"nim"`
		Email string `json:"email"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		response.Error(w, model.NewValidationError("invalid request body"))
		return
	}
	if strings.TrimSpace(req.Email) == "" {
		response.Error(w, model.NewValidationError("email is required"))
		return
	}
	if err := h.authService.RequestOTP(r.Context(), req.NIM, req.Email, req.Role, clientIP(r), r.UserAgent()); err != nil {
		response.Error(w, model.NewInternalError())
		return
	}
	response.JSON(w, http.StatusOK, map[string]interface{}{
		"message":    "If the account exists, a code has been sent.",
		"expires_in": 300,
	})
}

func (h *AuthHandler) VerifyOTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Role  string `json:"role"`
		NIM   string `json:"nim"`
		Email string `json:"email"`
		Code  string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		response.Error(w, model.NewValidationError("invalid request body"))
		return
	}
	if strings.TrimSpace(req.Code) == "" {
		response.Error(w, model.NewValidationError("code is required"))
		return
	}
	user, tokens, err := h.authService.VerifyOTP(r.Context(), req.NIM, req.Email, req.Role, req.Code, clientIP(r), r.UserAgent())
	if err != nil {
		response.Error(w, model.NewUnauthorizedError(err.Error()))
		return
	}
	response.JSON(w, http.StatusOK, map[string]interface{}{
		"user":   user,
		"tokens": tokens,
	})
}
