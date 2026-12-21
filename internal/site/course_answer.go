package site

import (
	"fmt"
	"reflect"
	"strings"
)

// courseAnswer, ders sayfasının başındaki düz cevap: dersi kim veriyor, finali
// ne zaman, kaç kişi kalıyor. Arama motorları ve yapay zeka asistanları sayfayı
// yukarıdan okur; en çok sorulanlar tabloların içinde değil ilk cümlelerde
// dursun. Verisi olmayan cümle yazılmaz.
func (b *Builder) courseAnswer(code string) string {
	var out []string

	if c := b.termCourses[b.index.CurrentSlug][code]; c != nil && len(c.Instructors) > 0 {
		names := c.Instructors
		if len(names) > 4 {
			names = append(append([]string(nil), names[:3]...), fmt.Sprintf("%d hoca daha", len(names)-3))
		}
		out = append(out, fmt.Sprintf("%s döneminde dersi veren: %s.", shortTermLabel(b.index.CurrentTerm), joinTR(names)))
	}

	if b.activeExams != nil {
		var first, last courseExamSlot
		when := map[string]bool{}
		for _, s := range groupCourseExams(b.examsByCourse[code]) {
			if s.ISO == "" {
				continue
			}
			when[s.ISO+s.Time] = true
			if first.ISO == "" || s.ISO < first.ISO {
				first = s
			}
			if s.ISO > last.ISO {
				last = s
			}
		}
		season := normalizeTurkishTermLabel(b.activeExams.Term)
		switch {
		case len(when) == 1:
			out = append(out, strings.TrimSpace(fmt.Sprintf("%s finali: %s %s", season, trDateRange(first.ISO, first.ISO), first.Day))+examTime(first.Time)+".")
		case len(when) > 1:
			out = append(out, fmt.Sprintf("%s finali şubeye göre değişiyor: %s.", season, trDateRange(first.ISO, last.ISO)))
		}
	}

	if y, ok := latestGradeYear(b.gradesIndex[code]); ok && y.lettered() {
		shared := ""
		alt := code + "E"
		if strings.HasSuffix(code, "E") {
			alt = strings.TrimSuffix(code, "E")
		}
		if ay, ok := latestGradeYear(b.gradesIndex[alt]); ok && reflect.DeepEqual(ay, y) {
			shared = " (" + alt + " ile ortak dağılım)"
		}
		out = append(out, fmt.Sprintf("%s %s, %s not%s: AA/BA oranı %%%d, kalma (FF/VF) oranı %%%d.",
			y.Year, joinTR(y.Seasons), trNum(y.Total), shared, y.top(), y.fail()))
	}
	return strings.Join(out, " ")
}

func examTime(t string) string {
	if t = strings.TrimSpace(t); t == "" || t == "-" {
		return ""
	}
	return ", " + t
}
