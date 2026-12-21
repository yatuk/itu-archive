package freeze

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

const windowCalendar = `{"events":[
 {"table":"Güz Dönemi","title":"Bahar Yarıyılı Ders Programlarının İlanı","start":"2027-01-04","end":"2027-01-04"},
 {"table":"Güz Dönemi","title":"Bahar Yarıyılı Sınav Programlarının İlanı","start":"2027-03-22","end":"2027-03-22"},
 {"table":"Güz Dönemi","title":"3. Sınıf Öğrencilerin WEB Ders Kaydı","start":"2027-01-26","end":"2027-01-26"},
 {"table":"Güz Dönemi","title":"1. Sınıf Öğrencilerin ve İlk Defa Ders Alacak Öğrencilerin (Irregular) WEB’den Ders Kaydı","start":"2027-01-27","end":"2027-02-27"},
 {"table":"Güz Dönemi","title":"Tüm Lisans Öğrencilerine WEB Kaydının Yeniden Açılması","start":"2027-01-28","end":"2027-01-29"},
 {"table":"Moda","title":"Konservatuvar Ön Kayıtları (Web Kaydı)","start":"2026-07-27","end":"2026-08-01"},
 {"table":"Güz Dönemi","title":"Ders Planındaki Derslerden Birisini Bırakıp Bir Başka Derse Yazılma","start":"2027-02-01","end":"2027-02-12"},
 {"table":"Güz Dönemi","title":"Güz Yarıyılı Sonu Sınav Notlarının Son Giriş Tarihi","start":"2027-01-20","end":"2027-01-20"},
 {"table":"İkinci Öğretim Başvuru Takvimi","title":"Notların Sisteme Son Girişi","start":"2026-12-28","end":"2026-12-28"},
 {"table":"Yaz Okulu","title":"Yaz Öğretimi Web'den Ders Kayıtları / Lisans-Lisansüstü","start":"2027-06-28","end":"2027-06-30"}
]}`

func TestInWindow(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "data", "calendar")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, known, err := InWindow(root, KindGrades, time.Now()); err != nil || known {
		t.Fatalf("takvim yokken known=false olmalı: %v %v", known, err)
	}
	if err := os.WriteFile(filepath.Join(dir, "1.json"), []byte(windowCalendar), 0o644); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		k    Kind
		at   string // UTC
		want bool
	}{
		{KindRegistration, "2027-01-25T14:04:00Z", false},
		{KindRegistration, "2027-01-26T08:04:00Z", true},
		{KindRegistration, "2027-01-29T14:04:00Z", true},
		{KindRegistration, "2027-02-10T08:04:00Z", false}, // takvimdeki hatalı bitiş
		{KindRegistration, "2026-07-28T08:04:00Z", false}, // ön kayıt, ders kaydı değil
		{KindRegistration, "2027-06-30T14:04:00Z", true},
		{KindRegistration, "2027-01-25T21:30:00Z", true}, // Türkiye'de 26 Ocak 00:30
		{KindAddDrop, "2027-02-01T10:04:00Z", true},
		{KindAddDrop, "2027-02-12T10:04:00Z", true},
		{KindAddDrop, "2027-02-13T10:04:00Z", false},
		{KindProgram, "2027-01-03T11:17:00Z", false},
		{KindProgram, "2027-01-04T06:17:00Z", true},
		{KindProgram, "2027-01-06T15:17:00Z", true},
		{KindProgram, "2027-01-07T06:17:00Z", false},
		{KindProgram, "2027-03-22T06:17:00Z", false}, // sınav programı ilanı
		{KindGrades, "2027-01-04T05:41:00Z", false},  // ikinci öğretim takvimi
		{KindGrades, "2027-01-20T05:41:00Z", false},
		{KindGrades, "2027-01-25T05:41:00Z", true},
		{KindGrades, "2027-02-15T05:41:00Z", true},
		{KindGrades, "2027-02-22T05:41:00Z", false},
	}
	for _, c := range cases {
		at, _ := time.Parse(time.RFC3339, c.at)
		got, known, err := InWindow(root, c.k, at)
		if err != nil || !known || got != c.want {
			t.Errorf("%s %s = %v (known=%v err=%v), beklenen %v", c.k, c.at, got, known, err, c.want)
		}
	}
	if _, _, err := InWindow(root, "yanlis", time.Now()); err == nil {
		t.Error("bilinmeyen tür hata vermeli")
	}
}
