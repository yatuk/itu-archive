package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"itu-scraper/internal/curriculum"
)

func TestMergeCurriculumPlansPreservesFailedPrograms(t *testing.T) {
	previous := []*curriculum.Plan{
		{ProgramCode: "BLG_LS", ProgramName: "eski BLG"},
		{ProgramCode: "MAT_LS", ProgramName: "korunacak MAT"},
	}
	fresh := []*curriculum.Plan{{ProgramCode: "BLG_LS", ProgramName: "yeni BLG"}}

	merged, retained := mergeCurriculumPlans(previous, fresh)
	if len(merged) != 2 || retained != 1 {
		t.Fatalf("bir plan korunmalı: len=%d retained=%d", len(merged), retained)
	}
	byCode := map[string]*curriculum.Plan{}
	for _, plan := range merged {
		byCode[plan.ProgramCode] = plan
	}
	if byCode["BLG_LS"].ProgramName != "yeni BLG" {
		t.Fatal("taze plan eski planın üzerine yazılmadı")
	}
	if byCode["MAT_LS"].ProgramName != "korunacak MAT" {
		t.Fatal("çekilemeyen programın önceki planı kayboldu")
	}
}

func TestFilterProgramsAcceptsList(t *testing.T) {
	ps := []curriculum.Program{{Code: "CEN_LS"}, {Code: "BLGE_LS"}, {Code: "MAT_LS"}}
	got := filterPrograms(ps, " CEN_LS,BLGE_LS ,")
	if len(got) != 2 || got[0].Code != "CEN_LS" || got[1].Code != "BLGE_LS" {
		t.Fatalf("filtre: %+v", got)
	}
}

func TestArchiveAndVersionIndex(t *testing.T) {
	dir := t.TempDir()
	latest := &curriculum.Plan{
		PlanID: 300, ProgramCode: "ORN_LS", PlanLabel: "Örnek 2026-2027/ Güz Dönemi Sonrası", ValidFrom: "2026-2027 Güz",
		Versions: []curriculum.PlanVersion{{PlanID: 200}, {PlanID: 300, Latest: true}},
		Older:    []*curriculum.Plan{{PlanID: 200, ProgramCode: "ORN_LS", PlanLabel: "Örnek 2021-2022 / Güz ile 2026-2027/ Güz Dönemleri Arası"}},
	}
	copies := archiveCopies(latest)
	if len(copies) != 2 || copies[0].Versions != nil || copies[1].PlanID != 200 {
		t.Fatalf("arşiv kopyaları: %+v", copies)
	}
	if len(latest.Versions) != 2 {
		t.Fatal("arşiv kopyası güncel planın sürüm listesini silmemeli")
	}
	for _, c := range copies {
		raw, _ := json.Marshal(c)
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("%s-%d.json", c.ProgramCode, c.PlanID)), raw, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	idx, err := buildVersionIndex(dir, []*curriculum.Plan{latest})
	if err != nil {
		t.Fatal(err)
	}
	vs := idx["ORN_LS"]
	if len(vs) != 2 || vs[0].ID != 300 || !vs[0].Latest || vs[1].Latest {
		t.Fatalf("dizin: %+v", vs)
	}
	// Eski arşiv dosyasında alan yoksa aralık etiketten çözülür.
	if vs[1].ValidFrom != "2021-2022 Güz" || vs[1].ValidUntil != "2026-2027 Güz" || vs[1].File != "data/curriculum/versions/ORN_LS-200.json" {
		t.Errorf("eski sürüm satırı: %+v", vs[1])
	}
}

func TestLoadArchivedVersions(t *testing.T) {
	dir := t.TempDir()
	// Normal arşiv dosyaları
	if err := os.WriteFile(filepath.Join(dir, "ORN_LS-200.json"), []byte(`{"planId":200}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "BLG_HBY_YL-1540.json"), []byte(`{"planId":1540}`), 0o644); err != nil {
		t.Fatal(err)
	}
	// Yok sayılacaklar: index.json, boş dosya, alt dizin, json olmayan dosya
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "EMPTY_LS-10.json"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("hi"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "subdir.json"), 0o755); err != nil {
		t.Fatal(err)
	}

	got := loadArchivedVersions(dir)
	if len(got) != 2 {
		t.Fatalf("2 arşiv sürümü beklenir, %d geldi: %v", len(got), got)
	}
	if !got["ORN_LS-200"] || !got["BLG_HBY_YL-1540"] {
		t.Errorf("beklenen anahtarlar eksik: %v", got)
	}
	if got["index"] || got["EMPTY_LS-10"] || got["subdir"] {
		t.Errorf("hariç tutulması gereken kayıtlar dahil edilmiş: %v", got)
	}
	// Dizin yoksa boş harita döner (hata vermez).
	if empty := loadArchivedVersions(filepath.Join(dir, "yok")); len(empty) != 0 {
		t.Errorf("olmayan dizin boş dönmeli: %v", empty)
	}
}
