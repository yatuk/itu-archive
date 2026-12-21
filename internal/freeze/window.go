package freeze

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Kind, zamanlanmış ek koşuların bağlandığı akademik takvim olayı.
type Kind string

const (
	KindRegistration Kind = "kayit"      // web'den ders kaydı günleri
	KindAddDrop      Kind = "ekle-birak" // ekle-bırak haftaları
	KindProgram      Kind = "program"    // ders programı ilanı günü ve sonraki 2 gün
	KindGrades       Kind = "not"        // son not girişinden sonraki 4 hafta
	maxRegistration       = 7            // bundan uzun kayıt satırı takvim hatası sayılır
	programExtraDays      = 2            // ilan gecikirse yakalamak için
	gradesDays            = 28           // haftalık koşuyla 4 deneme
	day                   = 24 * time.Hour
)

// window, olayın bu tür için geçerli olduğu [ilk, son] gün aralığı.
func (k Kind) window(e windowEvent) (from, to time.Time, ok bool) {
	start, err := time.ParseInLocation("2006-01-02", e.Start, istanbul)
	if err != nil {
		return
	}
	end, err := time.ParseInLocation("2006-01-02", e.End, istanbul)
	if err != nil || end.Before(start) {
		end = start
	}
	t := fold(e.Title)
	switch k {
	case KindRegistration:
		if !strings.Contains(t, "web") || !(strings.Contains(t, "ders kayd") || strings.Contains(t, "ders kayit") || strings.Contains(t, "web kaydinin")) {
			return
		}
		// İTÜ takviminde "27 Ocak - 27 Şubat" gibi yanlış bitiş yazılabiliyor
		// (doğrusu 27 Ocak): o satırın yalnız ilk günü kayıt sayılır.
		if end.Sub(start) >= maxRegistration*day {
			end = start
		}
		return start, end, true
	case KindAddDrop:
		return start, end, isAddDrop(e.Title)
	case KindProgram:
		return start, start.AddDate(0, 0, programExtraDays), strings.Contains(t, "ders programlarinin ilani")
	case KindGrades:
		// İkinci öğretimin (tezsiz yüksek lisans) ayrı not takvimi dağılım
		// taramasını ilgilendirmez.
		if strings.Contains(fold(e.Table), "ikinci ogretim") {
			return
		}
		return end.AddDate(0, 0, 1), end.AddDate(0, 0, gradesDays), strings.Contains(t, "notlar") && strings.Contains(t, "son giri")
	}
	return
}

type windowEvent struct {
	Table string `json:"table"`
	Title string `json:"title"`
	Start string `json:"start"`
	End   string `json:"end"`
}

// InWindow, now'ın (Türkiye saatiyle) bu türden bir takvim penceresine düşüp
// düşmediğini söyler. known=false: takvimde bu türden hiç satır yok; çağıran
// koşuyu atlamamalı, yoksa takvim biçimi değişince tarama sessizce durur.
func InWindow(root string, k Kind, now time.Time) (in, known bool, err error) {
	switch k {
	case KindRegistration, KindAddDrop, KindProgram, KindGrades:
	default:
		return false, false, fmt.Errorf("bilinmeyen takvim türü: %q", k)
	}
	files, err := filepath.Glob(filepath.Join(root, "data", "calendar", "*.json"))
	if err != nil {
		return false, false, err
	}
	n := now.In(istanbul)
	today := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, istanbul)
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			return false, false, err
		}
		var cal struct {
			Events []windowEvent `json:"events"`
		}
		if err := json.Unmarshal(raw, &cal); err != nil {
			return false, false, fmt.Errorf("%s: %w", f, err)
		}
		for _, e := range cal.Events {
			from, to, ok := k.window(e)
			if !ok {
				continue
			}
			known = true
			if !today.Before(from) && !today.After(to) {
				return true, true, nil
			}
		}
	}
	return false, known, nil
}
