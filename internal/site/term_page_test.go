package site

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"itu-scraper/internal/model"
)

// termFixture, tek dönemlik satırları Builder'a yükleyip sayfayı üretir.
func termFixture(t *testing.T, lang string, terms map[string]string, slug, label string) string {
	t.Helper()
	root := t.TempDir()
	b := New(root, lang, "v1")
	b.index.CurrentSlug = "2099-2100-guz"
	b.courses = map[string]*histCourse{"MAT 271": {Name: "Olasılık ve İstatistik"}, "MAT 271E": {Name: "Probability"}}
	var sections int
	for s, raw := range terms {
		var rows [][]json.RawMessage
		if err := json.Unmarshal([]byte(raw), &rows); err != nil {
			t.Fatal(err)
		}
		for _, r := range rows {
			b.addTermRow(s, r)
		}
		if s == slug {
			sections = len(rows)
		}
	}
	tr := termRow{
		tref: model.TermRef{Slug: slug, Label: label, ScrapedAt: "2026-08-12T10:00:00Z"},
		meta: model.TermMeta{Courses: len(b.termCourses[slug]), Sections: sections, Branches: []model.BranchMeta{{Code: "MAT", Sections: sections}}},
	}
	if err := b.writeTermPage(tr, map[string]string{"MAT 271E": "mat-271e"}); err != nil {
		t.Fatal(err)
	}
	dir := root
	if lang == "en" {
		dir = filepath.Join(root, "en")
	}
	raw, err := os.ReadFile(filepath.Join(dir, "dersler", slug, "index.html"))
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

const mat271Rows = `[
 ["1","MAT 271E","Probability","MAT","Ada Bir , / Can İki","Pazartesi 09:30/12:29 | Salı 13:30/17:29",60,60],
 ["2","MAT 271E","Probability","MAT","Ece Üç","Salı 09:30/12:29",40,40],
 ["3","MAT 999","Yalnız Kayıt","MAT","-","",20,5]
]`

// Yaz, bahar ve güz aynı şablondan çıkar; en üstte uygulamayı o dönemle açan
// bağlantı durur.
func TestTermPageTemplateForEverySeason(t *testing.T) {
	cases := []struct{ slug, label, h1 string }{
		{"2025-2026-yaz", "2025-2026 Yaz Dönemi", "2025-2026 yaz okulunda açılan dersler"},
		{"2025-2026-bahar", "2025-2026 Bahar Dönemi", "2025-2026 Bahar Dönemi&#39;nde açılan dersler"},
		{"2025-2026-guz", "2025-2026 Güz Dönemi", "2025-2026 Güz Dönemi&#39;nde açılan dersler"},
	}
	for _, c := range cases {
		html := termFixture(t, "tr", map[string]string{c.slug: mat271Rows}, c.slug, c.label)
		for _, want := range []string{
			"<h1>" + c.h1 + "</h1>",
			`href="/?term=` + c.slug + `#dersler"`,
			`<a href="/ders/mat-271e/"><b>MAT 271E</b>`,
			`<b>100 / 100</b><span>2 şube · <em>dolu</em>`,
			`Ada Bir, Can İki +1`,
			`Pzt Sal`,
			`2 şube tamamen doldu, toplam doluluk %88.`,
			`<b>MAT 999</b>`,
		} {
			if !strings.Contains(html, want) {
				t.Errorf("%s: eksik: %s", c.slug, want)
			}
		}
		if strings.Contains(html, `/ders/mat-999/`) {
			t.Errorf("%s: sayfası olmayan derse bağlantı verilmemeli", c.slug)
		}
		if open, crumb := strings.Index(html, `class="ap-open"`), strings.Index(html, `class="crumb"`); open < 0 || open > crumb {
			t.Errorf("%s: dönemi açan bağlantı en üstte olmalı", c.slug)
		}
	}
}

// Arşivde yazılan ya da kontenjan bilgisi olmayan dönemler "0" göstermez.
func TestTermPageUnknownQuotaIsNotZero(t *testing.T) {
	noEnr := termFixture(t, "tr", map[string]string{"2024-2025-yaz": `[["1","MAT 271E","Probability","MAT","Ada Bir","",60,0]]`}, "2024-2025-yaz", "2024-2025 Yaz Dönemi")
	if strings.Contains(noEnr, "0 / 60") || strings.Contains(noEnr, "tamamen doldu") || strings.Contains(noEnr, `data-ap-tab="full"`) {
		t.Error("yazılan sayısı bilinmeyen dönem 0 yazılan gibi gösterilmemeli")
	}
	if !strings.Contains(noEnr, "yazılan sayıları arşivde yok") {
		t.Error("yazılan sayısının eksik olduğu söylenmeli")
	}
	none := termFixture(t, "tr", map[string]string{"2022-2023-guz": `[["1","MAT 271E","Probability","MAT","Ada Bir","",0,0]]`}, "2022-2023-guz", "2022-2023 Güz Dönemi")
	if !strings.Contains(none, "kontenjan bilgisi arşivde yok") || strings.Contains(none, "0 / 0") {
		t.Error("kontenjansız dönem bunu söylemeli")
	}
}

// Dönem geçmişi yalnız aynı mevsime ve bu döneme kadar bakar; İngilizce sayfa
// Türkçe metin sızdırmaz.
func TestTermPageHistoryAndEnglish(t *testing.T) {
	one := `[["1","MAT 271E","Probability","MAT","Ada Bir","Salı 09:30/12:29",10,5]]`
	other := `[["1","MAT 999","Başka","MAT","Ada Bir","",10,5]]`
	terms := map[string]string{
		"2021-2022-yaz": one, "2022-2023-yaz": other, "2023-2024-yaz": one, "2024-2025-yaz": one,
		"2025-2026-yaz": one, "2024-2025-guz": one,
	}
	html := termFixture(t, "tr", terms, "2024-2025-yaz", "2024-2025 Yaz Dönemi")
	if !strings.Contains(html, `aria-label="Son 4 yazın 3 tanesinde açıldı"><i class="o"></i><i></i><i class="o"></i><i class="o"></i>`) {
		t.Error("son yazlar kutuları yanlış")
	}
	if strings.Contains(html, `/dersler/2025-2026-yaz/`) || strings.Contains(html, `/dersler/2024-2025-guz/`) {
		t.Error("grafikte sonraki dönem ya da başka mevsim olmamalı")
	}
	en := termFixture(t, "en", terms, "2024-2025-yaz", "2024-2025 Yaz Dönemi")
	for _, want := range []string{"Courses offered in 2024-2025 Summer Term", "Offered in 3 of the last 4 summers", "Tue", "1 section"} {
		if !strings.Contains(en, want) {
			t.Errorf("EN eksik: %s", want)
		}
	}
}

// Lisansüstü yalnız yeni dönemlerde taranıyor; yıllar arası grafik lisansla kıyaslar.
func TestTermPageChartComparesUndergradOnly(t *testing.T) {
	html := termFixture(t, "tr", map[string]string{
		"2025-2026-guz": `[["1","MAT 271E","Probability","MAT","Ada Bir","",10,5,"LS"]]`,
		"2026-2027-guz": `[["1","MAT 271E","Probability","MAT","Ada Bir","",10,5,"LS"],["2","MAT 501E","Analysis","MAT","Ada Bir","",10,5,"LU"],["3","MAT 502E","Algebra","MAT","Ada Bir","",10,5,"LUI"]]`,
	}, "2026-2027-guz", "2026-2027 Güz Dönemi")
	if !strings.Contains(html, `aria-label="2026-2027 Güz Dönemi: 1 şube"`) || !strings.Contains(html, "Lisansüstü şubeler eski dönemlerde taranmadığından") {
		t.Error("grafik lisansüstü şubeleri saymamalı ve bunu söylemeli")
	}
	if !strings.Contains(html, "3 ders, 3 şube açıldı.") {
		t.Error("dönem özeti bütün şubeleri saymalı")
	}
}

func TestLatestGradeYearAndMergedCodes(t *testing.T) {
	recs := map[string]gradeFileRow{
		"a": {Term: "2024-2025 Güz Dönemi", Donem: "202510", Total: 100, Grades: map[string]int{"AA": 100}},
		"b": {Term: "2025-2026 Fall Semester", Donem: "202610", Total: 60, Grades: map[string]int{"AA": 10, "CC": 40, "FF": 10}},
		"c": {Term: "2025-2026 Yaz Dönemi", Donem: "202630", Total: 40, Grades: map[string]int{"BA+": 10, "CC": 20, "VF": 10}},
	}
	y, ok := latestGradeYear(recs)
	if !ok || y.Year != "2025-2026" || y.Total != 100 || y.top() != 20 || y.fail() != 20 || strings.Join(y.Seasons, ",") != "Güz,Yaz" {
		t.Fatalf("yıl toplamı yanlış: %+v", y)
	}
	b := New(t.TempDir(), "tr", "v1")
	other := y
	other.Total = 101
	got := b.gradeHubEntries(map[string]gradeYear{"FIZ 101": y, "FIZ 101E": y, "FIZ 101EL": y, "FIZ 102": other, "FIZ 102E": y})
	labels := map[string]bool{}
	for _, e := range got {
		labels[e.label()] = true
	}
	if len(got) != 3 || !labels["FIZ 101 / 101E / 101EL"] || !labels["FIZ 102"] || !labels["FIZ 102E"] {
		t.Fatalf("aynı dağılımlı kodlar birleşmeli, farklılar ayrı kalmalı: %v", labels)
	}
}
