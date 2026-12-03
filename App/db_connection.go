package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"time"

	"desktop/internal/config"
	"desktop/internal/repositories"
	"desktop/internal/services"

	"github.com/joho/godotenv"
)

const (
	connectAndMigrateTimeout = 5 * time.Minute
	healthPingTimeout        = 4 * time.Second
)

// DatabaseSettings são os dados de conexão exibidos no menu da tela de login.
type DatabaseSettings struct {
	Host     string `json:"host"`
	Port     string `json:"port"`
	User     string `json:"user"`
	Password string `json:"password"`
	Name     string `json:"name"`
}

type DatabaseResponse struct {
	Success    bool   `json:"success"`
	Message    string `json:"message"`
	Migrated   bool   `json:"migrated"`
	NeedsAdmin bool   `json:"needs_admin"`
}

type ConnectionCheck struct {
	Connected bool   `json:"connected"`
	Message   string `json:"message"`
}

func (a *App) context() context.Context {
	if a.ctx != nil {
		return a.ctx
	}
	return context.Background()
}

func settingsFromInput(host, port, user, password, name string) config.Settings {
	return config.Settings{
		Host: host, Port: port, User: user, Password: password, Name: name,
	}.Normalize()
}

// connect abre a conexão, cria as tabelas se faltarem (migração automática) e
// só então troca a conexão ativa. Se algo falhar, a conexão anterior é mantida.
func (a *App) connect(settings config.Settings) (bool, error) {
	a.connMu.Lock()
	defer a.connMu.Unlock()

	ctx, cancel := context.WithTimeout(a.context(), connectAndMigrateTimeout)
	defer cancel()

	db, err := config.Connect(ctx, settings)
	if err != nil {
		return false, err
	}

	migrated := false
	ready, err := config.SchemaReady(ctx, db)
	if err != nil {
		_ = db.Close()
		return false, fmt.Errorf("verificar tabelas: %w", err)
	}
	if !ready {
		if _, err := config.ApplySchema(ctx, db); err != nil {
			_ = db.Close()
			return false, err
		}
		migrated = true
	}

	a.installDatabase(ctx, db)
	return migrated, nil
}

// installDatabase liga repositórios e serviços à nova conexão.
func (a *App) installDatabase(ctx context.Context, db *sql.DB) {
	old := a.db

	userRepo := repositories.NewUserRepository(db)
	articleRepo := repositories.NewArticleRepository(db)
	sourceRepo := repositories.NewSourceRepository(db)
	indexRepo := repositories.NewIndexRepository(db)
	logRepo := repositories.NewLogRepository(db)

	if err := sourceRepo.EnsureDefaults(ctx); err != nil {
		log.Printf("Concordia: aviso ao garantir fontes padrão: %v", err)
	}

	a.db = db
	a.authService = services.NewAuthService(userRepo)
	a.articleService = services.NewArticleService(db, articleRepo, sourceRepo)
	a.indexingService = services.NewIndexingService(indexRepo)
	a.searchService = services.NewSearchService(indexRepo)
	a.logService = services.NewLogService(logRepo)

	if old != nil {
		_ = old.Close()
	}
	log.Println("Concordia: conexão com MySQL estabelecida.")
}

// dropConnection encerra a conexão e a sessão (usado quando o banco cai).
func (a *App) dropConnection() {
	a.connMu.Lock()
	if a.db != nil {
		_ = a.db.Close()
	}
	a.db = nil
	a.authService = nil
	a.articleService = nil
	a.indexingService = nil
	a.searchService = nil
	a.logService = nil
	a.connMu.Unlock()

	a.mu.Lock()
	a.currentUser = nil
	a.selectedPDF = ""
	a.mu.Unlock()
}

func (a *App) pingDatabase() error {
	db := a.db
	if db == nil {
		return errors.New("sem conexão com o banco de dados")
	}
	ctx, cancel := context.WithTimeout(a.context(), healthPingTimeout)
	defer cancel()

	if err := db.PingContext(ctx); err != nil {
		return err
	}

	// O ping continua funcionando depois de um DROP DATABASE (o servidor segue
	// no ar), então confere também se o banco e as tabelas ainda existem.
	ready, err := config.SchemaReady(ctx, db)
	if err != nil {
		return err
	}
	if !ready {
		return errors.New("o banco de dados ou as tabelas do Concordia não existem mais")
	}
	return nil
}

