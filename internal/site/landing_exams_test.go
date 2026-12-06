package site

import (
	"strings"
	"testing"

	"itu-scraper/internal/model"
)

func TestNormalizeTurkishTermLabel(t *testing.T) {
	cases := map[string]string{
		"2025-2026 Summer Semester": "2025-2026 Yaz",
		"2025-2026 Fall Semester":   "2025-2026 Güz",
		"2025-2026 Spring Semester": "2025-2026 Bahar",
		"2026-2027 Güz Dönemi":      "2026-2027 Güz",
	}
	for in, want := range cases {
		if got := normalizeTurkishTermLabel(in); got != want {
			t.Errorf("normalizeTurkishTermLabel(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestIsPlaceholderCourseCode(t *testing.T) {
	if !isPlaceholderCourseCode("ITB XXX") || !isPlaceholderCourseCode("snt xxx") {
		t.Error("ITB XXX / snt xxx yer tutucu sayılmalı")
	}
	if isPlaceholderCourseCode("MAT 103E") || isPlaceholderCourseCode("BLG 101E") {
		t.Error("gerçek ders kodu yer tutucu sayılmamalı")
	}
}

func TestExamDateISOAndGroupCourseExams(t *testing.T) {
	if got := examDateISO("04 Ocak 2027"); got != "2027-01-04" {
		t.Fatalf("examDateISO = %q", got)
	}
	slots := groupCourseExams([]model.Exam{
		{CRN: "10002", Code: "MAT 103E", Date: "04 Ocak 2027", Day: "Pazartesi", Time: "12:00-14:00", Type: "Final Sınavı", Place: "MED-A"},
		{CRN: "10001", Code: "MAT 103E", Date: "04 Ocak 2027", Day: "Pazartesi", Time: "12:00-14:00", Type: "Final Sınavı", Place: "MED-A"},
	})
	if len(slots) != 1 || len(slots[0].CRNs) != 2 || slots[0].CRNs[0] != "10001" {
		t.Fatalf("beklenmeyen gruplama: %+v", slots)
	}
}

func TestExamLandingAndCourseExamCard(t *testing.T) {
	b := &Builder{
		l: langTR,
		activeExams: &model.ExamSchedule{
			Term:      "2026-2027 Güz Dönemi",
			Slug:      "2026-2027-guz",
			ScrapedAt: "2026-12-06T10:18:50Z",
			Exams: []model.Exam{
				{CRN: "10001", Code: "MAT 103E", Name: "Mathematics I", Date: "02 Ocak 2027", Day: "Cumartesi", Time: "10:00-12:00", Type: "Final Sınavı", Place: "MED-A"},
				{CRN: "10002", Code: "MAT 103E", Name: "Mathematics I", Date: "02 Ocak 2027", Day: "Cumartesi", Time: "10:00-12:00", Type: "Final Sınavı", Place: "MED-A"},
				{CRN: "10003", Code: "BLG 101E", Name: "Intr. to Info", Date: "17 Ocak 2027", Day: "Pazar", Time: "14:00-16:00", Type: "Final Sınavı", Place: "BBF"},
			},
		},
		examsByCourse: map[string][]model.Exam{
			"MAT 103E": {
				{CRN: "10001", Code: "MAT 103E", Name: "Mathematics I", Date: "02 Ocak 2027", Day: "Cumartesi", Time: "10:00-12:00", Type: "Final Sınavı", Place: "MED-A"},
				{CRN: "10002", Code: "MAT 103E", Name: "Mathematics I", Date: "02 Ocak 2027", Day: "Cumartesi", Time: "10:00-12:00", Type: "Final Sınavı", Place: "MED-A"},
			},
		},
		courses: map[string]*histCourse{"MAT 103E": {Name: "Mathematics I"}},
	}

	title, desc, lastmod, ok := b.examLandingMeta()
	if !ok || !strings.Contains(title, "2026-2027 Güz") || !strings.Contains(title, "Final Takvimi") {
		t.Fatalf("beklenmeyen başlık: ok=%v title=%q", ok, title)
	}
	if lastmod != "2026-12-06" || !strings.Contains(desc, "2–17 Ocak 2027") {
		t.Fatalf("beklenmeyen meta: lastmod=%q desc=%q", lastmod, desc)
	}
	tool := b.examLandingTool()
	if !strings.Contains(string(tool.Tool), "MAT 103E") || len(tool.FAQ) < 2 || len(tool.Schema) != 1 {
		t.Fatalf("sınav aracı eksik: faq=%d schema=%d", len(tool.FAQ), len(tool.Schema))
	}
	card := b.renderCourseExams("MAT 103E")
	if !strings.Contains(card, "seo-exams-card") || !strings.Contains(card, "02 Ocak 2027") {
		t.Fatalf("ders final kartı eksik: %q", card)
	}
}
