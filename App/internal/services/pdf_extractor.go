package services

import (
	"bytes"
	"context"
	"errors"
	"strings"

	pdfextract "github.com/giraffesyo/pdf"
)

var ErrNoExtractableText = errors.New("PDF sem texto extraível")

// ExtractPDFText extrai o texto de um PDF já carregado em memória.
func ExtractPDFText(ctx context.Context, data []byte) (string, error) {
	doc, err := pdfextract.Extract(ctx, bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", err
	}

	text := strings.TrimSpace(doc.Text())
	if text == "" {
		return "", ErrNoExtractableText
	}
	return text, nil
}
