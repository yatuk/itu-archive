package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"itu-scraper/internal/model"
	"itu-scraper/internal/store"
)

func TestWriteIndexKeepsExactlyOneLiveTerm(t *testing.T) {
	root := t.TempDir()
	st := store.New(root)
	old := model.TermMeta{
		Term: "2026-2027 Güz Dönemi", Slug: "2026-2027-guz",
		ScrapedAt: "2026-08-20T00:00:00Z", Source: store.Source, Live: true,
		Sections: 4000,
	}
	current := model.TermMeta{
		Term: "2026-2027 Bahar Dönemi", Slug: "2026-2027-bahar",
		ScrapedAt: "2027-01-20T00:00:00Z", Source: store.Source, Live: true,
		Sections: 4200, Partial: true, FailedBranches: []string{"ZZZ"},
		Stats: model.SiteStats{Sections: 4200, Courses: 1800},
	}
	for _, meta := range []model.TermMeta{old, current} {
		if err := st.WriteJSON(meta, "data", "terms", meta.Slug, "meta.json"); err != nil {
			t.Fatal(err)
		}
	}

	if err := writeIndex(root, st, current.Slug); err != nil {
		t.Fatal(err)
	}

	readMeta := func(slug string) model.TermMeta {
		t.Helper()
		var meta model.TermMeta
		b, err := os.ReadFile(filepath.Join(root, "data", "terms", slug, "meta.json"))
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(b, &meta); err != nil {
			t.Fatal(err)
		}
		return meta
	}
	if readMeta(old.Slug).Live {
		t.Fatal("eski dönem live olarak kaldı")
	}
	if !readMeta(current.Slug).Live {
		t.Fatal("istenen aktif dönem live değil")
	}

	var ix model.SiteIndex
	b, err := os.ReadFile(filepath.Join(root, "data", "index.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &ix); err != nil {
		t.Fatal(err)
	}
	if ix.CurrentSlug != current.Slug || ix.CurrentTerm != current.Term {
		t.Fatalf("aktif dönem yanlış: %+v", ix)
	}
	live := 0
	for _, ref := range ix.Terms {
		if ref.Live {
			live++
		}
		if ref.Slug == current.Slug {
			if !ref.Partial || len(ref.FailedBranches) != 1 || ref.FailedBranches[0] != "ZZZ" {
				t.Fatalf("kısmi tarama bilgisi indekse taşınmadı: %+v", ref)
			}
		}
	}
	if live != 1 {
		t.Fatalf("indekste bir live dönem bekleniyordu, %d bulundu", live)
	}
}

func TestWriteIndexPopulatesSortedExams(t *testing.T) {
	root := t.TempDir()
	st := store.New(root)
	meta := model.TermMeta{
		Term: "2026-2027 Güz Dönemi", Slug: "2026-2027-guz",
		ScrapedAt: "2026-10-01T00:00:00Z", Source: store.Source, Live: true, Sections: 100,
	}
	if err := st.WriteJSON(meta, "data", "terms", meta.Slug, "meta.json"); err != nil {
		t.Fatal(err)
	}
	// İki geçerli sınav dosyası (farklı dönemler), bir boş sınav dosyası, bir bozuk JSON.
	valid1 := model.ExamSchedule{Slug: "2025-2026-bahar", Exams: []model.Exam{{CRN: "1001"}}}
	valid2 := model.ExamSchedule{Slug: "2025-2026-yaz", Exams: []model.Exam{{CRN: "2001"}}}
	empty := model.ExamSchedule{Slug: "2024-2025-guz", Exams: nil}
	mismatch := model.ExamSchedule{Slug: "baska-donem", Exams: []model.Exam{{CRN: "3001"}}}
	for _, s := range []model.ExamSchedule{valid1, valid2, empty} {
		if err := st.WriteJSON(s, "data", "exams", s.Slug+".json"); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.WriteJSON(mismatch, "data", "exams", "2024-2025-bahar.json"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "data", "exams", "bozuk.json"), []byte("{bad"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := writeIndex(root, st, meta.Slug); err != nil {
		t.Fatal(err)
	}
	var ix model.SiteIndex
	b, err := os.ReadFile(filepath.Join(root, "data", "index.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &ix); err != nil {
		t.Fatal(err)
	}
	if len(ix.Exams) != 2 || ix.Exams[0] != "2025-2026-yaz" || ix.Exams[1] != "2025-2026-bahar" {
		t.Fatalf("Exams = %v, beklenen [2025-2026-yaz 2025-2026-bahar]", ix.Exams)
	}
}

func TestShouldSkipCalendarYear(t *testing.T) {
	root := t.TempDir()
	st := store.New(root)
	writeComplete := func(id string) {
		if err := st.WriteJSON(map[string]any{"yearId": id}, "data", "calendar", id+".json"); err != nil {
			t.Fatal(err)
		}
		for _, tt := range takvimTürleri {
			if err := st.WriteJSON(map[string]any{"yearId": id}, "data", "calendar", tt.slug, id+".json"); err != nil {
				t.Fatal(err)
			}
		}
	}
	writeComplete("854")
	writeComplete("564")
	writeComplete("2")
	// Eksik tür dosyası olan eski yıl ("297"): birleşik dosya var ama türler yok.
	if err := st.WriteJSON(map[string]any{"yearId": "297"}, "data", "calendar", "297.json"); err != nil {
		t.Fatal(err)
	}

	// En yeni 2 yıl (rank 0 ve 1) her zaman taze çekilir.
	if shouldSkipCalendarYear(st, "854", 0, false) {
		t.Error("en yeni yıl (rank 0) atlanmamalı")
	}
	if shouldSkipCalendarYear(st, "564", 1, false) {
		t.Error("ikinci en yeni yıl (rank 1) atlanmamalı")
	}
	// Daha eski ve tüm dosyaları tam olan yıl (rank 2) atlanır.
	if !shouldSkipCalendarYear(st, "2", 2, false) {
		t.Error("tam arşivli eski yıl (rank 2) atlanmalı")
	}
	// force=true iken eski yıl da yeniden çekilir.
	if shouldSkipCalendarYear(st, "2", 2, true) {
		t.Error("force=true iken eski yıl atlanmamalı")
	}
	// Dosyası eksik olan eski yıl atlanmamalı.
	if shouldSkipCalendarYear(st, "297", 3, false) {
		t.Error("tür dosyaları eksik olan eski yıl atlanmamalı")
	}
}
