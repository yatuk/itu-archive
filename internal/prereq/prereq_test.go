package prereq

import (
	"reflect"
	"testing"

	"itu-scraper/internal/model"
)

// splitCells, OBS'nin kapanış etiketi eksik hücreleriyle başa çıkmalı.
// "Ders Adı" hücresinin </td>'si yoksa bile 4 hücre doğru bölünmeli.
func TestSplitCellsUnclosedTD(t *testing.T) {
	row := `<tr><td>MAT 103</td><td>Matematik I <td>( MAT 101 MIN. DD )</td><td>MIN CC</td></tr>`
	got := splitCells(row)
	if len(got) != 4 {
		t.Fatalf("4 hücre bekleniyordu, %d geldi: %v", len(got), got)
	}
	if got[0] != "MAT 103" || got[1] != "Matematik I" || got[2] != "( MAT 101 MIN. DD )" || got[3] != "MIN CC" {
		t.Errorf("hücreler yanlış: %v", got)
	}
}

func TestSplitCellsNormal(t *testing.T) {
	row := `<tr><td>AKM 204</td><td>Akışkanlar Mekaniği</td><td>ifade</td><td></td></tr>`
	got := splitCells(row)
	if len(got) != 4 {
		t.Fatalf("4 hücre bekleniyordu: %v", got)
	}
}

func TestExtractCodes(t *testing.T) {
	expr := "( MAT 102 MIN. DD Veya MAT 102E MIN. DD ) Veya ( MAT 104 MIN. DD Veya MAT 104E MIN. DD )"
	got := extractCodes(expr)
	want := []string{"MAT 102", "MAT 102E", "MAT 104", "MAT 104E"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("extractCodes = %v, want %v", got, want)
	}
}

func TestExtractCodesDedup(t *testing.T) {
	got := extractCodes("BLG 101E Veya BLG 101E")
	if len(got) != 1 {
		t.Errorf("tekrarlar elenmeli: %v", got)
	}
}

func TestReverseIndex(t *testing.T) {
	g := &model.PrereqGraph{
		Edges: []model.PrereqEdge{
			{From: "MAT 101", To: "BLG 101E"},
			{From: "MAT 101", To: "ELE 101"},
			{From: "BLG 101E", To: "BLG 201"},
		},
	}
	got := ReverseIndex(g)
	want := map[string][]string{
		"MAT 101":  {"BLG 101E", "ELE 101"},
		"BLG 101E": {"BLG 201"},
	}
	if len(got) != len(want) {
		t.Fatalf("ReverseIndex anahtar sayısı = %d, want %d", len(got), len(want))
	}
	for k, v := range want {
		if !reflect.DeepEqual(got[k], v) {
			t.Errorf("ReverseIndex[%q] = %v, want %v", k, got[k], v)
		}
	}
	// Kenarı olmayan dersler haritada yok (boş dizi yazılmamalı).
	if _, ok := got["YZV 000"]; ok {
		t.Error("kenarsız ders ters indekste olmamalı")
	}
}

func TestBuildGraphSlimEdgesAndBranchSources(t *testing.T) {
	rows := []Row{
		{
			Targets:   []string{"BLG 201", "BLG 201E"},
			Name:      "Veri Yapıları",
			Text:      "BLG 102E MIN. DD",
			ClassReq:  "2. Sınıf",
			Required:  []string{"BLG 102E"},
			SourceURL: "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=38",
		},
		{
			Targets:   []string{"BLG 222E"},
			Name:      "Mikroişlemciler",
			Text:      "BLG 201E MIN. DD",
			Required:  []string{"BLG 201E"},
			SourceURL: "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=999",
		},
	}
	names := map[string]string{"BLG 102E": "Intr. to Sci & Eng. Comp."}
	g := BuildGraph(rows, names)

	wantURL := "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=38"
	if got := g.BranchSources["BLG"]; got != wantURL {
		t.Fatalf("BranchSources[BLG] = %q, beklenen %q", got, wantURL)
	}
	if len(g.Edges) != 3 {
		t.Fatalf("3 kenar beklenir, %d geldi", len(g.Edges))
	}
	for _, e := range g.Edges {
		if e.Requirement != "" || e.SourceTitle != "" || e.Status != "" || e.VerifiedAt != "" {
			t.Errorf("kenarda yinelenen alan olmamalı: %+v", e)
		}
		if e.To == "BLG 222E" {
			if e.SourceURL != "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=999" {
				t.Errorf("farklı kaynak URL kenarda yedek olarak korunmalı: %+v", e)
			}
		} else if e.SourceURL != "" {
			t.Errorf("branş kaynağıyla aynı olan sourceUrl kenarda tekrarlanmamalı: %+v", e)
		}
	}
	// Düğümde ham önşart metni ve sınıf şartı korunur.
	foundNode := false
	for _, n := range g.Nodes {
		if n.Code == "BLG 201E" {
			foundNode = true
			if n.Requirement != "BLG 102E MIN. DD" || n.ClassReq != "2. Sınıf" {
				t.Errorf("düğüm alanları bozuk: %+v", n)
			}
		}
	}
	if !foundNode {
		t.Fatal("BLG 201E düğümü bulunamadı")
	}
	// ReverseIndex slim kenarlarla birebir çalışır.
	rev := ReverseIndex(g)
	if !reflect.DeepEqual(rev["BLG 102E"], []string{"BLG 201", "BLG 201E"}) {
		t.Errorf("ReverseIndex[BLG 102E] = %v", rev["BLG 102E"])
	}
}