// ReconnectDatabase tenta (re)conectar usando a configuração salva.
func (a *App) ReconnectDatabase() HealthResponse {
	if a.db != nil && a.pingDatabase() == nil {
		return a.Health()
	}

	_ = godotenv.Overload() // desenvolvimento: aceita .env alterado com o app aberto
	if _, err := a.connect(config.LoadSettings()); err != nil {
		log.Printf("Concordia: reconexão falhou: %v", err)
		return HealthResponse{Status: "error", Database: "disconnected", Message: err.Error()}
	}
	return a.Health()
}

// CheckConnection é chamado periodicamente pelo frontend durante o uso. Se o
// banco não responde (duas tentativas), encerra a sessão e informa o erro.
func (a *App) CheckConnection() ConnectionCheck {
	err := a.pingDatabase()
	if err != nil && a.db != nil {
		time.Sleep(time.Second)
		err = a.pingDatabase()
	}
	if err == nil {
		return ConnectionCheck{Connected: true}
	}

	log.Printf("Concordia: conexão com o banco perdida: %v", err)
	a.dropConnection()
	return ConnectionCheck{
		Connected: false,
		Message:   fmt.Sprintf("A conexão com o banco de dados foi perdida: %v", err),
	}
}

// GetDatabaseSettings só responde na tela de login (sem sessão ativa).
func (a *App) GetDatabaseSettings() DatabaseSettings {
	if _, err := a.authenticatedUser(); err == nil {
		return DatabaseSettings{}
	}
	s := config.LoadSettings()
	return DatabaseSettings{Host: s.Host, Port: s.Port, User: s.User, Password: s.Password, Name: s.Name}
}

// TestDatabaseSettings verifica servidor, credenciais e tabelas sem salvar nada.
func (a *App) TestDatabaseSettings(host, port, user, password, name string) DatabaseResponse {
	if _, err := a.authenticatedUser(); err == nil {
		return DatabaseResponse{Message: "A configuração do banco só pode ser alterada na tela de login."}
	}
	settings := settingsFromInput(host, port, user, password, name)
	if err := settings.Validate(); err != nil {
		return DatabaseResponse{Message: err.Error()}
	}

	ctx, cancel := context.WithTimeout(a.context(), 30*time.Second)
	defer cancel()

	probe, err := config.Probe(ctx, settings)
	if err != nil {
		return DatabaseResponse{Message: "Não foi possível conectar: " + err.Error()}
	}
	switch {
	case !probe.DatabaseExists:
	return DatabaseResponse{Message: "Servidor acessível, mas o banco \"" + settings.Name + "\" não existe. Crie-o no MySQL (CREATE DATABASE " + settings.Name + " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;) e teste novamente."}
	case !probe.SchemaReady:
		return DatabaseResponse{Success: true, Message: "Conexão OK. O banco não possui as tabelas do Concordia; elas serão criadas ao salvar."}
	default:
		return DatabaseResponse{Success: true, Message: "Conexão OK. O banco já possui as tabelas do Concordia."}
	}
}

// SaveDatabaseSettings conecta (criando o banco e as tabelas se necessário) e
// só então grava a configuração. Disponível apenas na tela de login.
func (a *App) SaveDatabaseSettings(host, port, user, password, name string) DatabaseResponse {
	if _, err := a.authenticatedUser(); err == nil {
		return DatabaseResponse{Message: "A configuração do banco só pode ser alterada na tela de login."}
	}
	settings := settingsFromInput(host, port, user, password, name)
	if err := settings.Validate(); err != nil {
		return DatabaseResponse{Message: err.Error()}
	}

	migrated, err := a.connect(settings)
	if err != nil {
		log.Printf("Concordia: falha ao aplicar configuração do banco: %v", err)
		return DatabaseResponse{Message: "Não foi possível conectar: " + err.Error()}
	}
	if err := config.SaveSettings(settings); err != nil {
		log.Printf("Concordia: falha ao salvar configuração: %v", err)
		return DatabaseResponse{
			Success:  true,
			Migrated: migrated,
			Message:  "Conectado, mas não foi possível salvar a configuração; ela será pedida novamente na próxima abertura.",
		}
	}

	message := "Conexão salva."
	if migrated {
		message = "Conexão salva e tabelas criadas no banco."
	}
	return DatabaseResponse{
		Success:    true,
		Message:    message,
		Migrated:   migrated,
		NeedsAdmin: a.NeedsAdminSetup(),
	}
}
