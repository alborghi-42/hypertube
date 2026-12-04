package main

import (
	"context"
	"errors"
	"log/slog"
)

// cancelDemoter logs a record at DEBUG (so not at all by default) when its
// "error" attribute is context.Canceled: the browser went away mid-request
// (navigation, a superseded search or scroll page), which is not a server
// error. Real failures keep their level.
type cancelDemoter struct{ slog.Handler }

func (h cancelDemoter) Handle(ctx context.Context, r slog.Record) error {
	if r.Level > slog.LevelDebug && canceled(r) {
		if !h.Handler.Enabled(ctx, slog.LevelDebug) {
			return nil
		}
		r.Level = slog.LevelDebug
	}
	return h.Handler.Handle(ctx, r)
}

func (h cancelDemoter) WithAttrs(as []slog.Attr) slog.Handler {
	return cancelDemoter{h.Handler.WithAttrs(as)}
}

func (h cancelDemoter) WithGroup(name string) slog.Handler {
	return cancelDemoter{h.Handler.WithGroup(name)}
}

func canceled(r slog.Record) bool {
	found := false
	r.Attrs(func(a slog.Attr) bool {
		if err, ok := a.Value.Any().(error); ok && errors.Is(err, context.Canceled) {
			found = true
			return false
		}
		return true
	})
	return found
}
