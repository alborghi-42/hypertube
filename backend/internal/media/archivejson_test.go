package media

import (
	"encoding/json"
	"testing"
)

func TestArchiveResponseMixedFieldTypes(t *testing.T) {
	body := `{"response":{"numFound":3,"docs":[
		{"identifier":"a","title":"Plain","description":"One","creator":"X","date":"1962-01-01T00:00:00Z"},
		{"identifier":"b","title":["First title","Second"],"description":["Para one","Para two"],"creator":["X","Y"]},
		{"identifier":"c","title":null,"date":1950}
	]}}`
	var r archiveResponse
	if err := json.Unmarshal([]byte(body), &r); err != nil {
		t.Fatal(err)
	}
	b, c := r.Response.Items[1], r.Response.Items[2]
	if b.Title != "First title" || b.Description != "Para one\n\nPara two" || b.Creator != "X, Y" {
		t.Fatalf("array fields: %+v", b)
	}
	if c.Title != "" || c.Date != "1950" {
		t.Fatalf("null/number fields: %+v", c)
	}
}
