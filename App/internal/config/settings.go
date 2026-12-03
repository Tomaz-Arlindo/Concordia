package config

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"desktop/database"

	"github.com/go-sql-driver/mysql"
)

const (
	connectTimeout = 8 * time.Second
	appFolderName  = "Concordia"

	mysqlErrUnknownDatabase = 1049
)

type Settings struct {
	Host     string `json:"host"`
	Port     string `json:"port"`
	User     string `json:"user"`
	Password string `json:"password"`
	Name     string `json:"name"`
}

var databaseNamePattern = regexp.MustCompile(`^[A-Za-z0-9_]{1,64}$`)

func DefaultSettings() Settings {
	return Settings{Host: "localhost", Port: "3306", User: "root", Name: "concordia"}
}

// SettingsFromEnv lê as variáveis de ambiente (modo desenvolvimento / testes).
func SettingsFromEnv() Settings {
	return Settings{
		Host:     getEnv("DB_HOST", "localhost"),
		Port:     getEnv("DB_PORT", "3306"),
		User:     getEnv("DB_USER", "root"),
		Password: os.Getenv("DB_PASSWORD"),
		Name:     getEnv("DB_NAME", "concordia"),
	}
}

func (s Settings) Normalize() Settings {
	d := DefaultSettings()
	s.Host = strings.TrimSpace(s.Host)
	s.Port = strings.TrimSpace(s.Port)
	s.User = strings.TrimSpace(s.User)
	s.Name = strings.TrimSpace(s.Name)
	if s.Host == "" {
		s.Host = d.Host
	}
	if s.Port == "" {
		s.Port = d.Port
	}
	if s.User == "" {
		s.User = d.User
	}
	if s.Name == "" {
		s.Name = d.Name
	}
	return s
}

func (s Settings) Validate() error {
	if port, err := strconv.Atoi(s.Port); err != nil || port < 1 || port > 65535 {
		return errors.New("porta inválida (use um número entre 1 e 65535)")
	}
	if !databaseNamePattern.MatchString(s.Name) {
		return errors.New("nome do banco inválido (use apenas letras, números e _)")
	}
	return nil
}

// ConfigDir é a pasta de dados do aplicativo no perfil do usuário
// (ex.: %AppData%\Concordia no Windows).
func ConfigDir() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, appFolderName)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

func settingsPath() (string, error) {
	dir, err := ConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "config.json"), nil
}

// LoadSettings devolve a configuração salva. Sem arquivo salvo, usa as
// variáveis de ambiente (.env em desenvolvimento) ou os padrões.
func LoadSettings() Settings {
	path, err := settingsPath()
	if err == nil {
		if data, readErr := os.ReadFile(path); readErr == nil {
			var saved Settings
			if json.Unmarshal(data, &saved) == nil {
				return saved.Normalize()
			}
		}
	}
	return SettingsFromEnv().Normalize()
}

