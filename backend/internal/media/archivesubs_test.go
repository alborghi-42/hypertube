package media

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestSubtitleFileLanguage(t *testing.T) {
	cases := []struct {
		name, itemLang, lang string
		asr, ok              bool
	}{
		{"CarnivalOfSouls.asr.srt", "", "en", true, true},
		{"Harakiri1919.srt", "", "en", false, true},
		{"Harakiri1919.srt", "de", "de", false, true},
		{"film.fr.srt", "en", "fr", false, true},
		{"film_ita.srt", "en", "it", false, true},
		{"sub/Film (English).SRT", "", "en", false, true},
		{"his_girl_friday.asr.srt", "en", "en", true, true},
		{"film.vtt", "", "", false, false},
		{"film.mp4", "", "", false, false},
	}
	for _, c := range cases {
		f, ok := subtitleFileLanguage(c.name, c.itemLang)
		if ok != c.ok || (ok && (f.Lang != c.lang || f.ASR != c.asr)) {
			t.Errorf("subtitleFileLanguage(%q, %q) = %+v, %v; want lang %q asr %v ok %v", c.name, c.itemLang, f, ok, c.lang, c.asr, c.ok)
		}
	}
}

func TestArchiveItemLanguage(t *testing.T) {
	for raw, want := range map[string]string{
		`"eng"`:                 "en",
		`"English"`:             "en",
		`["French", "English"]`: "fr",
		`"Italian;English"`:     "it",
		`"German"`:              "de",
		`""`:                    "",
		`null`:                  "",
		`{"weird": true}`:       "",
	} {
		if got := archiveItemLanguage(json.RawMessage(raw)); got != want {
			t.Errorf("archiveItemLanguage(%s) = %q, want %q", raw, got, want)
		}
	}
}

const testSRT = "1\n00:00:01,000 --> 00:00:02,000\nHello\n"

// fakeArchive serves /metadata/<id> and /download/<id>/<file>.
func fakeArchive(t *testing.T, meta string, files map[string]string) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/metadata/item1":
			io.WriteString(w, meta)
		case strings.HasPrefix(r.URL.Path, "/download/item1/"):
			body, ok := files[strings.TrimPrefix(r.URL.Path, "/download/item1/")]
			if !ok {
				http.NotFound(w, r)
				return
			}
			io.WriteString(w, body)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	old := archiveBaseURL
	archiveBaseURL = srv.URL
	t.Cleanup(func() { archiveBaseURL = old })
}

func TestArchiveSubtitlesPreferHumanOverASR(t *testing.T) {
	fakeArchive(t, `{"metadata":{"language":"eng"},"files":[
		{"name":"Film.asr.srt"},{"name":"Film.srt"},{"name":"Film.fr.srt"},{"name":"Film.mp4"}]}`, nil)
	lang, files, err := archiveSubtitles(t.Context(), "item1")
	if err != nil {
		t.Fatal(err)
	}
	if lang != "en" || files["en"].Name != "Film.srt" || files["fr"].Name != "Film.fr.srt" || len(files) != 2 {
		t.Fatalf("got lang %q files %+v", lang, files)
	}
}

func waitSettled(t *testing.T, s *Subtitles, id string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for s.Pending(id) {
		if time.Now().After(deadline) {
			t.Fatal("subtitle fetch did not finish")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// Without any credentials an archive.org film gets its own English track,
// and the user's language when the item publishes one.
func TestEnsureFromArchiveWithoutCredentials(t *testing.T) {
	fakeArchive(t, `{"metadata":{"language":"English"},"files":[
		{"name":"Film.asr.srt"},{"name":"Film.it.srt"},{"name":"Film.mp4"}]}`,
		map[string]string{"Film.asr.srt": testSRT, "Film.it.srt": strings.Replace(testSRT, "Hello", "Ciao", 1)})
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	s := NewSubtitles(t.TempDir(), OpenSubtitlesConfig{}, "", log)
	m := Media{ID: InternalID("item1", archiveProvider), ExternalID: "item1", Provider: archiveProvider, Title: "Film"}

	s.Ensure(m, "it")
	waitSettled(t, s, m.ID)
	if got := s.Languages(m.ID); strings.Join(got, ",") != "en,it" {
		t.Fatalf("languages = %v, want [en it]", got)
	}
	p, _ := s.FilePath(m.ID, "it")
	b, err := os.ReadFile(p)
	if err != nil || !strings.HasPrefix(string(b), "WEBVTT") || !strings.Contains(string(b), "Ciao") {
		t.Fatalf("it track = %q, %v", b, err)
	}
}

// The user's language is not fetched when the film is originally in it.
func TestEnsureSkipsUserLanguageOfOriginal(t *testing.T) {
	fakeArchive(t, `{"metadata":{"language":"fre"},"files":[{"name":"Film.fr.srt"},{"name":"Film.en.srt"}]}`,
		map[string]string{"Film.fr.srt": testSRT, "Film.en.srt": testSRT})
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	s := NewSubtitles(t.TempDir(), OpenSubtitlesConfig{}, "", log)
	m := Media{ID: InternalID("item1", archiveProvider), ExternalID: "item1", Provider: archiveProvider, Title: "Film"}

	s.Ensure(m, "fr")
	waitSettled(t, s, m.ID)
	if got := s.Languages(m.ID); strings.Join(got, ",") != "en" {
		t.Fatalf("languages = %v, want [en]", got)
	}
	// Settled: a later poll does not start another fetch.
	s.Ensure(m, "fr")
	if s.Pending(m.ID) {
		t.Fatal("settled media fetched again")
	}
}
