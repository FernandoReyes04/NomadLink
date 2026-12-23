package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
	"nomadlink/internal/config"
)

func HashPassword(password string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	return string(b), err
}

func CheckPassword(hash, password string) bool {
	if hash == "" || password == "" {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

func CreateToken(secret, username string, ttl time.Duration) string {
	exp := time.Now().Add(ttl).Unix()
	payload := fmt.Sprintf("%s|%d", username, exp)
	encoded := base64.RawURLEncoding.EncodeToString([]byte(payload))
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(encoded))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return encoded + "." + sig
}

func ValidateToken(secret, token string) (string, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return "", errors.New("formato de token inválido")
	}
	encoded, sig := parts[0], parts[1]
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(encoded))
	expected := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(sig), []byte(expected)) {
		return "", errors.New("firma inválida")
	}
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return "", err
	}
	fields := strings.Split(string(raw), "|")
	if len(fields) != 2 {
		return "", errors.New("payload inválido")
	}
	exp, err := strconv.ParseInt(fields[1], 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return "", errors.New("sesión expirada")
	}
	return fields[0], nil
}

// VerifyRequest valida Bearer token, query ?token=, o Basic Auth (para WebDAV y agente de Torre).
func VerifyRequest(cfg config.Config, r *http.Request) bool {
	if !cfg.Configured || cfg.PasswordHash == "" {
		return true
	}

	// 1. Authorization header
	authHeader := r.Header.Get("Authorization")
	if strings.HasPrefix(authHeader, "Bearer ") {
		tok := strings.TrimPrefix(authHeader, "Bearer ")
		if _, err := ValidateToken(cfg.AuthSecret, tok); err == nil {
			return true
		}
	}

	if user, pass, ok := r.BasicAuth(); ok {
		if strings.EqualFold(user, cfg.Username) && CheckPassword(cfg.PasswordHash, pass) {
			return true
		}
	}

	// 2. Query param (para WebSocket, descarga directa y visor PDF)
	if tok := r.URL.Query().Get("token"); tok != "" {
		if _, err := ValidateToken(cfg.AuthSecret, tok); err == nil {
			return true
		}
	}

	return false
}
