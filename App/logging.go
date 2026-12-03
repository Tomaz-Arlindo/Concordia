package main

import (
	"log"
	"os"
	"path/filepath"

	"desktop/internal/config"
)

const maxLogFileSize = 5 << 20 // 5 MB

func setupLogging() func() {
	dir, err := config.ConfigDir()
	if err != nil {
		return func() {}
	}

	path := filepath.Join(dir, "concordia.log")
	if info, statErr := os.Stat(path); statErr == nil && info.Size() > maxLogFileSize {
		_ = os.Rename(path, path+".old")
	}

	file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return func() {}
	}
	log.SetOutput(file)
	log.SetFlags(log.LstdFlags)
	return func() { _ = file.Close() }
}
