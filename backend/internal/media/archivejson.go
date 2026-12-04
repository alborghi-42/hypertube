package media

import (
	"encoding/json"
	"strings"
)

// archive.org returns most metadata fields as a string or, for some items,
// as a list of strings (two titles, several creators, a description in
// paragraphs). These types accept both, so one such item does not make a
// whole search page fail to decode.

// archiveFirst keeps the first non-empty value (title, dates, identifier).
type archiveFirst string

// archiveList joins the values with ", " (creators).
type archiveList string

// archiveParagraphs joins the values with blank lines (descriptions).
type archiveParagraphs string

func archiveStrings(b []byte) ([]string, error) {
	if string(b) == "null" {
		return nil, nil
	}
	var one string
	if err := json.Unmarshal(b, &one); err == nil {
		return []string{one}, nil
	}
	var raw []json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		var n json.Number
		if json.Unmarshal(b, &n) == nil { // e.g. "date": 1962
			return []string{n.String()}, nil
		}
		return nil, err
	}
	var out []string
	for _, r := range raw {
		var s string
		if json.Unmarshal(r, &s) == nil && strings.TrimSpace(s) != "" {
			out = append(out, s)
		}
	}
	return out, nil
}

func (a *archiveFirst) UnmarshalJSON(b []byte) error {
	v, err := archiveStrings(b)
	*a = ""
	for _, s := range v {
		if strings.TrimSpace(s) != "" {
			*a = archiveFirst(s)
			break
		}
	}
	return err
}

func (a *archiveList) UnmarshalJSON(b []byte) error {
	v, err := archiveStrings(b)
	*a = archiveList(strings.Join(v, ", "))
	return err
}

func (a *archiveParagraphs) UnmarshalJSON(b []byte) error {
	v, err := archiveStrings(b)
	*a = archiveParagraphs(strings.Join(v, "\n\n"))
	return err
}
