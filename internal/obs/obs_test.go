package obs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"itu-scraper/internal/fetch"
)

func TestParseTable(t *testing.T) {
	body := `<html><body>
	<table>
	<thead><tr><th>a</th></tr></thead>
	<tbody>
	<tr>
		<td>10001</td><td>BLG 101E</td><td>Algorithms</td><td>Yüz Yüze</td><td>Prof. Dr. A</td>
		<td>B1<br/>B2</td><td>Pazartesi<br/>Çarşamba</td><td>09:30/12:29<br/>13:30/17:29</td><td>D1<br/>D2</td>
		<td>60</td><td>45</td><td>-</td><td>BLG_LS, MAT_LS</td><td>MAT 101</td><td>MIN CC</td>
	</tr>
	</tbody>
	</table></body></html>`

	br := Branch{ID: 1, Code: "BLG", Level: "LS"}
	secs, err := parseTable(body, br)
	if err != nil {
		t.Fatal(err)
	}
	if len(secs) != 1 {
		t.Fatalf("1 şube bekleniyordu, %d geldi", len(secs))
	}
	s := secs[0]
	if s.CRN != "10001" || s.Code != "BLG 101E" || s.Name != "Algorithms" || s.Method != "Yüz Yüze" {
		t.Errorf("temel alanlar yanlış: %+v", s)
	}
	if !reflect.DeepEqual(s.Days, []string{"Pazartesi", "Çarşamba"}) {
		t.Errorf("Days: %v", s.Days)
	}
	if !reflect.DeepEqual(s.Times, []string{"09:30/12:29", "13:30/17:29"}) {
		t.Errorf("Times: %v", s.Times)
	}
	if !reflect.DeepEqual(s.Rooms, []string{"D1", "D2"}) || !reflect.DeepEqual(s.Buildings, []string{"B1", "B2"}) {
		t.Errorf("Rooms/Buildings: %v / %v", s.Rooms, s.Buildings)
	}
	if s.Capacity != 60 || s.Enrolled != 45 {
		t.Errorf("kontenjan: %d/%d", s.Capacity, s.Enrolled)
	}
	if !reflect.DeepEqual(s.Programs, []string{"BLG_LS", "MAT_LS"}) {
		t.Errorf("Programs: %v", s.Programs)
	}
	if s.Prereq != "MAT 101" || s.ClassReq != "MIN CC" || s.Reserved != "-" {
		t.Errorf("önşart alanları: %q %q %q", s.Prereq, s.ClassReq, s.Reserved)
	}
	if s.Branch != "BLG" || s.Level != "LS" {
		t.Errorf("branş/seviye: %q/%q", s.Branch, s.Level)
	}
}

func TestParseTableWrongColumns(t *testing.T) {
	body := `<tbody><tr><td>1</td><td>2</td><td>3</td></tr></tbody>`
	if _, err := parseTable(body, Branch{Code: "X"}); err == nil {
		t.Fatal("eksik kolonlu tablo hata vermeli")
	}
}

func TestParseTableSkipsEmptyCRN(t *testing.T) {
	// CRN boş satırlar atlanır (başlık/toplam satırları gibi).
	cells := func(v string) string { return "<td>" + v + "</td>" }
	row := "<tr>" + cells("") + cells("") + cells("") + cells("") + cells("") +
		cells("") + cells("") + cells("") + cells("") + cells("") +
		cells("") + cells("") + cells("") + cells("") + cells("") + "</tr>"
	body := "<tbody>" + row + "</tbody>"
	secs, err := parseTable(body, Branch{Code: "X"})
	if err != nil {
		t.Fatal(err)
	}
	if len(secs) != 0 {
		t.Fatalf("boş CRN'li satır atlanmalı: %d şube", len(secs))
	}
}

func useOBSBase(t *testing.T, url string) {
	t.Helper()
	prev := base
	base = url
	t.Cleanup(func() { base = prev })
}

func TestPublishedTermPrefersPageTerm(t *testing.T) {
	activeCalled := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/GetAktifDonemByProgramSeviye") {
			activeCalled = true
			_, _ = w.Write([]byte(`{"aktifDonem":"2025-2026 Yaz Dönemi"}`))
			return
		}
		_, _ = w.Write([]byte(`<html><body><h1 id="baslik1">2026-2027 Güz Dönemi Ders Programları</h1></body></html>`))
	}))
	defer srv.Close()
	useOBSBase(t, srv.URL)

	c := New(fetch.New(100, 10))
	got, err := c.PublishedTerm(context.Background())
	if err != nil {
		t.Fatalf("PublishedTerm hata: %v", err)
	}
	if got != "2026-2027 Güz Dönemi" {
		t.Errorf("PublishedTerm = %q, beklenen %q", got, "2026-2027 Güz Dönemi")
	}
	if activeCalled {
		t.Error("PageTerm başarılıyken ActiveTerm çağrılmamalı")
	}
}

func TestPublishedTermFallsBackToActiveTerm(t *testing.T) {
	cases := []struct {
		name     string
		pageBody string
		pageCode int
	}{
		{"baslik yok", `<html><body><h1>Başka</h1></body></html>`, http.StatusOK},
		{"baslik bos", `<html><body><h1 id="baslik1">Ders Programları</h1></body></html>`, http.StatusOK},
		{"sayfa 404", `not found`, http.StatusNotFound},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var gotLevel string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "/GetAktifDonemByProgramSeviye") {
					gotLevel = r.URL.Query().Get("programSeviyeTipiAnahtari")
					_, _ = w.Write([]byte(`{"aktifDonem":"2026-2027 Bahar Dönemi"}`))
					return
				}
				w.WriteHeader(tc.pageCode)
				_, _ = w.Write([]byte(tc.pageBody))
			}))
			defer srv.Close()
			useOBSBase(t, srv.URL)

			c := New(fetch.New(100, 10))
			got, err := c.PublishedTerm(context.Background())
			if err != nil {
				t.Fatalf("PublishedTerm fallback hata: %v", err)
			}
			if got != "2026-2027 Bahar Dönemi" {
				t.Errorf("PublishedTerm = %q, beklenen %q", got, "2026-2027 Bahar Dönemi")
			}
			if gotLevel != "LS" {
				t.Errorf("fallback seviyesi = %q, beklenen LS", gotLevel)
			}
		})
	}
}

func TestPublishedTermErrorsWhenEmpty(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/GetAktifDonemByProgramSeviye") {
			_, _ = w.Write([]byte(`{"aktifDonem":""}`))
			return
		}
		_, _ = w.Write([]byte(`<html><body><h1 id="baslik1">Ders Programları</h1></body></html>`))
	}))
	defer srv.Close()
	useOBSBase(t, srv.URL)

	c := New(fetch.New(100, 10))
	if got, err := c.PublishedTerm(context.Background()); err == nil {
		t.Fatalf("boş dönem hata vermeli, %q döndü", got)
	}
}
