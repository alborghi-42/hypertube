package media

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"sort"
	"strings"
)

// archiveBaseURL is the archive.org origin (a var so tests can point it at
// a local server).
var archiveBaseURL = "https://archive.org"

// archiveProvider is the provider id of archive.org media.
const archiveProvider = "archive.org"

// languageCodes maps the language spellings found in archive.org metadata,
// subtitle file names and OMDb ("English", "eng", "en"...) to ISO 639-1.
// Languages without an entry are kept as their lower-cased name: they are
// never a SubtitleLanguages key, which is all that matters for "the film is
// not in the user's language".
var languageCodes = map[string]string{
	"en": "en", "eng": "en", "english": "en",
	"fr": "fr", "fre": "fr", "fra": "fr", "french": "fr", "français": "fr", "francais": "fr",
	"it": "it", "ita": "it", "italian": "it", "italiano": "it",
	"de": "de", "ger": "de", "deu": "de", "german": "de",
	"es": "es", "spa": "es", "spanish": "es",
	"ja": "ja", "jpn": "ja", "japanese": "ja",
	"ru": "ru", "rus": "ru", "russian": "ru",
}

// normalizeLanguage returns the ISO 639-1 code of a language name or code,
// the lower-cased input when unknown, "" for an empty input.
func normalizeLanguage(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if code, ok := languageCodes[s]; ok {
		return code
	}
	return s
}

// archiveSubtitleFile is a subtitle published in an archive.org item.
type archiveSubtitleFile struct {
	Name string
	Lang string // ISO 639-1
	ASR  bool   // archive.org's automatic speech recognition (".asr.srt")
}

// subtitleFileLanguage reads the language of an item's .srt file from its
// name: a trailing language token ("film.en.srt", "film_ita.srt"), else
// itemLang (the item's metadata language), else English. archive.org
// writes "<name>.asr.srt" transcripts in the spoken language of the item.
func subtitleFileLanguage(name, itemLang string) (archiveSubtitleFile, bool) {
	base := path.Base(name)
	ext := strings.ToLower(path.Ext(base))
	if ext != ".srt" {
		return archiveSubtitleFile{}, false
	}
	stem := strings.TrimSuffix(base, path.Ext(base))
	f := archiveSubtitleFile{Name: name}
	if strings.HasSuffix(strings.ToLower(stem), ".asr") {
		f.ASR = true
		stem = stem[:len(stem)-len(".asr")]
	}
	tokens := strings.FieldsFunc(stem, func(r rune) bool {
		return r == '.' || r == '_' || r == '-' || r == ' ' || r == '(' || r == ')' || r == '[' || r == ']'
	})
	if len(tokens) > 1 {
		if code, ok := languageCodes[strings.ToLower(tokens[len(tokens)-1])]; ok {
			f.Lang = code
			return f, true
		}
	}
	f.Lang = itemLang
	if f.Lang == "" {
		f.Lang = "en"
	}
	return f, true
}

// archiveItemLanguage reads metadata.language, which archive.org stores as
// a string or a list ("eng", "English", ["English", "French"]); the first
// one is the original language.
func archiveItemLanguage(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var one string
	if json.Unmarshal(raw, &one) == nil {
		return normalizeLanguage(strings.Split(one, ";")[0])
	}
	var many []string
	if json.Unmarshal(raw, &many) == nil && len(many) > 0 {
		return normalizeLanguage(many[0])
	}
	return ""
}

// archiveSubtitles lists the subtitle files of an archive.org item, best
// first per language (human-made before archive.org's speech recognition),
// and returns the item's original language ("" when not set).
func archiveSubtitles(ctx context.Context, id string) (string, map[string]archiveSubtitleFile, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, archiveBaseURL+"/metadata/"+url.PathEscape(id), nil)
	if err != nil {
		return "", nil, err
	}
	resp, err := archiveClient.Do(req)
	if err != nil {
		return "", nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", nil, fmt.Errorf("archive.org metadata returned status %d", resp.StatusCode)
	}
	var meta struct {
		Files []struct {
			Name string `json:"name"`
		} `json:"files"`
		Metadata struct {
			Language json.RawMessage `json:"language"`
		} `json:"metadata"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&meta); err != nil {
		return "", nil, fmt.Errorf("decode archive.org metadata: %w", err)
	}
	itemLang := archiveItemLanguage(meta.Metadata.Language)
	var files []archiveSubtitleFile
	for _, f := range meta.Files {
		if sf, ok := subtitleFileLanguage(f.Name, itemLang); ok {
			files = append(files, sf)
		}
	}
	sort.SliceStable(files, func(i, j int) bool {
		if files[i].ASR != files[j].ASR {
			return !files[i].ASR
		}
		return files[i].Name < files[j].Name
	})
	best := map[string]archiveSubtitleFile{}
	for _, f := range files {
		if _, ok := best[f.Lang]; !ok {
			best[f.Lang] = f
		}
	}
	return itemLang, best, nil
}

// archiveDownloadSubtitle fetches one file of an archive.org item.
func archiveDownloadSubtitle(ctx context.Context, id, name string) ([]byte, error) {
	segs := strings.Split(name, "/")
	for i, s := range segs {
		segs[i] = url.PathEscape(s)
	}
	u := archiveBaseURL + "/download/" + url.PathEscape(id) + "/" + strings.Join(segs, "/")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := archiveClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("archive.org subtitle download: status %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxSubtitleBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxSubtitleBytes {
		return nil, errors.New("subtitle file too large")
	}
	return data, nil
}
