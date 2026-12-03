// Package database embute o schema SQL no executável para que o instalador
// não dependa de arquivos externos.
package database

import _ "embed"

//go:embed schema.sql
var Schema string
