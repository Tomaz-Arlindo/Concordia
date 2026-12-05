package config

import (
	"context"
	"database/sql"
	"os"
)

// ConnectDatabase conecta usando as variáveis de ambiente (DB_HOST, DB_PORT,
// DB_USER, DB_PASSWORD, DB_NAME). Usado pelos testes de integração; o
// aplicativo usa Settings (config.json na pasta do usuário).
func ConnectDatabase() (*sql.DB, error) {
	ctx, cancel := context.WithTimeout(context.Background(), connectTimeout)
	defer cancel()
	return Open(ctx, SettingsFromEnv().Normalize())
}

func getEnv(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
