package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"
)

func TestCancelDemoter(t *testing.T) {
	var buf bytes.Buffer
	log := slog.New(cancelDemoter{slog.NewJSONHandler(&buf, nil)})
	log.Error("watch history lookup failed", "error", fmt.Errorf("query: %w", context.Canceled))
	log.Error("real failure", "error", errors.New("connection refused"))
	log.With("component", "x").Warn("canceled too", "error", context.Canceled)
	out := buf.String()
	if strings.Contains(out, "watch history") || strings.Contains(out, "canceled too") {
		t.Fatalf("canceled records logged: %s", out)
	}
	if !strings.Contains(out, "real failure") {
		t.Fatalf("real error dropped: %s", out)
	}
}