func SaveSettings(s Settings) error {
	path, err := settingsPath()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

// Open abre e valida a conexão (ping) com timeout.
func Open(ctx context.Context, s Settings) (*sql.DB, error) {
	return open(ctx, s, s.Name)
}

func open(ctx context.Context, s Settings, dbName string) (*sql.DB, error) {
	cfg := mysql.NewConfig()
	cfg.User = s.User
	cfg.Passwd = s.Password
	cfg.Net = "tcp"
	cfg.Addr = net.JoinHostPort(s.Host, s.Port)
	cfg.DBName = dbName
	cfg.ParseTime = true
	cfg.Loc = time.Local
	cfg.Timeout = connectTimeout
	cfg.Params = map[string]string{"charset": "utf8mb4"}

	db, err := sql.Open("mysql", cfg.FormatDSN())
	if err != nil {
		return nil, fmt.Errorf("abrir conexão: %w", err)
	}
	db.SetConnMaxLifetime(5 * time.Minute)
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)

	pingCtx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()
	if err := db.PingContext(pingCtx); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

func isUnknownDatabase(err error) bool {
	var myErr *mysql.MySQLError
	return errors.As(err, &myErr) && myErr.Number == mysqlErrUnknownDatabase
}

// Connect conecta ao banco configurado, que já deve existir no servidor.
func Connect(ctx context.Context, s Settings) (*sql.DB, error) {
	s = s.Normalize()
	if err := s.Validate(); err != nil {
		return nil, err
	}

	db, err := open(ctx, s, s.Name)
	if err != nil {
		if isUnknownDatabase(err) {
			return nil, fmt.Errorf(
				"o banco %q não existe no servidor; crie-o antes com: CREATE DATABASE %s CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;",
				s.Name, s.Name,
			)
		}
		return nil, err
	}
	return db, nil
}

// ProbeResult descreve o que existe no servidor configurado.
type ProbeResult struct {
	DatabaseExists bool
	SchemaReady    bool
}

// Probe testa servidor e credenciais sem criar nada.
func Probe(ctx context.Context, s Settings) (ProbeResult, error) {
	s = s.Normalize()
	db, err := open(ctx, s, s.Name)
	if err != nil {
		if !isUnknownDatabase(err) {
			return ProbeResult{}, err
		}
		server, srvErr := open(ctx, s, "")
		if srvErr != nil {
			return ProbeResult{}, srvErr
		}
		_ = server.Close()
		return ProbeResult{DatabaseExists: false}, nil
	}
	defer db.Close()

	ready, err := SchemaReady(ctx, db)
	if err != nil {
		return ProbeResult{}, err
	}
	return ProbeResult{DatabaseExists: true, SchemaReady: ready}, nil
}

var requiredTables = []string{
	"users", "article_sources", "authors", "articles", "article_files",
	"article_authors", "terms", "term_occurrences", "article_index_stats", "operation_logs",
}

// SchemaReady informa se todas as tabelas do Concordia existem.
func SchemaReady(ctx context.Context, db *sql.DB) (bool, error) {
	rows, err := db.QueryContext(ctx,
		`SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE()`)
	if err != nil {
		return false, err
	}
	defer rows.Close()

	found := map[string]bool{}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return false, err
		}
		found[strings.ToLower(name)] = true
	}
	if err := rows.Err(); err != nil {
		return false, err
	}
	for _, table := range requiredTables {
		if !found[table] {
			return false, nil
		}
	}
	return true, nil
}

// ApplySchema executa o schema embutido (idempotente: CREATE TABLE IF NOT
// EXISTS). Em bancos de versões anteriores, também move para article_files os
// PDFs que estavam em disco. Devolve quantos PDFs foram migrados.
func ApplySchema(ctx context.Context, db *sql.DB) (int, error) {
	var lines []string
	for _, line := range strings.Split(strings.ReplaceAll(database.Schema, "\r\n", "\n"), "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "--") {
			continue
		}
		lines = append(lines, line)
	}
	for _, statement := range strings.Split(strings.Join(lines, "\n"), ";") {
		statement = strings.TrimSpace(statement)
		if statement == "" {
			continue
		}
		if _, err := db.ExecContext(ctx, statement); err != nil {
			return 0, fmt.Errorf("aplicar schema: %w", err)
		}
	}
	return migrateLegacyFiles(ctx, db), nil
}

// migrateLegacyFiles copia para o banco os PDFs de versões antigas (coluna
// articles.file_path apontando para storage/articles). Falhas por arquivo são
// ignoradas: o artigo continua listado, apenas sem PDF.
func migrateLegacyFiles(ctx context.Context, db *sql.DB) int {
	var hasColumn int
	err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM information_schema.columns
		WHERE table_schema = DATABASE() AND table_name = 'articles' AND column_name = 'file_path'`).Scan(&hasColumn)
	if err != nil || hasColumn == 0 {
		return 0
	}

	rows, err := db.QueryContext(ctx, `SELECT a.id, a.file_path FROM articles a
		WHERE COALESCE(a.file_path, '') <> ''
		AND NOT EXISTS (SELECT 1 FROM article_files f WHERE f.article_id = a.id)`)
	if err != nil {
		return 0
	}
	type legacy struct {
		id   uint64
		path string
	}
	var pending []legacy
	for rows.Next() {
		var item legacy
		if rows.Scan(&item.id, &item.path) == nil {
			pending = append(pending, item)
		}
	}
	rows.Close()

	migrated := 0
	for _, item := range pending {
		data, err := os.ReadFile(filepath.FromSlash(item.path))
		if err != nil {
			continue
		}
		if _, err := db.ExecContext(ctx,
			`INSERT INTO article_files (article_id, content) VALUES (?, ?)`, item.id, data); err == nil {
			migrated++
		}
	}
	return migrated
}
