// Package site, arşiv verisinden arama motorlarına yönelik statik sayfalar
// üretir: her dönem ve her branş için birer HTML sayfası + sitemap.
//
// Çıktı tamamen deterministiktir (zaman damgaları veriden türetilir), böylece
// CI'da üretim "commit ile aynı mı" diye denetlenebilir ve scrape botu sürekli
// sahte commit üretmez.
package site

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"html/template"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"itu-scraper/internal/model"
	"itu-scraper/internal/term"
)

const baseURL = "https://itu-ders.com"

// lang, sayfa şablonundaki tüm sabit metinlerin çevirisini taşır.
type lang struct {
	Code                   string // "tr" veya "en"
	SiteTitle              string
	SiteTagline            string
	NavDersler             string
	NavGecmis              string
	NavOnsart              string
	NavSinavlar            string
	NavTakvim              string
	NavProgram             string
	NavHakkinda            string
	FootToolsHead          string
	FootTools              []navLink // site geneli "Araçlar" bağlantı bloğu
	CrumbHome              string
	SkipToContent          string // klavye kullanıcısı için ilk odak bağlantısı
	FootScanned            string
	FootLive               string
	FootSitemap            string
	TermSuffix             string // "ders programı ve arşivi" / "course schedule and archive"
	TermLeadFmt            string // "İTÜ %s: %d ders, %d şube, %d branş."
	TermLiveBadge          string // "aktif dönem · canlı veri" / "active term · live data"
	TermBranchHeading      string // "Bu dönemde açılan branşlar"
	TermSearchCTA          string // "bu dönemi canlı ara" / "search this term live"
	TermDataCSV            string // "CSV"
	TermDataJSON           string // "JSON (arama indeksi)"
	TermDataPrefix         string // "Tüm veri:" / "All data:"
	StatSections           string // "şube"
	StatCourses            string // "ders"
	StatBranches           string // "branş"
	StatScanned            string // "son tarama"
	BranchTitleFmt         string // "%s branşı dersleri ve dönem dökümü"
	BranchLeadFmt          string // "İTÜ %s branşının tüm dönemlerdeki arşivi: %d ders kodu, %d dönem, %d şube."
	BranchH1Fmt            string // "%s branşı"
	BranchSearchCTA        string // "bu branşı canlı ara"
	BranchCodeHeading      string // "Ders kodları" / "Course codes"
	BranchTermHeading      string // "Dönem dökümü"
	BranchTermCol          string // "Dönem"
	BranchSecCol           string // "Şube"
	CourseSearchCTA        string
	CourseStatTerms        string // "toplam dönem"
	CourseSectHead         string // "Son dönem şubeleri"
	CourseSectCRN          string
	CourseSectInstr        string
	CourseSectTime         string
	CourseSectCap          string
	CourseHistHead         string // "Dönem geçmişi"
	CourseHistTerm         string // "Dönem"
	CourseHistInstr        string // "Öğretim Üyesi"
	CourseHistCap          string // "Kont"
	CourseHistEnr          string // "Yazılan"
	CourseQuotaHead        string // "Kontenjan doluluk geçmişi"
	CourseGradesHead       string
	CourseGradesLatestFmt  string
	CourseGradesSummaryFmt string
	CourseGradesHistoryFmt string
	CourseGradesColGrades  string
	CourseGradesColCommon  string
	CourseGradesNote       string
	InstrLeadFmt           string
	InstrStatTerms         string // "toplam dönem"
	InstrStatRecords       string // "ders kaydı"
	InstrStatCourses       string // "farklı ders"
	InstrStatLatest        string // "son kayıt"
	InstrFrequentHead      string // "En sık verdiği dersler"
	InstrBranchesHead      string // "İlgili branşlar"
	InstrHistoryHead       string // "Dönemlere göre ders geçmişi"
	InstrDataNote          string // veri kaynağı / resmî profil uyarısı
	InstrTableHead         string // "Verdiği dersler"
	InstrColCourse         string // "Ders"
	InstrColName           string // "Adı"
	InstrColTerm           string // "Dönem"
	InstrColCap            string // "Kont"
	InstrColEnr            string // "Yazılan"
	InstrGradesHead        string // "Not dağılımı"
	InstrGradesNote        string // yalnızca tek başına verdiği dönemler dahil uyarısı
	InstrGradesSummaryFmt  string // "%d not kaydına göre notların %%%d'i AA veya BA, %%%d'i FF ya da VF."
	InstrGradesHistorical  string
	InstrGradesCoverageFmt string
	InstrGradesDetails     string
	InstrGradesColTerms    string
	InstrGradesColGrades   string
	InstrGradesBaselineFmt string // aynı derslerin genel dağılımındaki oranlar
}

var langTR = lang{
	Code:        "tr",
	SiteTitle:   "İTÜ Ders Arşivi",
	SiteTagline: "obs.itu.edu.tr ve takvim.sis.itu.edu.tr üzerinden otomatik toplanan açık veri. Hangi dönemde hangi dersin açıldığı, kim verdiği, kaç kişi yazıldığı: kalıcı olarak.",
	NavDersler:  "dersler", NavGecmis: "geçmiş", NavOnsart: "önşart", NavSinavlar: "sınavlar", NavTakvim: "takvim", NavProgram: "program", NavHakkinda: "hakkında",
	// Statik sayfalardaki sekmeler SPA hash rotaları (/#takvim) yerine iniş
	// sayfalarına gider: /#... bağlantılarının hepsi ana sayfa sayılır ve ~11
	// bin sayfanın iç bağlantı değeri iniş sayfalarına hiç ulaşmıyordu. Her iniş
	// sayfası ilk ekranda aracı açan birincil düğmeyi taşır.
	FootToolsHead: "Araçlar",
	FootTools: []navLink{
		{"/ders-programi/", "İTÜ ders programı"}, {"/ders-programi-olustur/", "Ders programı oluşturucu"},
		{"/ders-arsivi/", "Geçmiş dönem ders arşivi"}, {"/onsart-haritasi/", "Önşart haritası"},
		{"/gano-hesaplama/", "GPA / GANO hesaplama"}, {"/not-dagilimi/", "Not dağılımı"},
		{"/akademik-takvim/", "Akademik takvim"}, {"/sinav-programi/", "Sınav programı"},
		{"/hoca/", "Hocalar"}, {"/bolumler/", "Bölümler"},
	},
	CrumbHome: "Ders Arşivi", SkipToContent: "İçeriğe atla",
	FootScanned: "son tarama", FootLive: "canlı site", FootSitemap: "sitemap",
	TermSuffix:    "ders programı ve arşivi",
	TermLeadFmt:   "İTÜ %s: %d ders, %d şube, %d branş.",
	TermLiveBadge: "aktif dönem · canlı veri", TermBranchHeading: "Bu dönemde açılan branşlar",
	TermSearchCTA: "bu dönemi canlı ara", TermDataCSV: "CSV", TermDataJSON: "JSON (arama indeksi)", TermDataPrefix: "Tüm veri:",
	StatSections: "şube", StatCourses: "ders", StatBranches: "branş", StatScanned: "son tarama",
	BranchTitleFmt: "%s branşı dersleri ve dönem dökümü", BranchLeadFmt: "İTÜ %s branşının tüm dönemlerdeki arşivi: %d ders kodu, %d dönem, %d şube.",
	BranchH1Fmt: "%s branşı", BranchSearchCTA: "bu branşı canlı ara", BranchCodeHeading: "Ders kodları", BranchTermHeading: "Dönem dökümü",
	BranchTermCol: "Dönem", BranchSecCol: "Şube",
	CourseSearchCTA: "bu dersi canlı ara", CourseStatTerms: "toplam dönem",
	CourseSectHead: "Son dönem şubeleri", CourseSectCRN: "CRN", CourseSectInstr: "Öğretim Üyesi", CourseSectTime: "Zaman", CourseSectCap: "Kont/Yazılan",
	CourseHistHead: "Dönem geçmişi", CourseHistTerm: "Dönem", CourseHistInstr: "Öğretim Üyesi", CourseHistCap: "Kont", CourseHistEnr: "Yazılan",
	CourseQuotaHead:        "Kontenjan doluluk geçmişi",
	CourseGradesHead:       "Dönemlere göre not dağılımı",
	CourseGradesLatestFmt:  "%s için OBS'de açıklanan %d notun dağılımı.",
	CourseGradesSummaryFmt: "AA veya BA oranı %%%d; FF ya da VF oranı %%%d.",
	CourseGradesHistoryFmt: "Tüm dönemleri karşılaştır (%d)",
	CourseGradesColGrades:  "Not kaydı",
	CourseGradesColCommon:  "En sık",
	CourseGradesNote:       "Resmî OBS not dağılımı arşividir. Yalnızca açıklanan notları içerir; başarı tahmini veya öğretim üyesi değerlendirmesi değildir.",
	InstrLeadFmt:           "%s için İTÜ Ders Arşivi'nde %d döneme ait %d ders kaydı bulunuyor. %d farklı ders; son kayıt %s.",
	InstrStatTerms:         "toplam dönem", InstrStatRecords: "ders kaydı", InstrStatCourses: "farklı ders", InstrStatLatest: "son kayıt",
	InstrFrequentHead: "En sık verdiği dersler", InstrHistoryHead: "Dönemlere göre ders geçmişi",
	InstrBranchesHead: "İlgili branşlar",
	InstrDataNote:     "Bu sayfa resmî personel profili değildir; İTÜ ders programı kayıtlarını özetler.",
	InstrTableHead:    "Tüm ders kayıtları",
	InstrColCourse:    "Ders", InstrColName: "Adı", InstrColTerm: "Dönem", InstrColCap: "Kont", InstrColEnr: "Yazılan",
	InstrGradesHead:        "Not dağılımı",
	InstrGradesNote:        "Yalnızca bu hocanın tek başına verdiği ders ve dönemlerin resmî not dağılımına dayanır; aynı dersi aynı dönemde başka hocalarla birlikte verdiği kayıtlar karışmasın diye dahil edilmez.",
	InstrGradesSummaryFmt:  "AA veya BA oranı %%%d, FF ya da VF oranı %%%d (%d not kaydına dayanıyor).",
	InstrGradesHistorical:  "Geçmiş OBS kayıtlarının özeti; gelecek dönem notu veya hoca değerlendirmesi değildir.",
	InstrGradesCoverageFmt: "Kapsam: %d/%d benzersiz ders-dönem kaydı, %d farklı ders. %d ortak hocalı, %d not verisi bulunmayan kayıt dışarıda.",
	InstrGradesDetails:     "Ders ve dönem bazında kapsamı gör",
	InstrGradesColTerms:    "Dahil edilen dönemler",
	InstrGradesColGrades:   "Not kaydı",
	InstrGradesBaselineFmt: "Aynı derslerin tüm hocalarla genel dağılımında bu oranlar %%%s ve %%%s.",
}

var langEN = lang{
	Code:        "en",
	SiteTitle:   "İTÜ Course Archive",
	SiteTagline: "Open data automatically collected from obs.itu.edu.tr. Which courses opened in which term, who taught them, how many enrolled: permanently archived.",
	NavDersler:  "courses", NavGecmis: "history", NavOnsart: "prereqs", NavSinavlar: "exams", NavTakvim: "calendar", NavProgram: "schedule", NavHakkinda: "about",
	// EN iniş sayfası olmayan araçlar SPA'ya gider; SPA dil anahtarını kendi okur.
	FootToolsHead: "Tools",
	FootTools: []navLink{
		{"/en/schedule-builder/", "ITU course schedule builder"}, {"/en/gpa-calculator/", "GPA calculator"},
		{"/en/programs/", "Faculties and programs"}, {"/en/how-to-register-for-courses/", "How course registration works"},
		{"/en/how-to-build-your-schedule/", "How to build your schedule"}, {"/en/glossary/", "ITU glossary"},
		{"/not-dagilimi/", "Grade distributions (Turkish)"}, {"/hoca/", "Instructors (Turkish)"},
	},
	CrumbHome: "Course Archive", SkipToContent: "Skip to content",
	FootScanned: "last scrape", FootLive: "live site", FootSitemap: "sitemap",
	TermSuffix:    "course schedule and archive",
	TermLeadFmt:   "İTÜ %s: %d courses, %d sections, %d branches.",
	TermLiveBadge: "active term · live data", TermBranchHeading: "Branches open this term",
	TermSearchCTA: "search this term live", TermDataCSV: "CSV", TermDataJSON: "JSON (search index)", TermDataPrefix: "All data:",
	StatSections: "sections", StatCourses: "courses", StatBranches: "branches", StatScanned: "last scraped",
	BranchTitleFmt: "%s branch courses and term breakdown", BranchLeadFmt: "İTÜ %s branch archive across all terms: %d course codes, %d terms, %d sections.",
	BranchH1Fmt: "%s branch", BranchSearchCTA: "search this branch live", BranchCodeHeading: "Course codes", BranchTermHeading: "Term breakdown",
	BranchTermCol: "Term", BranchSecCol: "Sections",
	CourseSearchCTA: "search this course live", CourseStatTerms: "total terms",
	CourseSectHead: "Latest term sections", CourseSectCRN: "CRN", CourseSectInstr: "Instructor", CourseSectTime: "Time", CourseSectCap: "Cap/Enr",
	CourseHistHead: "Term history", CourseHistTerm: "Term", CourseHistInstr: "Instructor", CourseHistCap: "Cap", CourseHistEnr: "Enr",
	CourseQuotaHead:        "Enrollment history",
	CourseGradesHead:       "Grade distribution by term",
	CourseGradesLatestFmt:  "%s: distribution of %d grades published in OBS.",
	CourseGradesSummaryFmt: "AA/BA rate is %d%%; FF/VF rate is %d%%.",
	CourseGradesHistoryFmt: "Compare all terms (%d)",
	CourseGradesColGrades:  "Grades",
	CourseGradesColCommon:  "Most common",
	CourseGradesNote:       "Official OBS grade-distribution archive. It contains only published grades and is neither a performance forecast nor an instructor rating.",
	InstrLeadFmt:           "%s has %d terms and %d course records in the İTÜ Course Archive, across %d distinct courses; latest record %s.",
	InstrStatTerms:         "total terms", InstrStatRecords: "course records", InstrStatCourses: "distinct courses", InstrStatLatest: "latest record",
	InstrFrequentHead: "Most frequently taught courses", InstrHistoryHead: "Course history by term",
	InstrBranchesHead: "Related branches",
	InstrDataNote:     "This is not an official staff profile; it summarizes İTÜ course schedule records.",
	InstrTableHead:    "All course records",
	InstrColCourse:    "Course", InstrColName: "Name", InstrColTerm: "Term", InstrColCap: "Cap", InstrColEnr: "Enr",
	InstrGradesHead:        "Grade distribution",
	InstrGradesNote:        "Based only on the official grade distribution for courses and terms this instructor taught alone; terms shared with another instructor are excluded so the numbers are not mixed with someone else's grading.",
	InstrGradesSummaryFmt:  "AA/BA rate is %d%%, FF/VF rate is %d%% (based on %d graded records).",
	InstrGradesHistorical:  "A summary of historical OBS records, not a prediction of future grades or an instructor rating.",
	InstrGradesCoverageFmt: "Coverage: %d of %d unique course-term records across %d courses. %d shared-instructor and %d missing-grade records are excluded.",
	InstrGradesDetails:     "View coverage by course and term",
	InstrGradesColTerms:    "Included terms",
	InstrGradesColGrades:   "Grades",
	InstrGradesBaselineFmt: "Across all instructors of the same courses: %s%% and %s%%.",
}

var trMonths = []string{
	"", "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
	"Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
}

// Builder, docs kökünden veriyi okuyup sayfaları yazar.
type Builder struct {
	root               string // dataRoot — verinin okunduğu kök (her zaman docs/)
	outRoot            string // sayfaların yazıldığı kök (docs/ veya docs/en/)
	l                  lang
	version            string            // asset önbellek kırma: tek sürüm yedeği (P2-16)
	assetVersions      map[string]string // assets köküne göre yol -> dosya başı ?v= sürümü
	index              model.SiteIndex
	aggs               map[string]*branchAgg
	courses            map[string]*histCourse
	courseSects        map[string][]sectRow
	instructors        map[string]*histInstr
	instructorProfiles map[string]*histInstr // canonical slug -> merged deterministic profile
	quotaSeries        map[string][]quotaPoint
	gradesIndex        map[string]map[string]gradeFileRow    // ders kodu -> dönem etiketi -> not dağılımı
	codeTermInstrCount map[string]int                        // "kod\x00dönemSlug" -> o kayıtta kaç farklı hoca var
	hm                 *hmIndex                              // hocametre (yoksa nil)
	hmMatch            map[string]*hmEntry                   // hoca slug -> eşleşen hocametre girişi
	currentSects       map[string][]sectRow                  // katlanmış hoca adı -> aktif dönem şubeleri
	courseInstrs       map[string]map[string]map[string]bool // ders kodu -> hoca slug -> dönem kümesi
	extras             *courseExtras                         // katalog, önşart, müfredat (yalnız TR ders sayfaları)
	activeExams        *model.ExamSchedule                   // aktif dönem (veya en son) final sınav takvimi
	examsByCourse      map[string][]model.Exam               // ders kodu -> aktif dönem sınav kayıtları

	// Sitemap lastmod: önceki üretimdeki sayfa içerik özeti ve lastmod'u,
	// bu üretimde yazılan sayfaların özetiyle karşılaştırılır (bkz. lastmod.go).
	pageHashesMu sync.Mutex
	pageHashes   map[string]string // canonical URL -> bu üretimdeki içerik özeti
	prevHashes   map[string]string // canonical URL -> önceki üretimdeki içerik özeti
	prevLastmod  map[string]string // canonical URL -> önceki sitemap lastmod'u
}

type branchAgg struct {
	codes        map[string]struct{}
	termSections map[string]int
	levels       map[string]struct{}
	total        int
}

// histCourse, history/courses/<branch>.json'dan gelen tek bir ders.
type histCourse struct {
	Name  string          `json:"name"`
	Terms []string        `json:"-"`
	Rows  []histCourseRow `json:"-"`
}

type histCourseRow struct {
	Term       string
	Instructor string
	Capacity   int
	Enrolled   int
	Days       string
}

// sectRow, search.json'dan gelen hafif CRN satırı.
type sectRow struct {
	CRN        string
	Code       string
	Name       string
	Branch     string
	Instructor string
	When       string
	Capacity   int
	Enrolled   int
	Room       string // yalnızca aktif dönem kartında kullanılır
}

// quotaPoint, quota JSONL'den tekil bir veri noktası.
type quotaPoint struct {
	Ts  string
	Enr int
	Cap int
}

// histInstr, history/instructors/<bucket>.json'dan gelen tek bir hoca.
type histInstr struct {
	Name    string
	Aliases []string
	Rows    []instrRow
	Terms   int
}

type instrRow struct {
	Term string
	Code string
	Name string
	Cap  int
	Enr  int
}

// branchLink, bir dönem sayfasındaki branş listesi öğesi.
type branchLink struct {
	Code     string
	Levels   string
	Sections int
	URL      string
}

// termRow, işlenen tek bir dönem (index referansı + meta).
type termRow struct {
	tref model.TermRef
	meta model.TermMeta
}

func New(dataRoot, langCode, version string) *Builder {
	l := langTR
	outRoot := dataRoot
	if langCode == "en" {
		outRoot = filepath.Join(dataRoot, "en")
		l = langEN
	}
	return &Builder{root: dataRoot, outRoot: outRoot, l: l, version: version}
}

// SetAssetVersions, sayfa şablonunun asset bağlantılarında kullanacağı dosya
// başı sürümleri verir (cmd/site üretir). Haritada olmayan dosya için tek
// sürüm yedeği (version) kullanılır.
func (b *Builder) SetAssetVersions(v map[string]string) { b.assetVersions = v }

// assetVersion, assets köküne göre yolu verilen dosyanın ?v= değeri.
func (b *Builder) assetVersion(rel string) string {
	if v, ok := b.assetVersions[rel]; ok {
		return v
	}
	return b.version
}

// assetURL, assets köküne göre yolu verilen dosyanın ?v= sürümlü adresini döner.
func (b *Builder) assetURL(rel string) string {
	return "/assets/" + rel + "?v=" + b.assetVersion(rel)
}

// Generate, dizinde biriken geçmiş sayfaları da temizleyen ana üreticidir.
// Mevcut sayfaları yalnızca içerik değiştiyse yeniden yazar ve veri setinden
// düşen dersler/, brans/, ders/ ve hoca/ alt dizinlerini üretim sonunda budar.
func (b *Builder) Generate() error {
	// Eski ders/hoca sayfalarının içerik özetleri üretimden önce okunur
	// (sitemap lastmod'u yalnızca içerik değişince ilerlesin diye).
	if b.l.Code != "en" {
		b.loadPreviousPageState()
	} else {
		// EN üretiminde ders/ ve hoca/ sayfaları üretilmez (Cloudflare dosya
		// limiti; /en/ders/* ve /en/hoca/* dinamik 301 ile TR'ye yönlenir).
		_ = os.RemoveAll(filepath.Join(b.outRoot, "ders"))
		_ = os.RemoveAll(filepath.Join(b.outRoot, "hoca"))
	}

	if err := readJSON(filepath.Join(b.root, "data", "index.json"), &b.index); err != nil {
		return fmt.Errorf("index okunamadı: %w", err)
	}

	var terms []termRow
	for _, t := range b.index.Terms {
		if t.Missing {
			continue
		}
		var m model.TermMeta
		if err := readJSON(filepath.Join(b.root, "data", "terms", t.Slug, "meta.json"), &m); err != nil {
			return fmt.Errorf("%s meta okunamadı: %w", t.Slug, err)
		}
		terms = append(terms, termRow{tref: t, meta: m})
	}

	// branch birikimi: meta.json'dan şube sayıları
	b.aggs = map[string]*branchAgg{}
	for _, tr := range terms {
		for _, br := range tr.meta.Branches {
			a := b.aggs[br.Code]
			if a == nil {
				a = &branchAgg{
					codes:        map[string]struct{}{},
					termSections: map[string]int{},
					levels:       map[string]struct{}{},
				}
				b.aggs[br.Code] = a
			}
			a.termSections[tr.tref.Slug] = br.Sections
			a.total += br.Sections
			for _, lv := range br.Levels {
				a.levels[lv] = struct{}{}
			}
		}
	}

	// search.json'dan ders kodlarını topla
	for _, tr := range terms {
		var rows [][]json.RawMessage
		if err := readJSON(filepath.Join(b.root, "data", "terms", tr.tref.Slug, "search.json"), &rows); err != nil {
			return fmt.Errorf("%s search okunamadı: %w", tr.tref.Slug, err)
		}
		for _, r := range rows {
			if len(r) < 4 {
				continue
			}
			var branch, code string
			json.Unmarshal(r[3], &branch)
			json.Unmarshal(r[1], &code)
			if a := b.aggs[branch]; a != nil && code != "" {
				a.codes[code] = struct{}{}
			}
		}
	}

	// Hoca geçmişi (EN'de atlanır — Cloudflare dosya limiti).
	instrSlugs := map[string]string{}
	if b.l.Code != "en" {
		if err := b.loadInstructors(); err != nil {
			return err
		}
		instrSlugs = b.prepareInstructorProfiles()
	} else {
		b.hmMatch = map[string]*hmEntry{}
		b.instructors = map[string]*histInstr{}
		b.instructorProfiles = map[string]*histInstr{}
	}
	if err := b.loadGradesIndex(); err != nil {
		return err
	}
	b.loadActiveExams()
	if b.l.Code != "en" {
		if err := b.prepareInstructorExtras(); err != nil {
			return err
		}
	}
	// Kontenjan zaman serisi (grafikler için).
	b.loadQuotaSeries()

	// Kurs geçmişini ve son dönem şubelerini yükle.
	if err := b.loadCourseData(terms); err != nil {
		return err
	}

	// Dönem etiketi haritası (her slug → label).
	termLabels := map[string]string{}
	for _, t := range b.index.Terms {
		termLabels[t.Slug] = localizedTermLabel(t.Slug, t.Label, b.l.Code)
	}

	// Ders sayfaları (önce — branş sayfaları bunlara link verir).
	// EN'de üretilmez (Cloudflare 20k dosya limiti); EN branş sayfaları TR
	// ders sayfalarına link verir.
	courseSlugs := make(map[string]string) // code -> slug
	for code := range b.courses {
		courseSlugs[code] = courseSlug(code)
	}
	if b.l.Code != "en" {
		if err := b.loadCourseExtras(); err != nil {
			return err
		}
		sortedCodes := make([]string, 0, len(b.courses))
		keepCourseSlugs := make(map[string]bool, len(b.courses))
		for code := range b.courses {
			sortedCodes = append(sortedCodes, code)
			keepCourseSlugs[courseSlugs[code]] = true
		}
		sort.Strings(sortedCodes)
		if err := runParallel(sortedCodes, func(code string) error {
			return b.writeCoursePage(code, courseSlugs[code], instrSlugs, termLabels)
		}); err != nil {
			return err
		}
		if err := pruneGeneratedPageDirs(filepath.Join(b.outRoot, "ders"), keepCourseSlugs); err != nil {
			return err
		}
	}

	// Hoca sayfaları (yalnızca TR — Cloudflare 20k dosya limiti).
	if b.l.Code != "en" {
		instrSlugList := make([]string, 0, len(b.instructorProfiles))
		keepInstructorSlugs := make(map[string]bool, len(b.instructorProfiles))
		for slug := range b.instructorProfiles {
			instrSlugList = append(instrSlugList, slug)
			keepInstructorSlugs[slug] = true
		}
		sort.Strings(instrSlugList)
		if err := runParallel(instrSlugList, func(slug string) error {
			return b.writeInstructorPage(slug, courseSlugs, termLabels)
		}); err != nil {
			return err
		}
		if err := pruneGeneratedPageDirs(filepath.Join(b.outRoot, "hoca"), keepInstructorSlugs); err != nil {
			return err
		}
		if err := b.writeInstructorIndexPage(); err != nil {
			return err
		}
		if err := b.writeGradesHubPage(courseSlugs); err != nil {
			return err
		}
		if _, err := b.writeRedirectsFile(); err != nil {
			return err
		}
		if err := b.writeHeadersFile(); err != nil {
			return err
		}
	}

	keepTermSlugs := make(map[string]bool, len(terms))
	for _, tr := range terms {
		keepTermSlugs[tr.tref.Slug] = true
		if err := b.writeTermPage(tr); err != nil {
			return err
		}
	}
	if err := pruneGeneratedPageDirs(filepath.Join(b.outRoot, "dersler"), keepTermSlugs); err != nil {
		return err
	}

	brCodes := sortedKeys(b.aggs)
	keepBranchCodes := make(map[string]bool, len(brCodes))
	for _, code := range brCodes {
		keepBranchCodes[code] = true
	}
	if err := runParallel(brCodes, func(code string) error {
		return b.writeBranchPage(code, termLabels, courseSlugs)
	}); err != nil {
		return err
	}
	if err := pruneGeneratedPageDirs(filepath.Join(b.outRoot, "brans"), keepBranchCodes); err != nil {
		return err
	}

	if b.l.Code == "en" {
		if err := b.writeIndexPage(terms); err != nil {
			return err
		}
	}
	// İniş sayfaları ("İTÜ ders planı", "GANO hesaplama" vb.) — çoğu yalnızca
	// TR; EN karşılığı olanlar writeLandingPage içinde kendiliğinden üretilir.
	for _, p := range landingPages {
		if err := b.writeLandingRoute(p); err != nil {
			return err
		}
	}

	// Fakülte/program dizini ("Program/Bölüm Haritası") — docs/data/curriculum/
	// altındaki tüm müfredat dosyalarından türetilir; TR ve EN ikisinde de üretilir.
	faculties, err := loadFacultyDirectory(b.root)
	if err != nil {
		return fmt.Errorf("fakülte dizini okunamadı: %w", err)
	}
	if err := b.writeDirectoryPage(faculties); err != nil {
		return err
	}

	// Eski İngilizce slug'lardan (TR slug'ı /en/ altında kullanan sürüm) yeni
	// İngilizce slug'lara statik yönlendirme — bkz. landingPage.slugEN.
	// GitHub Pages sunucu taraflı 301 desteklemediği için meta refresh
	// kullanılır (bkz. writeRedirectPage).
	if b.l.Code == "en" {
		for _, p := range landingPages {
			if p.titleEN == "" || p.slugEN == "" {
				continue
			}
			if err := b.writeRedirectPage(p.slug, fmt.Sprintf("%s/en/%s/", baseURL, p.slugEN)); err != nil {
				return err
			}
		}
		if err := b.writeRedirectPage(bolumlerSlug, fmt.Sprintf("%s/en/%s/", baseURL, bolumlerSlugEN)); err != nil {
			return err
		}
	}

	if err := b.writeSitemap(terms, brCodes, courseSlugs, instrSlugs); err != nil {
		return err
	}
	if b.l.Code == "tr" {
		return writeDiscoveryFiles(b.root)
	}
	return nil
}

// writeFileIfChanged, hedef dosya zaten aynı içeriğe sahipse disk yazımını atlar.
func writeFileIfChanged(path string, data []byte) error {
	if old, err := os.ReadFile(path); err == nil && bytes.Equal(old, data) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o644)
}

// runParallel, bağımsız öğeleri sınırlı bir işçi havuzuyla (runtime.NumCPU)
// eşzamanlı işler ve ilk hatayı döner.
func runParallel[T any](items []T, fn func(T) error) error {
	if len(items) == 0 {
		return nil
	}
	workers := runtime.NumCPU()
	if workers < 2 {
		workers = 2
	}
	if workers > len(items) {
		workers = len(items)
	}
	jobs := make(chan T, workers*2)
	var (
		wg       sync.WaitGroup
		errMu    sync.Mutex
		firstErr error
	)
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for item := range jobs {
				if err := fn(item); err != nil {
					errMu.Lock()
					if firstErr == nil {
						firstErr = err
					}
					errMu.Unlock()
				}
			}
		}()
	}
	for _, item := range items {
		errMu.Lock()
		failed := firstErr != nil
		errMu.Unlock()
		if failed {
			break
		}
		jobs <- item
	}
	close(jobs)
	wg.Wait()
	return firstErr
}

// pruneGeneratedPageDirs yalnızca tekil üretilmiş sayfa klasörlerini temizler;
// veri setinden kaldırılmış placeholder/bozuk hoca URL'lerinin yayında kalmasını
// önler. Kök dizin veya beklenmeyen dosyalar silinmez.
func pruneGeneratedPageDirs(dir string, keep map[string]bool) error {
	entries, err := os.ReadDir(dir)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() || keep[entry.Name()] {
			continue
		}
		if err := os.RemoveAll(filepath.Join(dir, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}

func (b *Builder) writeTermPage(tr termRow) error {
	prefix := ""
	if b.l.Code == "en" {
		prefix = "/en"
	}
	var bls []branchLink
	for _, br := range tr.meta.Branches {
		bls = append(bls, branchLink{
			Code:     br.Code,
			Levels:   strings.Join(br.Levels, ", "),
			Sections: br.Sections,
			URL:      fmt.Sprintf("%s/brans/%s/", prefix, br.Code),
		})
	}

	canonical := fmt.Sprintf("%s%s/dersler/%s/", baseURL, prefix, tr.tref.Slug)
	termLabel := localizedTermLabel(tr.tref.Slug, tr.tref.Label, b.l.Code)
	title := termLabel + " " + b.l.TermSuffix
	if b.l.Code == "tr" && strings.HasSuffix(tr.tref.Slug, "-yaz") {
		title = termLabel + " · yaz okulu açılan dersler"
	}
	lead := fmt.Sprintf(b.l.TermLeadFmt, termLabel, tr.meta.Courses, tr.meta.Sections, len(tr.meta.Branches))

	jsonld := jsonldScript([]any{
		map[string]any{
			"@context":    "https://schema.org",
			"@type":       "WebPage",
			"url":         canonical,
			"name":        title,
			"description": lead,
			"inLanguage":  b.l.Code,
		},
	})

	content := template.HTML(buildContent(
		fmt.Sprintf(`<nav class="crumb"><a href="/">%s</a> › <span>%s</span></nav>`, template.HTMLEscapeString(b.l.CrumbHome), template.HTMLEscapeString(termLabel)),
		fmt.Sprintf(`<h1>%s</h1>`, template.HTMLEscapeString(termLabel)),
		fmt.Sprintf(`<p class="lead">%s</p>`, template.HTMLEscapeString(lead)),
		fmt.Sprintf(`<p class="cta"><a class="btn" %s>%s</a></p>`, appLinkAttrs(appURL(b.index.CurrentSlug, map[string]string{"term": tr.tref.Slug})), b.l.TermSearchCTA),
		buildStats(b.statsFromMeta(tr.meta)),
		b.liveBadge(tr.meta.Live),
		`<h2>`+b.l.TermBranchHeading+`</h2>`,
		buildBranchLinks(bls, b.l.StatSections),
		fmt.Sprintf(`<p class="data-link">%s <a href="/data/terms/%s/all.csv" rel="nofollow">%s</a> · <a href="/data/terms/%s/search.json" rel="nofollow">%s</a></p>`,
			b.l.TermDataPrefix, tr.tref.Slug, b.l.TermDataCSV, tr.tref.Slug, b.l.TermDataJSON),
	))

	return b.writePage(filepath.Join(b.outRoot, "dersler", tr.tref.Slug, "index.html"),
		title, lead, canonical, fmtDate(tr.tref.ScrapedAt), content, jsonld, false,
		b.translatedDataPageOpts(fmt.Sprintf("/dersler/%s/", tr.tref.Slug)))
}

func (b *Builder) writeBranchPage(code string, termLabels map[string]string, courseSlugs map[string]string) error {
	a := b.aggs[code]
	prefix := ""
	if b.l.Code == "en" {
		prefix = "/en"
	}
	canonical := fmt.Sprintf("%s%s/brans/%s/", baseURL, prefix, code)
	title := fmt.Sprintf(b.l.BranchTitleFmt, code)
	codeCount := len(a.codes)
	termCount := len(a.termSections)
	lead := fmt.Sprintf(b.l.BranchLeadFmt,
		code, codeCount, termCount, a.total)

	// En güncel dönem slug'ı
	var latestSlug string
	{
		type kv struct{ k, v string }
		var pairs []kv
		for s := range a.termSections {
			pairs = append(pairs, kv{k: s, v: term.SortKey(s)})
		}
		sort.Slice(pairs, func(i, j int) bool { return pairs[i].v > pairs[j].v })
		if len(pairs) > 0 {
			latestSlug = pairs[0].k
		}
	}
	if latestSlug == "" {
		latestSlug = b.index.CurrentSlug
	}

	jsonld := jsonldScript([]any{
		map[string]any{
			"@context":    "https://schema.org",
			"@type":       "WebPage",
			"url":         canonical,
			"name":        title,
			"description": lead,
			"inLanguage":  b.l.Code,
		},
	})

	var termRows []string
	{
		var slugs []string
		for s := range a.termSections {
			slugs = append(slugs, s)
		}
		sort.Slice(slugs, func(i, j int) bool {
			return term.SortKey(slugs[i]) > term.SortKey(slugs[j])
		})
		for _, s := range slugs {
			label := termLabels[s]
			if label == "" {
				label = s
			}
			termRows = append(termRows, fmt.Sprintf(
				`<tr><td><a href="/dersler/%s/">%s</a></td><td>%d %s</td></tr>`,
				s, template.HTMLEscapeString(label), a.termSections[s], b.l.StatSections,
			))
		}
	}

	var codeSpans []string
	srt := sortedKeys(a.codes)
	for _, c := range srt {
		if slug, ok := courseSlugs[c]; ok {
			codeSpans = append(codeSpans, fmt.Sprintf(`<a href="/ders/%s/"><code>%s</code></a>`, slug, template.HTMLEscapeString(c)))
		} else {
			codeSpans = append(codeSpans, fmt.Sprintf(`<code>%s</code>`, template.HTMLEscapeString(c)))
		}
	}

	content := template.HTML(buildContent(
		fmt.Sprintf(`<nav class="crumb"><a href="/">%s</a> › <span>%s</span></nav>`, template.HTMLEscapeString(b.l.CrumbHome), template.HTMLEscapeString(code)),
		fmt.Sprintf(`<h1>%s</h1>`, template.HTMLEscapeString(fmt.Sprintf(b.l.BranchH1Fmt, code))),
		fmt.Sprintf(`<p class="lead">%s</p>`, template.HTMLEscapeString(lead)),
		fmt.Sprintf(`<p class="cta"><a class="btn" %s>%s</a></p>`,
			appLinkAttrs(appURL(b.index.CurrentSlug, map[string]string{"term": latestSlug, "branch": code})), b.l.BranchSearchCTA),
		`<dl class="seo-stats">`+
			fmt.Sprintf(`<div><dt>%s</dt><dd>%d</dd></div>`, b.l.BranchCodeHeading, codeCount)+
			fmt.Sprintf(`<div><dt>%s</dt><dd>%d</dd></div>`, b.l.BranchTermCol, termCount)+
			fmt.Sprintf(`<div><dt>%s</dt><dd>%d</dd></div>`, b.l.StatSections, a.total)+
			`</dl>`,
		`<h2>`+b.l.BranchCodeHeading+`</h2>`,
		fmt.Sprintf(`<p class="seo-codes">%s</p>`, strings.Join(codeSpans, " ")),
		`<h2>`+b.l.BranchTermHeading+`</h2>`,
		`<div class="seo-tablewrap"><table class="seo-table"><thead><tr><th>`+b.l.BranchTermCol+`</th><th>`+b.l.BranchSecCol+`</th></tr></thead><tbody>`+
			strings.Join(termRows, "")+
			`</tbody></table></div>`,
	))

	return b.writePage(filepath.Join(b.outRoot, "brans", code, "index.html"),
		title, lead, canonical, fmtDate(b.index.ScrapedAt), content, jsonld, false,
		b.translatedDataPageOpts(fmt.Sprintf("/brans/%s/", code)))
}

// translatedDataPageOpts, veri sayfalarının (dönem, branş) iki dil sürümü
// için ayarları verir. /en/dersler/<dönem>/ ve /en/brans/<KOD>/ TR sürümün
// neredeyse aynısıdır; Google bunları "Tarandı - şu anda dizine eklenmiş
// değil" olarak bırakır. EN sürüm sunulmaya devam eder ama "noindex, follow"
// alır ve sitemap'ten çıkar; iki dil arasında hreflang verilmez (noindex
// sayfaya hreflang kötü sinyaldir). Canonical her iki dilde de sayfanın
// kendisidir. Dil düğmesi karşı dil sürümüne gitmeye devam eder. trPath
// site köküne göre TR yoludur ("/brans/ELK/").
func (b *Builder) translatedDataPageOpts(trPath string) pageOpts {
	if b.l.Code == "en" {
		return pageOpts{NoIndex: true, LangURL: trPath}
	}
	return pageOpts{LangURL: "/en" + trPath}
}

func (b *Builder) writeSitemap(terms []termRow, brCodes []string, courseSlugs map[string]string, instrSlugs map[string]string) error {
	rootDate := dateOf(b.index.ScrapedAt)
	termDates := map[string]string{}
	for _, tr := range terms {
		td := dateOf(tr.tref.ScrapedAt)
		if td == "" {
			td = rootDate
		}
		termDates[tr.tref.Slug] = td
	}

	componentDir := filepath.Join(b.root, "sitemaps")
	if err := os.MkdirAll(componentDir, 0o755); err != nil {
		return err
	}

	// İngilizce sayfalar ayrı URL kümesi olarak tutulur; böylece Search
	// Console'da dil performansı bağımsız izlenebilir. Eski /en/sitemap.xml
	// adresi geriye uyumluluk için aynı içeriği sunmaya devam eder.
	if b.l.Code == "en" {
		// /en/dersler/ ve /en/brans/ noindex'tir (bkz. translatedDataPageOpts);
		// sitemap'e yalnızca dizine girmesi istenen EN sayfalar alınır.
		entries := []sitemapEntry{{Loc: baseURL + "/en/", Lastmod: rootDate}}
		for _, p := range landingPages {
			if p.titleEN == "" {
				continue
			}
			entries = append(entries, sitemapEntry{Loc: fmt.Sprintf("%s/en/%s/", baseURL, p.enSlug()), Lastmod: landingLastmod(p)})
		}
		entries = append(entries, sitemapEntry{Loc: fmt.Sprintf("%s/en/programs/", baseURL), Lastmod: directoryContentUpdated})
		data := renderURLSet(entries)
		if err := writeFileIfChanged(filepath.Join(b.outRoot, "sitemap.xml"), data); err != nil {
			return err
		}
		if err := writeFileIfChanged(filepath.Join(componentDir, "en.xml"), data); err != nil {
			return err
		}
		return writeRootSitemapIndex(b.root, rootDate)
	}

	pages := []sitemapEntry{{Loc: baseURL + "/", Lastmod: rootDate}}
	for _, p := range landingPages {
		pages = append(pages, sitemapEntry{
			Loc:     fmt.Sprintf("%s/%s/", baseURL, p.slug),
			Lastmod: b.landingSitemapLastmod(p),
		})
	}
	pages = append(pages, sitemapEntry{Loc: fmt.Sprintf("%s/bolumler/", baseURL), Lastmod: directoryContentUpdated})
	hubDate := dateOf(b.index.ScrapedAt)
	if hubDate == "" {
		hubDate = rootDate
	}
	pages = append(pages, sitemapEntry{Loc: baseURL + "/" + gradesHubSlug + "/", Lastmod: hubDate})
	if err := writeSitemapComponent(componentDir, "pages.xml", pages); err != nil {
		return err
	}

	termEntries := make([]sitemapEntry, 0, len(terms))
	for _, tr := range terms {
		termEntries = append(termEntries, sitemapEntry{Loc: fmt.Sprintf("%s/dersler/%s/", baseURL, tr.tref.Slug), Lastmod: termDates[tr.tref.Slug]})
	}
	if err := writeSitemapComponent(componentDir, "terms.xml", termEntries); err != nil {
		return err
	}

	branchEntries := make([]sitemapEntry, 0, len(brCodes))
	for _, code := range brCodes {
		branchEntries = append(branchEntries, sitemapEntry{Loc: fmt.Sprintf("%s/brans/%s/", baseURL, code), Lastmod: latestBranchDate(b.aggs[code], termDates, rootDate)})
	}
	if err := writeSitemapComponent(componentDir, "branches.xml", branchEntries); err != nil {
		return err
	}

	codes := make([]string, 0, len(courseSlugs))
	for code := range courseSlugs {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	courseEntries := make([]sitemapEntry, 0, len(codes))
	for _, code := range codes {
		if isPlaceholderCourseCode(code) {
			continue
		}
		courseEntries = append(courseEntries, sitemapEntry{
			Loc:     fmt.Sprintf("%s/ders/%s/", baseURL, courseSlugs[code]),
			Lastmod: b.pageLastmod(fmt.Sprintf("%s/ders/%s/", baseURL, courseSlugs[code]), latestCourseDate(b.courses[code], termDates, rootDate)),
		})
	}
	if err := writeSitemapComponent(componentDir, "courses.xml", courseEntries); err != nil {
		return err
	}

	slugs := make([]string, 0, len(b.instructorProfiles))
	for slug := range b.instructorProfiles {
		slugs = append(slugs, slug)
	}
	sort.Strings(slugs)
	instructorEntries := make([]sitemapEntry, 0, len(slugs)+1)
	if len(slugs) > 0 {
		instructorEntries = append(instructorEntries, sitemapEntry{Loc: baseURL + "/hoca/", Lastmod: rootDate})
	}
	for _, slug := range slugs {
		instructorEntries = append(instructorEntries, sitemapEntry{
			Loc:     fmt.Sprintf("%s/hoca/%s/", baseURL, slug),
			Lastmod: b.pageLastmod(fmt.Sprintf("%s/hoca/%s/", baseURL, slug), latestInstructorDate(b.instructorProfiles[slug], termDates, rootDate)),
		})
	}
	if err := writeSitemapComponent(componentDir, "instructors.xml", instructorEntries); err != nil {
		return err
	}

	return writeRootSitemapIndex(b.root, rootDate)
}

type sitemapEntry struct {
	Loc     string
	Lastmod string
}

func renderURLSet(entries []sitemapEntry) []byte {
	var out strings.Builder
	out.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	out.WriteString(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` + "\n")
	for _, entry := range entries {
		sitemapURL(&out, entry.Loc, entry.Lastmod, "", "")
	}
	out.WriteString("</urlset>\n")
	return []byte(out.String())
}

func writeSitemapComponent(dir, name string, entries []sitemapEntry) error {
	return writeFileIfChanged(filepath.Join(dir, name), renderURLSet(entries))
}

func writeRootSitemapIndex(root, fallbackDate string) error {
	type component struct {
		file string
		url  string
	}
	components := []component{
		{"pages.xml", baseURL + "/sitemaps/pages.xml"},
		{"terms.xml", baseURL + "/sitemaps/terms.xml"},
		{"branches.xml", baseURL + "/sitemaps/branches.xml"},
		{"courses.xml", baseURL + "/sitemaps/courses.xml"},
		{"instructors.xml", baseURL + "/sitemaps/instructors.xml"},
		{"en.xml", baseURL + "/sitemaps/en.xml"},
	}
	var out strings.Builder
	out.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	out.WriteString(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` + "\n")
	for _, c := range components {
		if _, err := os.Stat(filepath.Join(root, "sitemaps", c.file)); err != nil {
			continue
		}
		out.WriteString("  <sitemap>\n")
		fmt.Fprintf(&out, "    <loc>%s</loc>\n", escapeXML(c.url))
		if lm := componentLastmod(filepath.Join(root, "sitemaps", c.file), fallbackDate); lm != "" {
			fmt.Fprintf(&out, "    <lastmod>%s</lastmod>\n", lm)
		}
		out.WriteString("  </sitemap>\n")
	}
	out.WriteString("</sitemapindex>\n")
	return writeFileIfChanged(filepath.Join(root, "sitemap.xml"), []byte(out.String()))
}

// writeDiscoveryFiles, tarayıcı ve yapay zekâ istemcilerine yalnızca
// canonical, kalıcı sayfaları bildirir. SPA hash rotaları sitemap'e
// sokulmaz; bunlara niyet sayfalarındaki doğrudan CTA'lar aracılık eder.
func writeDiscoveryFiles(root string) error {
	robots := "User-agent: *\nAllow: /\n\nSitemap: " + baseURL + "/sitemap.xml\n"
	if err := writeFileIfChanged(filepath.Join(root, "robots.txt"), []byte(robots)); err != nil {
		return err
	}
	llms := `# İTÜ Ders Arşivi

> İstanbul Teknik Üniversitesi dersleri için bağımsız, açık kaynaklı arşiv ve planlama araçları. Resmî kayıt kararları için OBS verisi esas alınmalıdır.

## Temel araçlar
- [Güncel ders programı](` + baseURL + `/ders-programi/): Açık şube, CRN, hoca, saat ve kontenjan araması.
- [Ders programı oluştur](` + baseURL + `/ders-programi-olustur/): Şubelerden haftalık program ve çakışma kontrolü.
- [GPA ve GANO hesapla](` + baseURL + `/gano-hesaplama/): Ders kredileri ve harf notlarıyla dönem/genel ortalama hesabı.
- [Ders planı](` + baseURL + `/ders-plani/): Program müfredatı, zorunlu/seçmeli dersler, kredi ve AKTS.
- [Önşart haritası](` + baseURL + `/onsart-haritasi/): Program dersleri arasındaki önşart bağlantıları.

## Arşiv
- [Geçmiş dönem dersleri](` + baseURL + `/ders-arsivi/): 2016'dan bugüne ders, şube, hoca, kontenjan ve not dağılımı geçmişi.
- [Dönem sayfaları](` + baseURL + `/sitemaps/terms.xml): Arşivlenen dönemlerin canonical URL listesi.
- [Not dağılımı](` + baseURL + `/not-dagilimi/): OBS'de açıklanan harf notu dağılımı olan derslerin dizini.
- [Hocalar](` + baseURL + `/hoca/): Ders programında adı geçen öğretim üyelerinin dizini.
- [Ders sayfaları](` + baseURL + `/sitemaps/courses.xml): Ders kodu bazında geçmiş ve son dönem bilgileri.
- [Hoca sayfaları](` + baseURL + `/sitemaps/instructors.xml): Öğretim üyesi bazında verilen derslerin dönem geçmişi.

## Veri erişimi
- [Dönem ve veri dizini](` + baseURL + `/data/index.json)
- [XML sitemap index](` + baseURL + `/sitemap.xml)
`
	return writeFileIfChanged(filepath.Join(root, "llms.txt"), []byte(llms))
}

func latestBranchDate(a *branchAgg, dates map[string]string, fallback string) string {
	if a == nil {
		return fallback
	}
	return latestTermDateFromSet(a.termSections, dates, fallback)
}

func latestCourseDate(course *histCourse, dates map[string]string, fallback string) string {
	if course == nil {
		return fallback
	}
	terms := map[string]int{}
	for _, row := range course.Rows {
		terms[row.Term] = 1
	}
	return latestTermDateFromSet(terms, dates, fallback)
}

func latestInstructorDate(profile *histInstr, dates map[string]string, fallback string) string {
	if profile == nil {
		return fallback
	}
	terms := map[string]int{}
	for _, row := range profile.Rows {
		terms[row.Term] = 1
	}
	return latestTermDateFromSet(terms, dates, fallback)
}

func latestTermDateFromSet[T any](terms map[string]T, dates map[string]string, fallback string) string {
	latestSlug := ""
	for slug := range terms {
		if latestSlug == "" || term.SortKey(slug) > term.SortKey(latestSlug) {
			latestSlug = slug
		}
	}
	if date := dates[latestSlug]; date != "" {
		return date
	}
	return fallback
}

func sitemapURL(w *strings.Builder, loc, lastmod, changefreq, priority string) {
	w.WriteString("  <url>\n")
	fmt.Fprintf(w, "    <loc>%s</loc>\n", escapeXML(loc))
	if lastmod != "" {
		fmt.Fprintf(w, "    <lastmod>%s</lastmod>\n", lastmod)
	}
	if changefreq != "" {
		fmt.Fprintf(w, "    <changefreq>%s</changefreq>\n", changefreq)
	}
	if priority != "" {
		fmt.Fprintf(w, "    <priority>%s</priority>\n", priority)
	}
	w.WriteString("  </url>\n")
}

func escapeXML(s string) string {
	s = strings.ReplaceAll(s, "&", "&amp;")
	s = strings.ReplaceAll(s, "<", "&lt;")
	s = strings.ReplaceAll(s, ">", "&gt;")
	s = strings.ReplaceAll(s, "\"", "&quot;")
	s = strings.ReplaceAll(s, "'", "&apos;")
	return s
}

var pageTmpl = template.Must(template.New("page").Parse(`<!doctype html>
<html lang="{{.Lang.Code}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="#f4f6f4">
<script>(function(){try{var t=localStorage.getItem('itu-theme')==='dark'?'dark':'sade';document.documentElement.setAttribute('data-theme',t);var m=document.querySelector('meta[name=theme-color]');if(m)m.setAttribute('content',t==='dark'?'#0a0a0a':'#f4f6f4')}catch(e){}})()</script>
<title>{{.FullTitle}}</title>
<meta name="description" content="{{.Description}}">
<link rel="canonical" href="{{.Canonical}}">
{{range .Alternates}}<link rel="alternate" hreflang="{{.Lang}}" href="{{.URL}}">
{{end}}
<meta name="robots" content="{{.Robots}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{{.Lang.SiteTitle}}">
<meta property="og:title" content="{{.FullTitle}}">
<meta property="og:description" content="{{.Description}}">
<meta property="og:url" content="{{.Canonical}}">
<meta property="og:image" content="https://itu-ders.com/social-card-v2.png">
<meta property="og:locale" content="{{if eq .Lang.Code "en"}}en_US{{else}}tr_TR{{end}}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{{.FullTitle}}">
<meta name="twitter:description" content="{{.Description}}">
<meta name="twitter:image" content="https://itu-ders.com/social-card-v2.png">
<link rel="stylesheet" href="{{.StyleURL}}">
<link rel="icon" href="/favicon.png" type="image/png">
<script src="{{.StaticJSURL}}" defer></script>
{{range .Scripts}}<script src="/assets/{{.Src}}?v={{.V}}" defer></script>
{{end}}
{{.JSONLD}}
</head>
<body class="{{.BodyClass}}">
<a class="skip-link" href="#icerik">{{.Lang.SkipToContent}}</a>
<div class="scanlines" aria-hidden="true"></div>
<header class="masthead masthead-refined">
 <div class="wrap">
  <div class="mast-top">
   <a class="brand brand-home" href="{{.Shell.Home}}" aria-label="{{.Shell.HomeLabel}}">
    <span class="prompt">root@itu</span><span class="path">:~/arsiv</span><span class="caret">$</span>
    <picture><source srcset="/itü_ari.webp" type="image/webp"><img class="brand-logo" src="/itü_ari.png" alt="" width="32" height="31"></picture>
    <picture class="brand-wordmark"><source srcset="/itu-ders-logo.webp" type="image/webp"><img src="/itu-ders-logo.png" alt="itu-ders" width="313" height="80"></picture>
    <span class="brand-title" translate="no">{{.Shell.Brand}}</span>
   </a>
   <div class="mast-controls">
    <div class="theme-pick" role="group" aria-label="{{.Shell.ThemeGroup}}">
     <button type="button" class="theme-btn" data-theme="sade" aria-pressed="true" aria-label="{{.Shell.ThemeLight}}" title="{{.Shell.ThemeLight}}"><span class="theme-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg></span><span class="theme-name">{{.Shell.ThemeLightShort}}</span></button>
     <button type="button" class="theme-btn" data-theme="dark" aria-pressed="false" aria-label="{{.Shell.ThemeDark}}" title="{{.Shell.ThemeDark}}"><span class="theme-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg></span><span class="theme-name">{{.Shell.ThemeDarkShort}}</span></button>
    </div>
    <a id="lang-btn" class="btn-ghost" href="{{.Shell.LangURL}}" data-lang="{{.Shell.LangTo}}" title="Dil / Language">TR/EN</a>
   </div>
  </div>
  <p class="tagline"><span class="tagline-sade">{{.Shell.Tagline}}</span></p>
 </div>
</header>
<h2 class="sr-only">{{.Shell.NavLabel}}</h2>
<nav class="tabs app-tabs wrap" aria-label="{{.Shell.NavLabel}}">
{{range .Shell.Nav}}{{if .Sep}} <span class="tabs-sep" aria-hidden="true"></span>
{{else}} <a href="{{.URL}}"{{if .Secondary}} class="tab-secondary"{{end}}{{if .Current}} aria-current="true"{{end}}>{{.Label}}</a>
{{end}}{{end}}</nav>
<main class="wrap" id="icerik">
{{.Content}}
</main>
<footer class="wrap">
 <nav class="foot-tools" aria-label="{{.Lang.FootToolsHead}}"><span class="foot-tools-head">{{.Lang.FootToolsHead}}</span>
{{range .Lang.FootTools}}  <a href="{{.Href}}">{{.Label}}</a>
{{end}} </nav>
 <span>{{.Lang.FootScanned}} {{.Scraped}}</span> · <a href="{{.Shell.Home}}">{{.Lang.FootLive}}</a> · <a href="/sitemap.xml">{{.Lang.FootSitemap}}</a>
</footer>
</body>
</html>`))

type navLink struct{ Href, Label string }

// fullTitle, sayfa başlığına marka sonekini yalnızca toplam uzunluk arama
// sonucunda kesilmeyecek kadar kısaysa ekler (~65 karakter). Uzun başlıklarda
// sorgu terimleri marka adına yer açmak için kesilmesin diye sonek düşer.
func fullTitle(title, site string) string {
	full := title + " | " + site
	if utf8.RuneCountInString(full) <= 65 {
		return full
	}
	return title
}

// canonicalPath, canonical URL'nin site köküne göre yolunu döner ("/hoca/").
func canonicalPath(canonical string) string {
	if p := strings.TrimPrefix(canonical, baseURL); p != canonical && p != "" {
		return p
	}
	return "/"
}

type pageData struct {
	Title, FullTitle, Description, Canonical, Path, Scraped string
	Robots                                                  string // robots meta içeriği (pageData doldurur)
	Alternates                                              []alternateLink
	AssetV                                                  string // asset önbellek kırma (?v=) — dosya sürümü yoksa yedek
	StyleURL, StaticJSURL                                   string // css/static.css / static-page.js dosya başı sürümlü adresleri
	Content                                                 template.HTML
	JSONLD                                                  template.HTML
	Lang                                                    lang
	Shell                                                   shellData
	BodyClass                                               string
	Scripts                                                 []pageScript // sayfaya özgü ek asset betikleri (defer)
}

// pageScript, /assets/ altındaki sürümlü bir betik bağlantısı.
type pageScript struct{ Src, V string }

// pageOpts, writePage / writePageCrossSlug'a verilen isteğe bağlı sayfa
// ayarları. Hepsi boş bırakılabilir.
type pageOpts struct {
	// Tab, başlıktaki sekme satırında etkin gösterilecek uygulama sekmesi
	// ("dersler", "dersplanim", "onsart", "sinavlar", "takvim", "program",
	// "gecmis", "donemler", "hakkinda"). Boşsa canonical yoldan türetilir
	// (bkz. tabForPath); "-" hiçbir sekmeyi etkin göstermez.
	Tab string
	// Scripts, assets köküne göre yolu verilen ek betikler ("landing.js").
	// ?v= sürümü assetVersion'dan gelir; -assets-only yamaları da bunları görür.
	Scripts []string
	// BodyClass, <body>'ye eklenen ek sınıflar ("lp-page").
	BodyClass string
	// NoIndex, sayfaya "noindex, follow" robots meta'sı verir. Sayfa sunulur,
	// bağlantıları izlenir ama dizine girmez; sitemap'e ve hreflang
	// kümelerine de alınmaz (bkz. translatedDataPageOpts).
	NoIndex bool
	// LangURL, dil düğmesinin hedefini açıkça verir. hreflang alternatifi
	// olmayan ama karşı dilde sürümü bulunan sayfalar içindir.
	LangURL string
}

func mergeOpts(opts []pageOpts) pageOpts {
	var o pageOpts
	for _, x := range opts {
		if x.Tab != "" {
			o.Tab = x.Tab
		}
		o.Scripts = append(o.Scripts, x.Scripts...)
		if x.BodyClass != "" {
			o.BodyClass = strings.TrimSpace(o.BodyClass + " " + x.BodyClass)
		}
		if x.NoIndex {
			o.NoIndex = true
		}
		if x.LangURL != "" {
			o.LangURL = x.LangURL
		}
	}
	return o
}

// shellData, statik sayfa kabuğunun (uygulamayla aynı masthead + sekme
// çubuğu) dile ve sayfaya bağlı metinleri.
type shellData struct {
	Home, HomeLabel, Brand, Tagline, NavLabel string
	ThemeGroup, ThemeLight, ThemeDark         string
	ThemeLightShort, ThemeDarkShort           string
	LangURL, LangTo                           string
	Nav                                       []navItem
}

type navItem struct {
	URL, Label string
	Current    bool
	Secondary  bool // ikincil sekme (Geçmiş, Dönemler, Hakkında)
	Sep        bool // birincil ve ikincil sekmeler arasındaki ince ayraç
}

// appTabsTR/EN, uygulamanın sekme satırıyla aynı sıra ve adlar (docs/index.html,
// assets-src/i18n/*.js tab* anahtarları). Boş anahtar ayracı gösterir.
var appTabsTR = [][2]string{
	{"dersler", "Dersler"}, {"dersplanim", "Müfredat ve GPA"}, {"onsart", "Önşart Haritası"},
	{"sinavlar", "Sınavlar"}, {"takvim", "Akademik Takvim"}, {"program", "Haftalık Program"},
	{"", ""}, {"gecmis", "Geçmiş"}, {"donemler", "Dönemler"}, {"hakkinda", "Hakkında"},
}

var appTabsEN = [][2]string{
	{"dersler", "Courses"}, {"dersplanim", "Curriculum & GPA"}, {"onsart", "Prerequisites"},
	{"sinavlar", "Exams"}, {"takvim", "Calendar"}, {"program", "Weekly Schedule"},
	{"", ""}, {"gecmis", "History"}, {"donemler", "Terms"}, {"hakkinda", "About"},
}

// tabForPath, statik sayfanın hangi uygulama sekmesinin altında durduğunu
// canonical yolundan çıkarır. İniş sayfaları kendi sekmesini landingPage.tab
// ile açıkça verir; bu eşleme diğer üretilen sayfalar içindir.
func tabForPath(path string) string {
	path = strings.TrimPrefix(path, "/en")
	switch {
	case strings.HasPrefix(path, "/ders/"), strings.HasPrefix(path, "/brans/"):
		return "dersler"
	case strings.HasPrefix(path, "/dersler/"):
		return "donemler"
	case strings.HasPrefix(path, "/hoca/"), strings.HasPrefix(path, "/not-dagilimi/"):
		return "gecmis"
	case strings.HasPrefix(path, "/bolumler/"), strings.HasPrefix(path, "/programs/"):
		return "dersplanim"
	}
	return ""
}

// bodyClass: hoca ve ders sayfaları onaylı hoca-sayfası tasarımının
// (ip-*) token setini kullanır; diğer statik sayfalar yalnızca kabuğu paylaşır.
func bodyClass(canonical string) string {
	if strings.HasPrefix(canonical, baseURL+"/hoca/") || strings.HasPrefix(canonical, baseURL+"/ders/") {
		return "seo-page ip-page"
	}
	return "seo-page"
}

// shell, uygulamanın başlığını statik sayfaya taşır. Dil düğmesi bir
// bağlantıdır: karşı dil sürümü varsa oraya, yoksa uygulamanın o diline gider
// (JS olmadan da çalışır).
func (b *Builder) shell(canonical string, alternates []alternateLink, tab string) shellData {
	en := b.l.Code == "en"
	sh := shellData{
		Home: "/#dersler", HomeLabel: "Dersler ana sayfasına git", Brand: "DERS\u00a0ARŞİVİ",
		Tagline: "İTÜ derslerini, kontenjanları ve geçmiş dönemleri ara.", NavLabel: "Bölümler",
		ThemeGroup: "Görünüm teması", ThemeLight: "Sade (varsayılan)", ThemeDark: "Fosfor (koyu)",
		ThemeLightShort: "Açık", ThemeDarkShort: "Koyu",
		LangURL: "/?lang=en#dersler", LangTo: "en",
	}
	q := ""
	if en {
		q = "?lang=en"
		sh = shellData{
			Home: "/?lang=en#dersler", HomeLabel: "Go to the courses home page", Brand: "COURSE\u00a0ARCHIVE",
			Tagline: "Search ITU courses, capacity, and past terms.", NavLabel: "Sections",
			ThemeGroup: "Theme", ThemeLight: "Light (default)", ThemeDark: "Phosphor (dark)",
			ThemeLightShort: "Light", ThemeDarkShort: "Dark",
			LangURL: "/?lang=tr#dersler", LangTo: "tr",
		}
	}
	for _, a := range alternates {
		if a.Lang == sh.LangTo {
			sh.LangURL = strings.TrimPrefix(a.URL, baseURL)
		}
	}
	if tab == "" {
		tab = tabForPath(canonicalPath(canonical))
	}
	items := appTabsTR
	if en {
		items = appTabsEN
	}
	secondary := false
	for _, it := range items {
		if it[0] == "" {
			sh.Nav = append(sh.Nav, navItem{Sep: true})
			secondary = true
			continue
		}
		sh.Nav = append(sh.Nav, navItem{URL: "/" + q + "#" + it[0], Label: it[1], Current: it[0] == tab, Secondary: secondary})
	}
	return sh
}

// pageData, ortak alanları doldurulmuş sayfa verisine kabuk, gövde sınıfı ve
// ek betikleri ekler.
func (b *Builder) pageData(d pageData, o pageOpts) pageData {
	tab := o.Tab
	if tab == "-" {
		tab = "\x00" // hiçbir sekmeyle eşleşmez
	}
	d.Shell = b.shell(d.Canonical, d.Alternates, tab)
	if o.LangURL != "" {
		d.Shell.LangURL = o.LangURL
	}
	d.Robots = "index, follow"
	if o.NoIndex {
		d.Robots = "noindex, follow"
	}
	d.BodyClass = strings.TrimSpace(bodyClass(d.Canonical) + " " + o.BodyClass)
	seen := map[string]bool{}
	for _, src := range o.Scripts {
		if seen[src] {
			continue
		}
		seen[src] = true
		d.Scripts = append(d.Scripts, pageScript{Src: src, V: b.assetVersion(src)})
	}
	return d
}

type alternateLink struct {
	Lang string
	URL  string
}

// writeIndexPage, dil bazlı statik ana sayfa üretir (/en/).
func (b *Builder) writeIndexPage(terms []termRow) error {
	prefix := ""
	if b.l.Code == "en" {
		prefix = "en/"
	}
	canonical := baseURL + "/" + prefix
	title := "Ders Arşivi"
	if b.l.Code == "en" {
		title = "Course Archive"
	}
	desc := b.l.SiteTagline

	var recent []string
	for i, tr := range terms {
		if i >= 10 {
			break
		}
		recent = append(recent, fmt.Sprintf(
			`<li><a href="/%sdersler/%s/">%s</a> · %d %s</li>`,
			prefix, tr.tref.Slug, template.HTMLEscapeString(tr.tref.Label),
			tr.meta.Sections, b.l.StatSections,
		))
	}

	content := template.HTML(buildContent(
		fmt.Sprintf(`<h1>%s</h1>`, template.HTMLEscapeString(title)),
		fmt.Sprintf(`<p class="lead">%s</p>`, template.HTMLEscapeString(desc)),
		`<p class="cta"><a class="btn" href="/`+prefix+`">`+b.l.FootLive+`</a></p>`,
		`<h2>`+b.l.TermBranchHeading+`</h2>`,
		`<ul class="seo-branchlist">`+strings.Join(recent, "")+`</ul>`,
	))

	jsonld := jsonldScript([]any{map[string]any{
		"@context": "https://schema.org", "@type": "WebSite",
		"url": canonical, "name": title, "description": desc,
	}})

	return b.writePage(filepath.Join(b.outRoot, "index.html"),
		title, desc, canonical, fmtDate(b.index.ScrapedAt), content, jsonld, true)
}

func (b *Builder) writePage(path, title, desc, canonical, scraped string, content, jsonld template.HTML, alt bool, opts ...pageOpts) error {
	// Her yerelleştirilmiş sayfa kendisini, karşı dil sürümünü ve varsayılan
	// Türkçe sürümü bildirir. Karşılıklılık Google'ın hreflang kümesini geçerli
	// kabul edebilmesi için gereklidir.
	var alternates []alternateLink
	if alt {
		trURL := canonical
		enURL := canonical
		if b.l.Code == "tr" {
			enURL = strings.Replace(canonical, baseURL, baseURL+"/en", 1)
		} else {
			trURL = strings.Replace(canonical, baseURL+"/en", baseURL, 1)
		}
		alternates = []alternateLink{
			{Lang: "tr", URL: trURL},
			{Lang: "en", URL: enURL},
			{Lang: "x-default", URL: trURL},
		}
	}
	return b.renderPage(path, b.pageData(pageData{
		Title: title, Description: desc, Canonical: canonical,
		Scraped: scraped, Content: content, JSONLD: jsonld,
		Alternates: alternates, AssetV: b.version, Lang: b.l,
	}, mergeOpts(opts)))
}

// writePageCrossSlug, writePage'in hreflang türetmesini (canonical'dan basit
// /en/ önek değişimiyle karşı dili bulma) atlar: TR ve EN sürümü FARKLI
// slug kullanan sayfalar (bkz. landingPage.enSlug) için iki dilin URL'sini
// açıkça alır.
func (b *Builder) writePageCrossSlug(path, title, desc, canonical, trURL, enURL, scraped string, content, jsonld template.HTML, opts ...pageOpts) error {
	alternates := []alternateLink{
		{Lang: "tr", URL: trURL},
		{Lang: "en", URL: enURL},
		{Lang: "x-default", URL: trURL},
	}
	return b.renderPage(path, b.pageData(pageData{
		Title: title, Description: desc, Canonical: canonical,
		Scraped: scraped, Content: content, JSONLD: jsonld,
		Alternates: alternates, AssetV: b.version, Lang: b.l,
	}, mergeOpts(opts)))
}

// writeRedirectPage, statik barındırmada (GitHub Pages, sunucu taraflı 301
// yok) bir slug değişikliğinden sonra eski URL'yi yeniye taşır: meta refresh
// + canonical + noindex. 301 kadar güçlü bir sinyal değildir ama statik
// sitede elde en iyi seçenek budur; eski sayfa Google'da kalırsa arayan
// kullanıcı en azından doğru içeriğe yönlenir.
func (b *Builder) writeRedirectPage(oldSlug, newURL string) error {
	path := filepath.Join(b.outRoot, oldSlug, "index.html")
	html := `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=` + newURL + `">
<link rel="canonical" href="` + newURL + `">
<meta name="robots" content="noindex">
<title>Redirecting…</title></head>
<body><p>This page has moved to <a href="` + newURL + `">` + newURL + `</a>.</p></body></html>
`
	return writeFileIfChanged(path, []byte(html))
}

// --- iniş sayfaları (araç/bilgi sayfaları) ---
// "İTÜ ders planı", "GANO hesaplama" gibi Türkçe arama sorgularına karşılık gelen
// elle yazılmış içerik sayfaları. CTA ile SPA özelliğine (/#dersplanim vb.) bağlanır.
// Yalnızca TR üretilir (alt=false — hreflang yok). Bu tarih landing-page
// metni veya bilgi mimarisi gerçekten değiştiğinde elle ilerletilir; veri
// taraması her çalıştığında sahte bir lastmod üretmez.
const landingContentUpdated = "2026-08-23"

type landingPage struct {
	slug        string
	slugEN      string // İngilizce sürüm farklı (İngilizce) bir slug kullanıyorsa; boşsa slug ile aynı kalır.
	title       string
	description string
	h1          string
	body        []string // düz paragraf metinleri (<p> ile sarılır)
	primary     landingAction
	secondary   []landingAction
	queries     []string // Bu URL'nin sahip olduğu ana arama niyetleri; kanibalizasyon denetiminde kullanılır.
	features    []string // Yalnızca gerçekte var olan, WebApplication ve sayfa içeriğinde ortak kullanılan yetenekler.

	// EN alanları boşsa (titleEN == "") bu sayfanın İngilizce karşılığı
	// üretilmez — çoğu iniş sayfası hâlâ yalnızca TR.
	titleEN       string
	descriptionEN string
	h1EN          string
	bodyEN        []string
	primaryEN     landingAction
	secondaryEN   []landingAction
	featuresEN    []string

	// tab, başlıktaki sekme satırında etkin gösterilen uygulama sekmesi
	// (pageOpts.Tab); boşsa hiçbiri.
	tab string
}

// enSlug, İngilizce sürümün URL'sinde kullanılacak slug'ı döner: slugEN
// verilmişse onu, yoksa (TR ile aynı slug) slug'ı kullanır.
func (p landingPage) enSlug() string {
	if p.slugEN != "" {
		return p.slugEN
	}
	return p.slug
}

type landingAction struct {
	href   string // SPA görünümü: /#dersplanim, /#program, ...
	label  string
	detail string
}

var landingActionDetails = map[string]string{
	"/#dersler":                        "Açık şubeleri ders kodu, ad, CRN veya öğretim üyesiyle ara.",
	"/#gecmis":                         "2016'dan bugüne açılan dersleri ve dersi veren hocaları bul.",
	"/#dersplanim":                     "Müfredatını seç, harf notlarını gir ve kredi ağırlıklı ortalamanı gör.",
	"/#onsart":                         "Programını seç; derslerin zorunlu ve alternatif önşart bağlantılarını izle.",
	"/#sinavlar":                       "Yayımlanan final tarihlerini ara ve aynı saate gelen sınavları karşılaştır.",
	"/#takvim":                         "Kayıt, ders, sınav ve tatil tarihlerini takvim türüne göre filtrele.",
	"/#donemler":                       "Arşivlenen bütün Güz, Bahar ve Yaz dönemlerini tek listede gör.",
	"/#program":                        "Şubeleri haftalık çizelgeye ekle; çakışmaları, kredi ve AKTS toplamını gör.",
	"/ders-plani/":                     "Müfredatı, zorunlu ve seçmeli dersleri yarıyıl yarıyıl incele.",
	"/gano-hesaplama/":                 "Harf notlarını ve kredilerini kullanarak dönem ortalaması ile GANO'nu hesapla.",
	"/not-ortalamasi/":                 "Harf notu katsayılarını ve hangi notların ortalamaya katıldığını gör.",
	"/ders-programi/":                  "Güncel dersleri, şubeleri, CRN'leri, saatleri ve kontenjanları ara.",
	"/ders-programi-olustur/":          "Seçtiğin şubelerle haftalık program kur ve takvime aktar.",
	"/sinav-programi/":                 "Final tarihlerini ara ve seçtiğin derslerin sınav çakışmalarını kontrol et.",
	"/kontenjan/":                      "Şubelerin kontenjan, yazılan ve geçmiş doluluk bilgilerini incele.",
	"/onsart-haritasi/":                "Bölüm derslerinin birbirine hangi önşartlarla bağlandığını gör.",
	"/ders-secimi/":                    "Ders aramadan OBS kaydına kadar izlenecek dört adımı birlikte gör.",
	"/akademik-takvim/":                "Kayıt, ders ve sınav tarihlerini tek kronolojik listede takip et.",
	"/ders-kaydi-nasil-yapilir/":       "Hazırlıktan kayıt anına kadar resmî ders kayıt sürecini adım adım gör.",
	"/ders-programi-nasil-hazirlanir/": "Ders planından çakışmasız haftalık programa giden yolu adım adım izle.",
	"/terimler-sozlugu/":               "CRN, ÖBS, SİS, Ninova gibi kısaltmaların ne anlama geldiğini gör.",
}

var landingPages = []landingPage{
	{
		slug: "ders-plani", tab: "dersplanim", title: "İTÜ Ders Planı ve Müfredat",
		description: "İTÜ ders planında bölüm müfredatını yarıyıl yarıyıl incele; zorunlu ve seçmeli dersleri, kredi ve AKTS toplamlarını birlikte gör.",
		h1:          "İTÜ ders planı ve müfredat planlama",
		queries:     []string{"İTÜ ders planı", "İTÜ müfredat"},
		features:    []string{"Programı yarıyıl bazında gösterir", "Zorunlu ve seçmeli dersleri ayırır", "Kredi ve AKTS toplamlarını hesaplar"},
		body: []string{
			"İTÜ Ders Arşivi'nde seçtiğin programın dönem dönem ders planını açabilir, derslerin bu dönem açık olup olmadığını görebilirsin. Ders Planım görünümü, derslere not girip GANO ve dönem ortalamalarını anında hesaplar.",
			"Planı aç, seçmeli slotlarda dersi seç, notlarını gir · hepsi tarayıcında saklanır, hiçbir veri sunucuya gitmez.",
		},
		primary:   landingAction{href: "/#dersplanim", label: "Ders Planım'ı aç", detail: "Programını seç; dönem derslerini, kredilerini ve açık şubeleri birlikte gör."},
		secondary: []landingAction{{href: "/gano-hesaplama/", label: "GPA / GANO hesapla"}, {href: "/ders-programi-olustur/", label: "Haftalık program oluştur"}, {href: "/onsart-haritasi/", label: "Önşart haritasını aç"}},
	},
	{
		slug: "gano-hesaplama", tab: "dersplanim", slugEN: "gpa-calculator", title: "İTÜ GPA Hesaplama ve GANO Hesaplayıcı",
		description: "İTÜ GPA hesaplama: ders kredilerini ve harf notlarını gir, dönem ortalamanı ve GANO'nu birlikte gör. Transkript PDF'i yalnızca tarayıcında okunur.",
		h1:          "İTÜ GPA ve GANO hesaplama",
		queries:     []string{"İTÜ ortalama hesapla", "İTÜ GPA hesapla", "İTÜ GANO hesapla", "İTÜ transkript PDF yükle"},
		features:    []string{"Harf notlarını kredi ağırlıklı hesaplar", "Dönem ortalaması ile GANO'yu ayrı gösterir", "OBS transkript metnini yapıştırarak veya PDF yükleyerek notları tarayıcıda aktarır"},
		body: []string{
			"GANO, İTÜ'nün 4.00 ölçeğindeki genel ağırlıklı not ortalamandır. Her harf notu bir katsayı taşır: AA 4.00, BA+ 3.75, BA 3.50, BB+ 3.25, BB 3.00, CB+ 2.75, CB 2.50, CC+ 2.25, CC 2.00, DC+ 1.75, DC 1.50, DD+ 1.25, DD 1.00; FF ve VF 0.00.",
			"Ders Planım görünümünde notlarını ders ders gir; GANO'n ve her yarıyılın ortalaması otomatik hesaplansın. Transfer kredin veya mevcut GANO'n varsa üstteki kutulara yaz.",
			"OBS'den aldığın transkript metnini yapıştırabilir veya transkript PDF'ini doğrudan yükleyebilirsin; ikisi de yalnızca tarayıcında işlenir, sunucuya gitmez.",
			"Bu bir transkript değildir · resmî GANO için öğrenci bilgi sistemine bak.",
		},
		primary:   landingAction{href: "/#dersplanim", label: "GANO hesaplayıcıyı aç", detail: "Bölümünü seçip ders notlarını gir; dönem ortalaması ve genel ortalama aynı yerde hesaplansın."},
		secondary: []landingAction{{href: "/ders-plani/", label: "Ders planını görüntüle"}, {href: "/not-ortalamasi/", label: "Harf notu katsayılarını gör"}},

		titleEN: "ITU GPA Calculator", h1EN: "ITU GPA calculator",
		descriptionEN: "Calculate your ITU GPA: enter course credits and letter grades to see your term average and cumulative weighted GPA together.",
		featuresEN:    []string{"Calculates letter grades weighted by credit", "Shows the term average separately from the cumulative GPA", "Imports grades in your browser by pasting your OBS transcript text or uploading a transcript PDF"},
		bodyEN: []string{
			"Your cumulative GPA is on İTÜ's 4.00 scale. Each letter grade carries a coefficient: AA 4.00, BA+ 3.75, BA 3.50, BB+ 3.25, BB 3.00, CB+ 2.75, CB 2.50, CC+ 2.25, CC 2.00, DC+ 1.75, DC 1.50, DD+ 1.25, DD 1.00; FF and VF 0.00.",
			"Enter your grades course by course in the My Plan view; your term averages and cumulative GPA are calculated automatically. If you have transfer credits or an existing GPA, enter them in the boxes above.",
			"You can paste your transcript text from OBS or upload a transcript PDF directly; both are processed only in your browser and never sent to a server.",
			"This is not an official transcript; check the student information system for your official GPA.",
		},
		primaryEN:   landingAction{href: "/#dersplanim", label: "Open the GPA calculator", detail: "Pick your program and enter your grades; term average and cumulative GPA are calculated in one place."},
		secondaryEN: []landingAction{{href: "/#dersplanim", label: "View your course plan"}, {href: "/en/schedule-builder/", label: "Build your weekly course schedule"}},
	},
	{
		slug: "not-ortalamasi", tab: "dersplanim", title: "İTÜ not ortalaması ve harf notları",
		description: "İTÜ harf notu katsayıları ve not ortalaması: AA'dan FF'ye ölçek, muaf/geçti notları ve ortalamanın nasıl hesaplandığı.",
		h1:          "İTÜ not ortalaması ve harf notları",
		body: []string{
			"İTÜ'de dersler 4.00 ölçeğinde harf notuyla değerlendirilir: AA 4.0, BA 3.5, BB 3.0, CB 2.5, CC 2.0, DC 1.5, DD 1.0, FF 0.0. '+' işaretli notlar (BA+, BB+) ara katsayı taşır.",
			"Muaf (M), geçti (G), devamsız (VF) ve kredisi sayılmayan durumlar ortalamayı farklı etkiler. Ders Planım'da bu notları işaretleyip ortalamanı görebilirsin.",
		},
		primary:   landingAction{href: "/#dersplanim", label: "Notlarını gir ve ortalamanı hesapla", detail: "Harf notlarını gerçek ders planın üzerinde işaretle; kredi ağırlıklı sonucu anında gör."},
		secondary: []landingAction{{href: "/gano-hesaplama/", label: "GPA / GANO hesaplayıcıyı aç"}, {href: "/ders-plani/", label: "Ders planını görüntüle"}},
	},
	{
		slug: "ders-programi", tab: "dersler", title: "İTÜ Ders Programı ve Açık Dersler",
		description: "İTÜ ders programında bu dönem açık dersleri kod, ad, CRN veya hocayla ara; şube saatlerini, kontenjanı ve doluluk durumunu karşılaştır.",
		h1:          "İTÜ ders programı",
		queries:     []string{"İTÜ ders", "İTÜ ders programı", "İTÜ açılan dersler", "İTÜ yaz okulu açılan dersler"},
		features:    []string{"Ders kodu, ad, CRN ve hocayla arama yapar", "Şube gün ve saatlerini karşılaştırır", "Kontenjan ve yazılan öğrenci sayısını gösterir"},
		body: []string{
			"OBS'nin yayınladığı ders programını arşivden ara: ders kodu, ad, CRN veya öğretim üyesiyle filtrele; şubelerin gün/saatini, kontenjanını ve doluluk oranını gör.",
			"Kayıt haftasında kontenjan doluluğu yarım saatte bir tazelenir.",
		},
		primary:   landingAction{href: "/#dersler", label: "Güncel ders programını ara", detail: "Ders kodu, ad, CRN veya öğretim üyesiyle açık şubeleri doğrudan filtrele."},
		secondary: []landingAction{{href: "/ders-programi-olustur/", label: "Kişisel haftalık program oluştur"}, {href: "/sinav-programi/", label: "Sınav programını aç"}, {href: "/kontenjan/", label: "Kontenjan doluluğunu incele"}},
	},
	{
		slug: "ders-programi-olustur", tab: "program", slugEN: "schedule-builder", title: "İTÜ Ders Programı Oluşturma Aracı",
		description: "İTÜ ders programı oluşturma aracıyla şube ve CRN ekle, çakışmasız alternatif programları otomatik bul; programını görsel veya takvim olarak indir.",
		h1:          "İTÜ ders programı oluştur",
		queries:     []string{"İTÜ ders programı oluştur", "İTÜ program oluşturucu", "İTÜ alternatif program"},
		features:    []string{"Şube ve CRN'leri haftalık çizelgeye ekler, çakışmaları işaretler", "Alternatif Bul: kısıtlarına uyan alternatif şube kombinasyonlarını otomatik hesaplar", "Programı görsel ve .ics takvim dosyası olarak dışa aktarır"},
		body: []string{
			"Açık şubeleri ders kodu, ad veya CRN ile bulup haftalık çizelgene ekle. Aynı saate gelen dersler çakışma olarak işaretlenir.",
			"Alternatif Bul aracı, seçtiğin dersler için gün, saat aralığı veya öğretim üyesi gibi kısıtlara uyan farklı şube kombinasyonlarını otomatik hesaplar ve karşılaştırmalı listeler.",
			"Hazırladığın programı görsel veya .ics takvim dosyası olarak indirebilir, seçtiğin CRN'leri OBS kayıt ekranı için kopyalayabilirsin.",
		},
		primary:   landingAction{href: "/#program", label: "Ders programı oluşturucuyu aç", detail: "Şubelerini ekle; gün/saat çakışmalarını ve toplam krediyi tek çizelgede gör."},
		secondary: []landingAction{{href: "/ders-programi/", label: "Açık dersleri ve CRN'leri ara"}, {href: "/sinav-programi/", label: "Final çakışmalarını kontrol et"}},

		titleEN: "ITU Course Schedule Builder", h1EN: "Build your ITU course schedule",
		descriptionEN: "Build your ITU weekly course schedule by adding sections and CRNs, automatically find conflict-free alternative schedules, and export it as an image or calendar file.",
		featuresEN:    []string{"Adds sections and CRNs to a weekly grid and flags time conflicts", "Find Alternatives: automatically computes alternative section combinations that fit your constraints", "Exports your schedule as an image or .ics calendar file"},
		bodyEN: []string{
			"Search open sections by course code, name, or CRN and add them to your weekly grid. Courses at the same time are flagged as conflicts.",
			"The Find Alternatives tool automatically computes different section combinations for your courses that fit constraints like day, time range, or instructor, and lists them side by side.",
			"Download your finished schedule as an image or .ics calendar file, or copy the selected CRNs for OBS registration.",
		},
		primaryEN:   landingAction{href: "/#program", label: "Open the schedule builder", detail: "Add your sections; see day/time conflicts and total credits in one grid."},
		secondaryEN: []landingAction{{href: "/#dersler", label: "Search open courses and CRNs"}, {href: "/en/gpa-calculator/", label: "Calculate your GPA"}},
	},
	{
		slug: "kontenjan", tab: "dersler", title: "İTÜ ders kontenjanları ve doluluk",
		description: "İTÜ ders kontenjanları: şube başına kontenjan/yazılan sayısı, doluluk oranı ve dolma hızı geçmişi.",
		h1:          "İTÜ ders kontenjanları",
		body: []string{
			"Her şubenin kontenjanı, yazılan öğrenci sayısı ve doluluk yüzdesi tabloda görünür. Dolu ve kritik (≥%85) şubeler ayrı işaretlenir.",
			"Bir dersin geçmiş dönemlerde ne kadar hızlı dolduğunu detay sayfasında görebilirsin.",
		},
		primary:   landingAction{href: "/#dersler", label: "Kontenjanları uygulamada gör", detail: "Yalnızca kontenjanı olan şubeleri filtrele veya ders detayından doluluk geçmişini aç."},
		secondary: []landingAction{{href: "/ders-programi/", label: "Güncel dersleri ara"}, {href: "/ders-programi-olustur/", label: "Şubeyi programa ekle"}},
	},
	{
		slug: "ders-secimi", tab: "program", title: "İTÜ ders seçimi rehberi",
		description: "İTÜ ders seçimi: önşartları kontrol et, final çakışmasını gör, kontenjanı ve dolma hızını değerlendir, programını kur.",
		h1:          "İTÜ ders seçimi rehberi",
		body: []string{
			"1. Dersler'de kod, ad veya öğretim üyesiyle arama yap; uygun şubenin CRN'sini, saatini ve kalan kontenjanını kontrol et.",
			"2. Önşart Haritası'nda programını seç; almak istediğin dersin geriye doğru zorunlu ve alternatif önşartlarını incele.",
			"3. Program aracında şubeleri ekle. Haftalık çizelgede saat çakışmalarını, toplam kredi ve AKTS'yi gör; gerekirse şubeyi değiştir.",
			"4. Sınav takvimi yayımlandığında seçtiğin derslerin final saatlerini birlikte kontrol et. Kesin kayıttan önce bilgileri OBS'den doğrula.",
		},
		primary: landingAction{href: "/#program", label: "Ders programını oluştur", detail: "Açık şubeleri ekle; saat çakışmalarını ve toplam krediyi haftalık çizelgede gör."},
		secondary: []landingAction{
			{href: "/#dersler", label: "1. Açık dersleri ve kontenjanları ara", detail: "Ders kodu, ad, CRN veya hocayla ara; uygun şubeyi bul."},
			{href: "/#onsart", label: "2. Önşartları kontrol et", detail: "Program haritasında dersin geriye doğru bağlantılarını izle."},
			{href: "/#program", label: "3. Haftalık programını kur", detail: "Şubeleri ekle, ders çakışmalarını gider ve CRN listesini hazırla."},
			{href: "/#sinavlar", label: "4. Sınav çakışmalarını kontrol et", detail: "Takvim yayımlandığında finalleri aynı listede karşılaştır."},
			{href: "/ders-arsivi/", label: "Geçmiş dönem derslerini ara", detail: "Dersin daha önce hangi dönemlerde ve hangi hocalarla açıldığını incele."},
			{href: "/ders-plani/", label: "Müfredatını incele", detail: "Zorunlu ve seçmeli dersleri yarıyıl, kredi ve AKTS bilgileriyle gör."},
			{href: "/gano-hesaplama/", label: "GPA / GANO hesabını yap", detail: "Notlarını ders planına aktar; dönem ve genel ortalamanı birlikte hesapla."},
			{href: "/ders-kaydi-nasil-yapilir/", label: "Resmî OBS/SİS kayıt sürecini öğren", detail: "Hazırlıktan kayıt anına ve intibak/muafiyete kadar tüm süreci adım adım gör."},
			{href: "/ders-programi-nasil-hazirlanir/", label: "Programını nasıl hazırlayacağını gör", detail: "Ders planından çakışmasız haftalık programa giden yolu adım adım izle."},
			{href: "/terimler-sozlugu/", label: "Terimler sözlüğüne bak", detail: "CRN, ÖBS, SİS gibi kısaltmaların ne anlama geldiğini gör."},
		},
	},
	{
		slug: "onsart-haritasi", tab: "onsart", title: "İTÜ Önşart Haritası · ders ön şartları",
		description: "İTÜ önşart (ön şart) haritası: bölümünü seç, hangi dersin hangi dersleri gerektirdiğini yarıyıl yarıyıl, ok bağlantılarıyla gör.",
		h1:          "İTÜ önşart haritası",
		features:    []string{"Programın derslerini yarıyıl sütunlarında gösterir", "Zorunlu ve alternatif önşart bağlantılarını ok olarak çizer", "Bir dersin geriye doğru önşart zincirini izlemeyi sağlar"},
		body: []string{
			"Önşart haritası, bir programın derslerini yarıyıl sütunlarında ve önşart bağlantılarını ok olarak gösterir. Bir dersi alabilmek için hangi dersleri bitirmen gerektiğini gör.",
			"Program seçmek için Dersler'de arayarak başlayabilirsin.",
		},
		primary:   landingAction{href: "/#onsart", label: "Önşart haritasını aç", detail: "Fakülte ve programını seç; zorunlu, alternatif ve seçmeli bağlantıları dönem dönem gör."},
		secondary: []landingAction{{href: "/ders-plani/", label: "Ders planını aç"}, {href: "/ders-secimi/", label: "Ders seçimi adımlarını gör"}},
	},
	{
		slug: "sinav-programi", tab: "sinavlar", title: "İTÜ sınav programı ve final takvimi",
		description: "İTÜ sınav programı: derslerinin final tarihlerini ve saatlerini ara, seçili şubelerdeki sınav çakışmalarını kontrol et.",
		h1:          "İTÜ sınav programı ve final takvimi",
		features:    []string{"Ders koduyla final tarihini ve saatini arar", "Programa eklenen şubelerin sınav çakışmalarını işaretler", "Sınavları .ics takvim dosyası olarak indirir"},
		body: []string{
			"Ders koduyla sınav tarihini ara veya programına eklediğin şubelerin finallerini birlikte görüntüle.",
			"Aynı gün ve saatte çakışan sınavlar açıkça işaretlenir. Kesin kayıt ve sınav bilgisi için resmî İTÜ duyurusunu doğrula.",
			"Sınavı .ics olarak indirdiğinde konum bilgisi Google Haritalar linkine dönüştürülür; takvim uygulamandan doğrudan yol tarifi açabilirsin.",
		},
		primary:   landingAction{href: "/#sinavlar", label: "Sınav programını aç", detail: "Derslerini ara; final tarihlerini, saatlerini ve çakışmaları tek listede gör."},
		secondary: []landingAction{{href: "/ders-programi-olustur/", label: "Haftalık programını aç"}, {href: "/akademik-takvim/", label: "Akademik takvimi gör"}},
	},
	{
		slug: "akademik-takvim", tab: "takvim", title: "İTÜ akademik takvim",
		description: "İTÜ akademik takvim: kayıt, ders, sınav, lisans, lisansüstü ve hazırlık takvimlerini tarih sırasıyla görüntüle.",
		h1:          "İTÜ akademik takvim",
		features:    []string{"Kayıt, ders ve sınav tarihlerini kronolojik listeler", "Lisans, lisansüstü ve hazırlık takvimlerini türüne göre filtreler", "Etkinlikleri .ics olarak kişisel takvime aktarır"},
		body: []string{
			"Kayıt, ders, sınav, lisans, lisansüstü ve hazırlık takvimlerindeki tarihleri tek görünümde filtrele.",
			"İstediğin etkinliği .ics olarak indirip kişisel takvimine ekleyebilirsin. Resmî değişiklikler için İTÜ akademik takvim kaynağını doğrula.",
		},
		primary: landingAction{href: "/#takvim", label: "Akademik takvimi uygulamada aç", detail: "Takvim türünü seç; yaklaşan kayıt, ders ve sınav tarihlerini sırayla gör."},
		secondary: []landingAction{
			{href: "/sinav-programi/", label: "Final sınav programı"}, {href: "/ders-programi-olustur/", label: "Ders programı oluştur"},
			{href: "/kontenjan/", label: "Kontenjanlar"}, {href: "/gano-hesaplama/", label: "GANO hesaplama"},
			{href: "/ders-kaydi-nasil-yapilir/", label: "Ders kaydı nasıl yapılır"},
		},
	},
	{
		slug: "ders-arsivi", tab: "gecmis", title: "İTÜ Ders Arşivi · eski ders programları",
		description: "İTÜ ders arşivinde 2016'dan bugüne açılan dersleri ara; geçmiş şubeleri, dersi veren hocaları, kontenjanı ve not dağılımını incele.",
		h1:          "İTÜ ders arşivi ve geçmiş dönem dersleri",
		queries:     []string{"İTÜ ders arşivi", "İTÜ geçmiş dersler", "İTÜ geçmiş dönem dersleri", "İTÜ eski ders programları", "İTÜ geçmiş dönem açılan dersler", "İTÜ program arşivi"},
		features:    []string{"2016'dan bugüne arşivlenen dönemlerde arama yapar", "Derslerin şube ve hoca geçmişini gösterir", "Kontenjan geçmişi ile not dağılımını bir arada sunar"},
		body: []string{
			"OBS yalnızca içinde bulunulan dönemi gösterir; dönem bitince veri kaybolur. Bu arşiv 2016'dan beri her dönemi sürüm kontrolüne alır.",
			"Geçmiş görünümünde bir dersin hangi dönemlerde, hangi hocayla ve kaç şube açıldığını ara; not dağılımı ve katalog bilgisini gör.",
		},
		primary:   landingAction{href: "/#gecmis", label: "Geçmiş dönemlerde ara", detail: "Ders kodu veya öğretim üyesiyle 2016'dan bugüne açılan şubeleri doğrudan ara."},
		secondary: []landingAction{{href: "/ders-programi/", label: "Güncel ders programını ara"}, {href: "/#donemler", label: "Tüm dönemleri listele"}, {href: "/kontenjan/", label: "Kontenjan geçmişini incele"}},
	},
	{
		slug: "ders-kaydi-nasil-yapilir", slugEN: "how-to-register-for-courses", title: "İTÜ Ders Kaydı Nasıl Yapılır?",
		description: "İTÜ ders kaydı nasıl yapılır? Şifre kurulumundan ders planını bulmaya, CRN ile şube seçmeye, çakışmasız kayda ve intibak sürecine kadar adım adım rehber.",
		h1:          "İTÜ ders kaydı nasıl yapılır?",
		queries:     []string{"İTÜ ders kaydı nasıl yapılır", "İTÜ ders kaydı", "İTÜ CRN nedir", "İTÜ intibak muafiyet"},
		// Gövde artık writeRegistrationGuidePage'de (guides_content.go): adım
		// kartları, akış şeması, sistem kutuları ve örnek arayüzler.
		primary: landingAction{href: "/akademik-takvim/", label: "Akademik Takvimi kontrol et", detail: "Güncel kayıt, ders ekle-bırak ve sınav tarihlerini tek yerde gör."},
		secondary: []landingAction{
			{href: "/ders-secimi/", label: "Ders seçimi adımlarını gör", detail: "Dersleri arayıp programını kurmadan önce izleyeceğin dört adımı gör."},
			{href: "/ders-programi-nasil-hazirlanir/", label: "Ders programını nasıl hazırlarsın", detail: "Ders planından çakışmasız haftalık programa giden yolu adım adım izle."},
			{href: "/terimler-sozlugu/", label: "Terimler sözlüğüne bak", detail: "CRN, ÖBS, SİS gibi kısaltmaların ne anlama geldiğini gör."},
			{href: "/bolumler/", label: "Bölümünün ders planını bul", detail: "Fakülte ve bölüm seçerek müfredatını yarıyıl yarıyıl incele."},
		},

		titleEN: "How Course Registration Works at ITU", h1EN: "How course registration works at ITU",
		descriptionEN: "How does ITU course registration work? A step-by-step guide from setting up your password to finding your plan, picking CRNs, conflict-free registration, and credit transfer.",
		primaryEN:     landingAction{href: "/#takvim", label: "Check the Academic Calendar", detail: "See current registration, add/drop, and exam dates in one place."},
		secondaryEN: []landingAction{
			{href: "/en/how-to-build-your-schedule/", label: "Learn how to build your schedule", detail: "Follow the path from your curriculum plan to a conflict-free weekly schedule."},
			{href: "/en/glossary/", label: "Check the ITU glossary", detail: "See what abbreviations like CRN, OBS, and SIS mean."},
			{href: "/en/programs/", label: "Find your program's curriculum", detail: "Pick your faculty and program to browse its plan semester by semester."},
		},
	},
	{
		slug: "ders-programi-nasil-hazirlanir", tab: "program", slugEN: "how-to-build-your-schedule", title: "İTÜ Ders Programı Nasıl Hazırlanır?",
		description: "İTÜ ders programı nasıl hazırlanır? Ders planını bulmaktan CRN ile şube seçmeye, önşart kontrolüne ve çakışmasız haftalık programa giden yolu bu rehberde izle.",
		h1:          "İTÜ ders programı nasıl hazırlanır?",
		queries:     []string{"İTÜ ders programı nasıl hazırlanır", "İTÜ çakışmasız program"},
		// Gövde artık writeScheduleGuidePage'de (guides_content.go).
		primary: landingAction{href: "/#program", label: "Program aracını aç", detail: "Şubeleri haftalık çizelgeye ekle; çakışmaları ve toplam krediyi anında gör."},
		secondary: []landingAction{
			{href: "/bolumler/", label: "Bölümünün ders planını bul", detail: "Fakülte ve bölüm seçerek müfredatını yarıyıl yarıyıl incele."},
			{href: "/#onsart", label: "Önşartları kontrol et", detail: "Program haritasında dersin geriye doğru bağlantılarını izle."},
			{href: "/ders-arsivi/", label: "Kontenjan ve doluluk geçmişini incele", detail: "Bir dersin geçmiş dönemlerde ne kadar hızlı dolduğunu gör."},
			{href: "/ders-programi-olustur/", label: "Program oluşturma aracının tüm özelliklerini gör", detail: "Alternatif Bul ve dışa aktarma gibi özellikleri incele."},
			{href: "/ders-kaydi-nasil-yapilir/", label: "Resmî kayıt sürecini öğren", detail: "Hazırlıktan kayıt anına kadar tüm OBS/SİS sürecini adım adım gör."},
		},

		titleEN: "How to Build Your ITU Course Schedule", h1EN: "How to build your ITU course schedule",
		descriptionEN: "How do you build your ITU course schedule? Follow the path from finding your curriculum plan to picking CRNs, checking prerequisites, and building a conflict-free weekly schedule.",
		primaryEN:     landingAction{href: "/#program", label: "Open the schedule tool", detail: "Add sections to your weekly grid; see conflicts and total credits instantly."},
		secondaryEN: []landingAction{
			{href: "/en/programs/", label: "Find your program's curriculum", detail: "Pick your faculty and program to browse its plan semester by semester."},
			{href: "/#onsart", label: "Check prerequisites", detail: "Trace a course's prerequisite links backward in the prerequisite map."},
			{href: "/#gecmis", label: "Check capacity and fill-rate history", detail: "See how quickly a course has filled up in past terms."},
			{href: "/en/schedule-builder/", label: "See the full schedule builder", detail: "Explore Find Alternatives and calendar export."},
			{href: "/en/how-to-register-for-courses/", label: "Learn how registration works", detail: "Follow the official OBS/SIS registration process step by step."},
		},
	},
	{
		slug: "terimler-sozlugu", slugEN: "glossary", title: "İTÜ Terimler Sözlüğü",
		description: "İTÜ terimler sözlüğü: CRN, ÖBS, SİS, Ninova, BİDB, intibak/muafiyet, program kodu ve bina kodu gibi kısaltmaların ne anlama geldiğini kısa ve net açıklar.",
		h1:          "İTÜ terimler sözlüğü",
		queries:     []string{"İTÜ terimler sözlüğü", "İTÜ CRN nedir", "İTÜ ÖBS SİS ne demek"},
		// Gövde artık writeGlossaryPage'de (guides_content.go): her terim kendi
		// id'siyle tanım listesinde üretilir.
		primary: landingAction{href: "/#dersler", label: "Ders programını ara", detail: "Açık şubeleri ders kodu, ad, CRN veya öğretim üyesiyle ara."},
		secondary: []landingAction{
			{href: "/ders-kaydi-nasil-yapilir/", label: "Ders kaydı nasıl yapılır", detail: "Hazırlıktan kayıt anına kadar resmî süreci adım adım gör."},
			{href: "/ders-programi-nasil-hazirlanir/", label: "Ders programı nasıl hazırlanır", detail: "Ders planından çakışmasız haftalık programa giden yolu izle."},
			{href: "/ders-secimi/", label: "Ders seçimi adımlarını gör", detail: "Dersleri arayıp programını kurmadan önce izleyeceğin dört adımı gör."},
		},

		titleEN: "ITU Glossary (CRN, OBS, SIS)", h1EN: "ITU glossary",
		descriptionEN: "ITU glossary: short, clear explanations of abbreviations like CRN, OBS, SIS, Ninova, BIDB, credit transfer/exemption, program code, and building code.",
		primaryEN:     landingAction{href: "/#dersler", label: "Search the course schedule", detail: "Search open sections by course code, name, CRN, or instructor."},
		secondaryEN: []landingAction{
			{href: "/en/how-to-register-for-courses/", label: "How course registration works", detail: "Follow the official registration process step by step."},
			{href: "/en/how-to-build-your-schedule/", label: "How to build your schedule", detail: "Follow the path from your curriculum plan to a conflict-free schedule."},
		},
	},
}

// writeLandingRoute, bir iniş sayfasını doğru üreticiye yönlendirir. Rehber
// sayfaları (adım kartı, akış şeması, örnek arayüz içerenler) düz paragraf
// üreticisini kullanamaz; kendi fonksiyonlarına gider (bkz. guides.go).
func (b *Builder) writeLandingRoute(p landingPage) error {
	switch p.slug {
	case "ders-kaydi-nasil-yapilir":
		return b.writeRegistrationGuidePage(p)
	case "ders-programi-nasil-hazirlanir":
		return b.writeScheduleGuidePage(p)
	case "terimler-sozlugu":
		return b.writeGlossaryPage(p)
	}
	return b.writeLandingPage(p)
}

// landingLastmod, bir iniş sayfasının sitemap tarihini verir. Rehber sayfaları
// kendi içerik tarihlerini taşır; geri kalanlar ortak landing tarihini kullanır.
func landingLastmod(p landingPage) string {
	switch p.slug {
	case "ders-kaydi-nasil-yapilir", "ders-programi-nasil-hazirlanir", "terimler-sozlugu":
		return guideContentUpdated
	}
	return landingContentUpdated
}

func (b *Builder) writeLandingPage(p landingPage) error {
	en := b.l.Code == "en"
	if en && p.titleEN == "" {
		return nil // bu sayfanın İngilizce karşılığı yok
	}
	title, description, h1 := p.title, p.description, p.h1
	lastmod := landingContentUpdated
	if !en {
		title, description, lastmod = b.landingMeta(p)
	}
	body, primary, secondary, features := p.body, p.primary, p.secondary, p.features
	inLang, browserReq, howToHead, toolsHead := "tr-TR",
		"JavaScript destekleyen güncel bir web tarayıcısı", "Nasıl kullanılır?", "Bu sayfada ne yapabilirsin?"
	urlPrefix := baseURL
	outSlug := p.slug
	if en {
		title, description, h1 = p.titleEN, p.descriptionEN, p.h1EN
		body, primary, secondary, features = p.bodyEN, p.primaryEN, p.secondaryEN, p.featuresEN
		inLang, browserReq, howToHead, toolsHead = "en",
			"A modern web browser with JavaScript enabled", "How it works", "What can you do on this page?"
		urlPrefix = baseURL + "/en"
		outSlug = p.enSlug()
	}
	canonical := fmt.Sprintf("%s/%s/", urlPrefix, outSlug)
	tool := b.landingToolFor(p)
	if tool.H1 != "" {
		h1 = tool.H1
	}
	// Gövde: "Nasıl kullanılır?" paragrafları ve yetenek listesi. Yetenekler
	// WebApplication featureList ile aynıdır; sayfada da görünmeleri gerekir.
	var bodyHTML strings.Builder
	if len(body) > 0 {
		bodyHTML.WriteString(`<section class="lp-sec lp-prose"><h2>` + template.HTMLEscapeString(howToHead) + `</h2>`)
		for _, t := range body {
			bodyHTML.WriteString("<p>" + template.HTMLEscapeString(t) + "</p>\n")
		}
		bodyHTML.WriteString(`</section>`)
	}
	if len(features) > 0 {
		bodyHTML.WriteString(`<section class="lp-sec lp-prose"><h2>` + template.HTMLEscapeString(toolsHead) + `</h2><ul>`)
		for _, feature := range features {
			bodyHTML.WriteString(`<li>` + template.HTMLEscapeString(feature) + `</li>`)
		}
		bodyHTML.WriteString(`</ul></section>`)
	}
	lead := tool.Lead
	if lead == "" {
		lead = template.HTML(template.HTMLEscapeString(description))
	}
	content := b.renderLanding(landingLayout{
		H1: h1, Lead: lead, CTA: primary, CTANote: primary.detail,
		Tool: tool.Tool, More: tool.More, Body: template.HTML(bodyHTML.String()),
		FAQ: tool.FAQ, Related: secondary,
	})
	webPageSchema := map[string]any{
		"@context": "https://schema.org", "@type": "WebPage", "@id": canonical + "#webpage",
		"url": canonical, "name": title, "description": description,
		"inLanguage": inLang, "dateModified": lastmod,
	}
	if len(features) > 0 {
		webPageSchema["mainEntity"] = map[string]any{"@id": canonical + "#application"}
	}
	schema := []any{
		webPageSchema,
		map[string]any{
			"@context": "https://schema.org", "@type": "BreadcrumbList",
			"itemListElement": []any{
				map[string]any{"@type": "ListItem", "position": 1, "name": b.l.SiteTitle, "item": urlPrefix + "/"},
				map[string]any{"@type": "ListItem", "position": 2, "name": h1, "item": canonical},
			},
		},
	}
	if len(features) > 0 {
		schema = append(schema, map[string]any{
			"@context": "https://schema.org", "@type": "WebApplication", "@id": canonical + "#application",
			"url": canonical, "name": h1, "description": description,
			"applicationCategory": "EducationalApplication", "operatingSystem": "Any",
			"browserRequirements": browserReq,
			"inLanguage":          inLang, "isAccessibleForFree": true, "featureList": features,
			"offers": map[string]any{"@type": "Offer", "price": 0, "priceCurrency": "TRY"},
		})
	}
	schema = append(schema, tool.Schema...)
	jsonld := jsonldScript(schema)
	opts := landingOpts(p.tab, tool.Scripts...)
	if p.titleEN == "" {
		return b.writePage(filepath.Join(b.outRoot, outSlug, "index.html"),
			title, description, canonical, lastmod, content, jsonld, false, opts)
	}
	trURL := fmt.Sprintf("%s/%s/", baseURL, p.slug)
	enURL := fmt.Sprintf("%s/en/%s/", baseURL, p.enSlug())
	return b.writePageCrossSlug(filepath.Join(b.outRoot, outSlug, "index.html"),
		title, description, canonical, trURL, enURL, lastmod, content, jsonld, opts)
}

// --- fakülte / program dizini (/bolumler/) ---
// "Program/Bölüm Haritası": docs/data/curriculum/<KOD>.json dosyalarından
// türetilen, fakülteye göre gruplanmış program listesi. Her program doğrudan
// canlı SPA'nın ders planı (?prog=KOD#dersplanim) ve önşart haritası
// (?prog=KOD#onsart) görünümlerine bağlanır. writeLandingPage ile aynı
// canonical/hreflang/JSON-LD iskeletini kullanır; içerik iç içe bir liste
// olduğundan ayrı bir fonksiyonda üretilir.

// Bu tarih yalnızca sayfa metni veya bilgi mimarisi değiştiğinde elle
// ilerletilir; veri taraması her çalıştığında sahte bir lastmod üretmez.
const directoryContentUpdated = "2026-09-05"

// curriculumProgramMeta, bir müfredat dosyasından /bolumler/ için gereken
// alanlar. Dosyaların çoğu tek bir nesne, birkaçı tek elemanlı bir dizi
// olarak yayınlanır; readCurriculumMeta ikisini de kabul eder.
type curriculumProgramMeta struct {
	ProgramCode string `json:"programCode"`
	ProgramName string `json:"programName"`
	Faculty     string `json:"faculty"`
	Level       string `json:"level"` // "OL", "LS", "YL", "DR"
}

func readCurriculumMeta(path string) (curriculumProgramMeta, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return curriculumProgramMeta{}, err
	}
	if trimmed := strings.TrimSpace(string(data)); strings.HasPrefix(trimmed, "[") {
		var arr []curriculumProgramMeta
		if err := json.Unmarshal(data, &arr); err != nil {
			return curriculumProgramMeta{}, err
		}
		if len(arr) == 0 {
			return curriculumProgramMeta{}, fmt.Errorf("boş dizi")
		}
		return arr[0], nil
	}
	var p curriculumProgramMeta
	if err := json.Unmarshal(data, &p); err != nil {
		return curriculumProgramMeta{}, err
	}
	return p, nil
}

// facultyProgramEntry, bir fakülte altında listelenen tek program.
type facultyProgramEntry struct {
	code  string
	name  string
	level string // "OL", "LS", "YL", "DR"
}

// facultyDirEntry, bir fakültenin lisans/önlisans ve lisansüstü programları.
type facultyDirEntry struct {
	name      string
	undergrad []facultyProgramEntry // OL + LS
	graduate  []facultyProgramEntry // YL + DR
}

// loadFacultyDirectory, docs/data/curriculum/*.json içindeki tüm program
// müfredat dosyalarını okuyup gerçek `faculty` alanına göre gruplar.
// /bolumler/ sayfasının tek veri kaynağıdır — fakülte listesi hiçbir yerde
// elle sabitlenmez.
func loadFacultyDirectory(root string) ([]facultyDirEntry, error) {
	dir := filepath.Join(root, "data", "curriculum")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	byFaculty := map[string]*facultyDirEntry{}
	for _, e := range entries {
		if e.IsDir() || e.Name() == "index.json" || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		meta, err := readCurriculumMeta(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, fmt.Errorf("%s: %w", e.Name(), err)
		}
		if meta.Faculty == "" || meta.ProgramCode == "" {
			continue
		}
		fd := byFaculty[meta.Faculty]
		if fd == nil {
			fd = &facultyDirEntry{name: meta.Faculty}
			byFaculty[meta.Faculty] = fd
		}
		entry := facultyProgramEntry{code: meta.ProgramCode, name: meta.ProgramName, level: meta.Level}
		switch meta.Level {
		case "YL", "DR":
			fd.graduate = append(fd.graduate, entry)
		default: // "LS", "OL" ve tanınmayan değerler lisans/önlisans grubunda gösterilir
			fd.undergrad = append(fd.undergrad, entry)
		}
	}
	out := make([]facultyDirEntry, 0, len(byFaculty))
	for _, fd := range byFaculty {
		sort.Slice(fd.undergrad, func(i, j int) bool {
			return trCollateKey(fd.undergrad[i].name) < trCollateKey(fd.undergrad[j].name)
		})
		sort.Slice(fd.graduate, func(i, j int) bool {
			return trCollateKey(fd.graduate[i].name) < trCollateKey(fd.graduate[j].name)
		})
		out = append(out, *fd)
	}
	sort.Slice(out, func(i, j int) bool { return trCollateKey(out[i].name) < trCollateKey(out[j].name) })
	return out, nil
}

// trAlphabetIndex, Türkçe alfabe sırasındaki (ı/i, ç, ğ, ö, ş, ü ayrımı dahil)
// her küçük harfin konumunu tutar; trCollateKey bunu kullanır.
var trAlphabetIndex = func() map[rune]int {
	letters := []rune("abcçdefgğhıijklmnoöprsştuüvyz")
	m := make(map[rune]int, len(letters))
	for i, r := range letters {
		m[r] = i
	}
	return m
}()

// trCollateKey, Türkçe alfabe sırasına göre karşılaştırılabilir bir anahtar
// üretir (golang.org/x/text/collate bağımlılığı eklemeden). Yalnızca fakülte
// ve program adlarını sıralamak için kullanılan basit, deterministik bir
// yaklaşımdır — tam Unicode koleksiyon kuralları hedeflenmez.
func trCollateKey(s string) string {
	var out strings.Builder
	for _, r := range s {
		switch r {
		case 'İ':
			r = 'i'
		case 'I':
			r = 'ı'
		default:
			r = unicode.ToLower(r)
		}
		if idx, ok := trAlphabetIndex[r]; ok {
			fmt.Fprintf(&out, "0%03d", idx)
		} else {
			fmt.Fprintf(&out, "1%06d", r)
		}
	}
	return out.String()
}

// levelDisplayLabel, müfredat verisindeki seviye kodunu (OL/LS/YL/DR)
// görüntülenecek TR/EN etikete çevirir.
func levelDisplayLabel(code string, en bool) string {
	switch code {
	case "OL":
		if en {
			return "Associate"
		}
		return "Önlisans"
	case "LS":
		if en {
			return "Bachelor's"
		}
		return "Lisans"
	case "YL":
		if en {
			return "Master's"
		}
		return "Yüksek Lisans"
	case "DR":
		if en {
			return "Doctorate"
		}
		return "Doktora"
	default:
		return code
	}
}

// writeDirectoryPage, /bolumler/ (ve /en/programs/) sayfasını üretir: İTÜ'nün
// tüm fakülte ve programlarını listeler, her programı doğrudan canlı SPA'nın
// ders planı ve önşart haritası görünümüne bağlar. Ders/program içeriği
// üzerinde arama/filtre gibi istemci taraflı JS içermez — sayfa tamamen
// statiktir, tarayıcının kendi bul (Ctrl+F) özelliği yeterlidir.
const bolumlerSlug = "bolumler"
const bolumlerSlugEN = "programs"

// LandingSlugs, kök dizinde <slug>/index.html olarak üretilen tüm sayfaların
// slug listesini döner: landingPages'teki iniş sayfaları artı writeDirectoryPage
// ile ayrıca üretilen /bolumler/. internal/validate'in landingSlugs listesiyle
// aynı kalmalı; internal/validate/landing_sync_test.go bunu denetler.
func LandingSlugs() []string {
	slugs := make([]string, 0, len(landingPages)+1)
	for _, p := range landingPages {
		slugs = append(slugs, p.slug)
	}
	slugs = append(slugs, bolumlerSlug, hocaIndexSlug, gradesHubSlug)
	return slugs
}

func (b *Builder) writeDirectoryPage(faculties []facultyDirEntry) error {
	en := b.l.Code == "en"
	const slug = bolumlerSlug
	outSlug := slug
	urlPrefix := baseURL
	homeHref := "/"
	title := "İTÜ Fakülte ve Program Haritası"
	description := "İTÜ'deki tüm fakülte ve programları listele; doğrudan ders planına veya önşart haritasına git."
	h1 := "Fakülte ve program haritası"
	lead := "İTÜ'deki tüm fakülte ve programları burada bulabilir, doğrudan ders planına veya önşart haritasına gidebilirsin."
	undergradHead := "Lisans / Önlisans"
	graduateHead := "Yüksek Lisans / Doktora"
	planLabel := "Ders Planı"
	prereqLabel := "Önşart Haritası"
	inLang := "tr-TR"
	if en {
		urlPrefix = baseURL + "/en"
		homeHref = "/en/"
		title = "İTÜ Faculty and Program Directory"
		description = "Browse every İTÜ faculty and program and jump straight to its course plan or prerequisite map."
		h1 = "Faculty and program directory"
		lead = "You can find every İTÜ faculty and program here, and jump straight to its course plan or prerequisite map."
		undergradHead = "Undergraduate"
		graduateHead = "Graduate"
		planLabel = "Course Plan"
		prereqLabel = "Prerequisite Map"
		inLang = "en"
		outSlug = bolumlerSlugEN
	}
	canonical := fmt.Sprintf("%s/%s/", urlPrefix, outSlug)

	renderPrograms := func(list []facultyProgramEntry) string {
		if len(list) == 0 {
			return ""
		}
		var sb strings.Builder
		sb.WriteString("<ul>")
		for _, p := range list {
			fmt.Fprintf(&sb, `<li>%s <span class="level">(%s)</span> — <a href="/?prog=%s#dersplanim">%s</a> · <a href="/?prog=%s#onsart">%s</a></li>`,
				template.HTMLEscapeString(p.name), template.HTMLEscapeString(levelDisplayLabel(p.level, en)),
				template.HTMLEscapeString(p.code), template.HTMLEscapeString(planLabel),
				template.HTMLEscapeString(p.code), template.HTMLEscapeString(prereqLabel))
		}
		sb.WriteString("</ul>")
		return sb.String()
	}

	var facultyHTML strings.Builder
	for _, f := range faculties {
		fmt.Fprintf(&facultyHTML, `<section class="faculty-group"><h2>%s</h2>`, template.HTMLEscapeString(f.name))
		if len(f.undergrad) > 0 {
			fmt.Fprintf(&facultyHTML, `<h3>%s</h3>%s`, template.HTMLEscapeString(undergradHead), renderPrograms(f.undergrad))
		}
		if len(f.graduate) > 0 {
			fmt.Fprintf(&facultyHTML, `<h3>%s</h3>%s`, template.HTMLEscapeString(graduateHead), renderPrograms(f.graduate))
		}
		facultyHTML.WriteString(`</section>`)
	}

	content := template.HTML(buildContent(
		`<nav class="crumb" aria-label="Breadcrumb"><a href="`+homeHref+`">`+template.HTMLEscapeString(b.l.SiteTitle)+`</a> › <span>`+template.HTMLEscapeString(h1)+`</span></nav>`,
		fmt.Sprintf(`<h1>%s</h1>`, template.HTMLEscapeString(h1)),
		fmt.Sprintf(`<p class="lead">%s</p>`, template.HTMLEscapeString(lead)),
		facultyHTML.String(),
	))

	webPageSchema := map[string]any{
		"@context": "https://schema.org", "@type": "WebPage", "@id": canonical + "#webpage",
		"url": canonical, "name": title, "description": description,
		"inLanguage": inLang, "dateModified": directoryContentUpdated,
	}
	schema := []any{
		webPageSchema,
		map[string]any{
			"@context": "https://schema.org", "@type": "BreadcrumbList",
			"itemListElement": []any{
				map[string]any{"@type": "ListItem", "position": 1, "name": b.l.SiteTitle, "item": urlPrefix + "/"},
				map[string]any{"@type": "ListItem", "position": 2, "name": h1, "item": canonical},
			},
		},
	}
	jsonld := jsonldScript(schema)
	trURL := fmt.Sprintf("%s/%s/", baseURL, bolumlerSlug)
	enURL := fmt.Sprintf("%s/en/%s/", baseURL, bolumlerSlugEN)
	return b.writePageCrossSlug(filepath.Join(b.outRoot, outSlug, "index.html"),
		title, description, canonical, trURL, enURL, directoryContentUpdated, content, jsonld)
}

// --- helpers ---

func (b *Builder) statsFromMeta(m model.TermMeta) []statEntry {
	return []statEntry{
		{b.l.StatSections, strconv.Itoa(m.Sections)},
		{b.l.StatCourses, strconv.Itoa(m.Courses)},
		{b.l.StatBranches, strconv.Itoa(len(m.Branches))},
		{b.l.StatScanned, fmtDate(m.ScrapedAt)},
	}
}

type statEntry struct{ key, val string }

func buildStats(entries []statEntry) string {
	var b strings.Builder
	b.WriteString(`<dl class="seo-stats">`)
	for _, e := range entries {
		fmt.Fprintf(&b, `<div><dt>%s</dt><dd>%s</dd></div>`, template.HTMLEscapeString(e.key), template.HTMLEscapeString(e.val))
	}
	b.WriteString(`</dl>`)
	return b.String()
}

func (b *Builder) liveBadge(live bool) string {
	if !live {
		return ""
	}
	return `<span class="seo-badge">` + template.HTMLEscapeString(b.l.TermLiveBadge) + `</span>`
}

func buildBranchLinks(bls []branchLink, sectionLabel string) string {
	var b strings.Builder
	b.WriteString(`<ul class="seo-branchlist">`)
	for _, bl := range bls {
		extra := fmt.Sprintf("%d %s", bl.Sections, sectionLabel)
		if bl.Levels != "" {
			extra += " · " + bl.Levels
		}
		fmt.Fprintf(&b, `<li><a href="%s">%s</a> <span>%s</span></li>`,
			template.HTMLEscapeString(bl.URL),
			template.HTMLEscapeString(bl.Code),
			template.HTMLEscapeString(extra),
		)
	}
	b.WriteString(`</ul>`)
	// Faz 3'te kurs kodları da listeye gelecek; şimdilik boş.
	return b.String()
}

func localizedTermLabel(slug, fallback, langCode string) string {
	if langCode != "en" {
		return fallback
	}
	for suffix, season := range map[string]string{
		"-guz": "Fall Term", "-bahar": "Spring Term", "-yaz": "Summer Term",
	} {
		if strings.HasSuffix(slug, suffix) {
			return strings.TrimSuffix(slug, suffix) + " " + season
		}
	}
	return fallback
}

func buildContent(parts ...string) string {
	return strings.Join(parts, "\n")
}

func jsonldScript(v any) template.HTML {
	b, _ := json.Marshal(v)
	return template.HTML(`<script type="application/ld+json">` + string(b) + `</script>`)
}

// --- tarih yardımcıları ---

func fmtDate(iso string) string {
	if iso == "" {
		return "·"
	}
	t, err := time.Parse(time.RFC3339, iso)
	if err != nil {
		return iso
	}
	return fmt.Sprintf("%d %s %d", t.Day(), trMonths[int(t.Month())], t.Year())
}

func dateOf(iso string) string {
	if iso == "" {
		return ""
	}
	t, err := time.Parse(time.RFC3339, iso)
	if err != nil {
		return ""
	}
	return t.Format("2006-01-02")
}

// --- JSON yardımcıları ---

func readJSON(path string, v any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

// --- hoca sayfaları ---

// instructorSlug, bir hoca adını URL güvenli biçime normalleştirir.
// "Abdi Kükner" -> "abdi-kukner"
func instructorSlug(name string) string {
	s := strings.ToLower(name)
	s = strings.NewReplacer(
		"ü", "u", "ş", "s", "ç", "c", "ğ", "g", "ö", "o",
		"ı", "i", "İ", "i", "Ü", "u", "Ş", "s", "Ç", "c",
		"Ğ", "g", "Ö", "o", ".", "",
	).Replace(s)
	var b strings.Builder
	lastDash := false
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			lastDash = false
		} else if !lastDash && b.Len() > 0 {
			b.WriteByte('-')
			lastDash = true
		}
	}
	return trimSlug(strings.Trim(b.String(), "-"))
}

// cap max 80 karakter (Windows yolu sınırı).
const maxSlugLen = 80

func trimSlug(s string) string {
	if len(s) <= maxSlugLen {
		return s
	}
	return s[:maxSlugLen]
}

// loadInstructors, tüm hoca geçmişini okur.
func (b *Builder) loadInstructors() error {
	b.instructors = map[string]*histInstr{}
	dir := filepath.Join(b.root, "data", "history", "instructors")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("history/instructors okunamadı: %w", err)
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		var raw map[string]json.RawMessage
		if err := readJSON(filepath.Join(dir, e.Name()), &raw); err != nil {
			return fmt.Errorf("%s: %w", e.Name(), err)
		}
		for name, r := range raw {
			var full struct {
				Name  string  `json:"name"`
				Rows  [][]any `json:"rows"`
				Terms int     `json:"terms"`
			}
			if err := json.Unmarshal(r, &full); err != nil {
				return fmt.Errorf("%s/%s: %w", e.Name(), name, err)
			}
			hi := &histInstr{Name: full.Name, Terms: full.Terms}
			for _, row := range full.Rows {
				if len(row) >= 5 {
					ir := instrRow{}
					if s, ok := row[0].(string); ok {
						ir.Term = s
					}
					if s, ok := row[1].(string); ok {
						ir.Code = s
					}
					if s, ok := row[2].(string); ok {
						ir.Name = s
					}
					switch v := row[3].(type) {
					case float64:
						ir.Cap = int(v)
					}
					switch v := row[4].(type) {
					case float64:
						ir.Enr = int(v)
					}
					hi.Rows = append(hi.Rows, ir)
				}
			}
			// Aynı ad farklı bucket dosyalarında görülebilir. Önce ham ad
			// düzeyinde birleştir; slug çakışmaları aşağıda ayrıca ve
			// deterministik olarak ele alınır.
			if prev := b.instructors[name]; prev != nil {
				prev.Rows = append(prev.Rows, hi.Rows...)
				if hi.Terms > prev.Terms {
					prev.Terms = hi.Terms
				}
			} else {
				b.instructors[name] = hi
			}
		}
	}
	return nil
}

// isIndexableInstructorName yalnızca gerçek bir kişi adı olabilecek kayıtları
// statik profile taşır. Tek dönemlik gerçek kişiler özellikle korunur: Search
// Console verisi bu uzun kuyruk sayfalarının trafik getirdiğini gösteriyor.
func isIndexableInstructorName(name string) bool {
	name = strings.TrimSpace(name)
	if name == "" || instructorSlug(name) == "" {
		return false
	}
	compact := strings.ToLower(strings.NewReplacer(" ", "", ".", "", "-", "", "*", "").Replace(name))
	switch compact {
	case "", "--", "tba", "staff", "instructor", "bilinmiyor", "belirsiz":
		return false
	}
	return true
}

// prepareInstructorProfiles, aynı canonical slug'a düşen yazım/case
// varyasyonlarını tek profilde birleştirir. Bu bir kişi-tahmin sistemi değildir:
// yalnızca zaten aynı URL'ye çarpışan kayıtları deterministik hâle getirir.
// Farklı slug'lara düşen benzer adlar otomatik birleştirilmez.
func (b *Builder) prepareInstructorProfiles() map[string]string {
	type namedProfile struct {
		name string
		hi   *histInstr
	}
	groups := map[string][]namedProfile{}
	instrSlugs := map[string]string{}
	for name, hi := range b.instructors {
		if !isIndexableInstructorName(name) || hi == nil || len(hi.Rows) == 0 {
			continue
		}
		slug := instructorSlug(name)
		instrSlugs[name] = slug
		groups[slug] = append(groups[slug], namedProfile{name: strings.TrimSpace(name), hi: hi})
	}

	b.instructorProfiles = make(map[string]*histInstr, len(groups))
	for slug, variants := range groups {
		sort.Slice(variants, func(i, j int) bool {
			if len(variants[i].hi.Rows) != len(variants[j].hi.Rows) {
				return len(variants[i].hi.Rows) > len(variants[j].hi.Rows)
			}
			return variants[i].name < variants[j].name
		})
		profile := &histInstr{Name: variants[0].name}
		seenRows := map[instrRow]struct{}{}
		seenTerms := map[string]struct{}{}
		seenAliases := map[string]struct{}{}
		for _, v := range variants {
			if v.name != profile.Name {
				seenAliases[v.name] = struct{}{}
			}
			for _, row := range v.hi.Rows {
				if _, ok := seenRows[row]; ok {
					continue
				}
				seenRows[row] = struct{}{}
				profile.Rows = append(profile.Rows, row)
				if row.Term != "" {
					seenTerms[row.Term] = struct{}{}
				}
			}
		}
		for alias := range seenAliases {
			profile.Aliases = append(profile.Aliases, alias)
		}
		sort.Strings(profile.Aliases)
		profile.Terms = len(seenTerms)
		b.instructorProfiles[slug] = profile
	}

	// Bir (kod, dönem) çiftini kaç farklı hocanın verdiğini sayar. Not dağılımı
	// verisi OBS'te ders+dönem bazında yayınlanır, şube/hoca bazında değil; bu
	// yüzden bir hocanın kişisel not profilini yalnızca o dönem o dersi TEK
	// başına verdiği kayıtlardan çıkarabiliriz (bkz. instructorGradeProfile).
	b.codeTermInstrCount = map[string]int{}
	for _, hi := range b.instructorProfiles {
		seenPairs := map[string]bool{}
		for _, row := range hi.Rows {
			key := row.Code + "\x00" + row.Term
			if seenPairs[key] {
				continue // aynı hocanın aynı dönemde birden çok şubesi: tek kez say
			}
			seenPairs[key] = true
			b.codeTermInstrCount[key]++
		}
	}
	return instrSlugs
}

func instructorBranches(rows []instrRow) []string {
	seen := map[string]struct{}{}
	for _, row := range rows {
		if i := strings.IndexByte(row.Code, ' '); i > 0 {
			seen[row.Code[:i]] = struct{}{}
		}
	}
	return sortedKeys(seen)
}

type frequentCourse struct {
	Code  string
	Name  string
	Terms int
}

func frequentCourses(rows []instrRow, limit int) []frequentCourse {
	type agg struct {
		name  string
		terms map[string]struct{}
	}
	byCode := map[string]*agg{}
	for _, row := range rows {
		if row.Code == "" {
			continue
		}
		a := byCode[row.Code]
		if a == nil {
			a = &agg{terms: map[string]struct{}{}}
			byCode[row.Code] = a
		}
		if a.name == "" && row.Name != "" {
			a.name = row.Name
		}
		if row.Term != "" {
			a.terms[row.Term] = struct{}{}
		}
	}
	out := make([]frequentCourse, 0, len(byCode))
	for code, a := range byCode {
		out = append(out, frequentCourse{Code: code, Name: a.name, Terms: len(a.terms)})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Terms != out[j].Terms {
			return out[i].Terms > out[j].Terms
		}
		return out[i].Code < out[j].Code
	})
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out
}

func distinctCodes(rows []instrRow) int {
	seen := map[string]struct{}{}
	for _, r := range rows {
		if r.Code != "" {
			seen[r.Code] = struct{}{}
		}
	}
	return len(seen)
}

// --- kontenjan zaman serisi ---

// loadQuotaSeries, mevcut quota JSONL dosyalarını okuyup per-CRN seri oluşturur.
// Hata durumunda sessizce atlar (veri seyrek, her dönemde yok).
func (b *Builder) loadQuotaSeries() {
	b.quotaSeries = map[string][]quotaPoint{}
	dir := filepath.Join(b.root, "data", "quota")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".jsonl") {
			continue
		}
		path := filepath.Join(dir, e.Name())
		f, err := os.Open(path)
		if err != nil {
			continue
		}
		defer f.Close()
		// replay: her satırı uygulayarak tam durumu takip et.
		state := map[string]quotaPoint{} // CRN -> son nokta
		scanner := bufio.NewScanner(f)
		scanner.Buffer(make([]byte, 0, 1<<20), 64<<20)
		for scanner.Scan() {
			line := scanner.Bytes()
			if len(line) == 0 {
				continue
			}
			var snap struct {
				TS   string         `json:"ts"`
				Full bool           `json:"full,omitempty"`
				Cap  map[string]int `json:"cap,omitempty"`
				Enr  map[string]int `json:"enr,omitempty"`
				Gone []string       `json:"gone,omitempty"`
			}
			if err := json.Unmarshal(line, &snap); err != nil {
				continue
			}
			if snap.Full {
				state = map[string]quotaPoint{}
			}
			for crn, c := range snap.Cap {
				p := state[crn]
				p.Cap = c
				state[crn] = p
			}
			for crn, e := range snap.Enr {
				p := state[crn]
				p.Enr = e
				state[crn] = p
			}
			for _, crn := range snap.Gone {
				delete(state, crn)
			}
			// bu snapshot'ta değişen CRN'leri seriye ekle.
			changed := map[string]bool{}
			for c := range snap.Enr {
				changed[c] = true
			}
			for c := range snap.Cap {
				changed[c] = true
			}
			if snap.Full {
				for c := range state {
					changed[c] = true
				}
			}
			for crn := range changed {
				p := state[crn]
				p.Ts = snap.TS
				b.quotaSeries[crn] = append(b.quotaSeries[crn], p)
			}
		}
	}
}

// quotaSparkline, bir CRN'in quota serisinden mini SVG çizgi grafiği üretir.
func quotaSparkline(points []quotaPoint) template.HTML {
	if len(points) < 2 {
		return ""
	}
	// Her noktanın doluluk yüzdesini çiz.
	vals := make([]float64, len(points))
	min, max := 1e9, -1e9
	for i, p := range points {
		if p.Cap > 0 {
			vals[i] = float64(p.Enr) / float64(p.Cap)
		}
		if vals[i] < min {
			min = vals[i]
		}
		if vals[i] > max {
			max = vals[i]
		}
	}
	if max <= min {
		max = min + 0.01
	}
	rng := max - min
	// 60x20 SVG.
	w, h := 60, 20
	var path strings.Builder
	for i, v := range vals {
		x := float64(i) / float64(len(vals)-1) * float64(w)
		y := (1 - (v-min)/rng) * float64(h)
		if i == 0 {
			fmt.Fprintf(&path, "M%.1f %.1f", x, y)
		} else {
			fmt.Fprintf(&path, "L%.1f %.1f", x, y)
		}
	}
	doldu := vals[len(vals)-1] >= 0.999
	color := "var(--cyan)"
	if doldu {
		color = "var(--amber)"
	}
	svg := fmt.Sprintf(
		`<svg class="seo-spark" width="%d" height="%d" viewBox="0 0 %d %d" aria-hidden="true"><path fill="none" stroke="%s" stroke-width="1.5" d="%s"/></svg>`,
		w, h, w, h, color, path.String(),
	)
	return template.HTML(svg)
}

// --- ders sayfaları ---

// courseSlug, bir ders kodunu URL güvenli biçime normalleştirir.
// "BLG 101E" -> "blg-101e"
func courseSlug(code string) string {
	s := strings.ToLower(code)
	var b strings.Builder
	lastDash := false
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			lastDash = false
		} else if !lastDash && b.Len() > 0 {
			b.WriteByte('-')
			lastDash = true
		}
	}
	return trimSlug(strings.Trim(b.String(), "-"))
}

// loadCourseData, ders geçmişini okur ve her ders için son dönem şubelerini
// search.json'dan çıkarır.
func (b *Builder) loadCourseData(terms []termRow) error {
	b.courses = map[string]*histCourse{}
	b.courseSects = map[string][]sectRow{}

	// Tüm branş tarih dosyalarını oku.
	histDir := filepath.Join(b.root, "data", "history", "courses")
	entries, err := os.ReadDir(histDir)
	if err != nil {
		return fmt.Errorf("history/courses okunamadı: %w", err)
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		var raw map[string]json.RawMessage
		if err := readJSON(filepath.Join(histDir, e.Name()), &raw); err != nil {
			return fmt.Errorf("%s: %w", e.Name(), err)
		}
		for code, r := range raw {
			var hc histCourse
			if err := json.Unmarshal(r, &hc); err != nil {
				return fmt.Errorf("%s/%s: %w", e.Name(), code, err)
			}
			// terms haricinde rows'ları da çöz.
			var full struct {
				Name  string   `json:"name"`
				Terms []string `json:"terms"`
				Rows  [][]any  `json:"rows"`
			}
			if err := json.Unmarshal(r, &full); err != nil {
				return fmt.Errorf("%s/%s rows: %w", e.Name(), code, err)
			}
			hc.Name = full.Name
			hc.Terms = full.Terms
			for _, row := range full.Rows {
				if len(row) >= 5 {
					hr := histCourseRow{}
					if s, ok := row[0].(string); ok {
						hr.Term = s
					}
					if s, ok := row[1].(string); ok {
						hr.Instructor = s
					}
					switch v := row[2].(type) {
					case float64:
						hr.Capacity = int(v)
					}
					switch v := row[3].(type) {
					case float64:
						hr.Enrolled = int(v)
					}
					if s, ok := row[4].(string); ok {
						hr.Days = s
					}
					hc.Rows = append(hc.Rows, hr)
				}
			}
			b.courses[code] = &hc
		}
	}

	// Her ders için search.json'daki son dönemi bul, grup yap.
	want := map[string][]string{} // slug -> [codes...]
	for code, hc := range b.courses {
		// En güncel dönemi bul. history dosyasındaki sıra garanti değil
		// (bugün yeniden eskiye); kronolojik anahtarla en yeniyi seç.
		slug := ""
		for _, t := range hc.Terms {
			if slug == "" || term.SortKey(t) > term.SortKey(slug) {
				slug = t
			}
		}
		if slug == "" {
			// Dönem listesi tarih dosyasında bozuk; ders sayfası şube tablosuz olacak.
			continue
		}
		want[slug] = append(want[slug], code)
	}

	// Her slug için search.json'dan CRN satırlarını oku.
	for slug, codes := range want {
		var rows [][]json.RawMessage
		p := filepath.Join(b.root, "data", "terms", slug, "search.json")
		if _, err := os.Stat(p); os.IsNotExist(err) {
			continue
		}
		if err := readJSON(p, &rows); err != nil {
			continue
		}
		codeSet := map[string]bool{}
		for _, c := range codes {
			codeSet[c] = true
		}
		for _, r := range rows {
			if len(r) < 8 {
				continue
			}
			var code, crn, name, branch, instr, when string
			json.Unmarshal(r[0], &crn)
			json.Unmarshal(r[1], &code)
			json.Unmarshal(r[2], &name)
			json.Unmarshal(r[3], &branch)
			json.Unmarshal(r[4], &instr)
			json.Unmarshal(r[5], &when)
			if !codeSet[code] {
				continue
			}
			var cap, enr float64
			json.Unmarshal(r[6], &cap)
			json.Unmarshal(r[7], &enr)
			b.courseSects[code] = append(b.courseSects[code], sectRow{
				CRN: crn, Code: code, Name: name, Branch: branch,
				Instructor: instr, When: when, Capacity: int(cap), Enrolled: int(enr),
			})
		}
	}

	return nil
}

// writeCoursePage, tek bir ders için sayfa üretir.
func (b *Builder) writeCoursePage(code, slug string, instrSlugs map[string]string, termLabels map[string]string) error {
	hc := b.courses[code]
	if hc == nil {
		return fmt.Errorf("ders bulunamadı: %s", code)
	}

	canonical := fmt.Sprintf("%s/ders/%s/", baseURL, slug)
	title, desc := b.courseMeta(code, hc, termLabels)
	branch := code
	if idx := strings.IndexByte(code, ' '); idx > 0 {
		branch = code[:idx]
	}

	// Course şeması: ad, ders kodu, açıklama ve sağlayıcı. AggregateRating
	// bilinçli olarak yok (üçüncü taraf puanlarını kendi sitende toplamak
	// manuel işlem riski taşır).
	jsonld := jsonldScript([]any{
		map[string]any{
			"@context":    "https://schema.org",
			"@type":       "Course",
			"@id":         canonical + "#course",
			"url":         canonical,
			"name":        code + " " + hc.Name,
			"courseCode":  code,
			"description": desc,
			"inLanguage":  map[bool]string{true: "en", false: "tr-TR"}[b.l.Code == "en"],
			"provider":    map[string]string{"@type": "CollegeOrUniversity", "name": "İstanbul Teknik Üniversitesi", "url": "https://www.itu.edu.tr/"},
		},
		map[string]any{
			"@context": "https://schema.org", "@type": "BreadcrumbList",
			"itemListElement": []any{
				map[string]any{"@type": "ListItem", "position": 1, "name": b.l.CrumbHome, "item": baseURL + "/"},
				map[string]any{"@type": "ListItem", "position": 2, "name": branch, "item": baseURL + "/brans/" + branch + "/"},
				map[string]any{"@type": "ListItem", "position": 3, "name": code, "item": canonical},
			},
		},
	})

	// Son dönem şube tablosu.
	var sectHTML string
	if sects, ok := b.courseSects[code]; ok && len(sects) > 0 {
		var rows []string
		for _, s := range sects {
			rows = append(rows, fmt.Sprintf(
				`<tr><td>%s</td><td>%s</td><td>%s</td><td>%d/%d</td></tr>`,
				template.HTMLEscapeString(s.CRN),
				instrLink(s.Instructor, instrSlugs),
				template.HTMLEscapeString(s.When),
				s.Capacity, s.Enrolled,
			))
		}
		sectHTML = `<section class="seo-card seo-sects-card"><h2>` + template.HTMLEscapeString(b.l.CourseSectHead) + `</h2>` +
			`<div class="seo-tablewrap"><table class="seo-table"><thead><tr><th>` + template.HTMLEscapeString(b.l.CourseSectCRN) + `</th><th>` +
			template.HTMLEscapeString(b.l.CourseSectInstr) + `</th><th>` + template.HTMLEscapeString(b.l.CourseSectTime) + `</th><th>` +
			template.HTMLEscapeString(b.l.CourseSectCap) + `</th></tr></thead><tbody>` +
			strings.Join(rows, "") + `</tbody></table></div></section>`
	}

	// Kontenjan serisi (yalnızca veri varsa).
	var quotaHTML string
	if qSects, _ := b.courseSects[code]; len(qSects) > 0 {
		for _, s := range qSects {
			if pl := quotaSparkline(b.quotaSeries[s.CRN]); pl != "" {
				quotaHTML += fmt.Sprintf(`<span class="seo-spark-wrap">%s <code>%s</code> %d/%d</span>`,
					pl, s.CRN, s.Capacity, s.Enrolled)
			}
		}
	}
	if quotaHTML != "" {
		quotaHTML = `<h2>` + template.HTMLEscapeString(b.l.CourseQuotaHead) + `</h2><p class="seo-spark-line">` + quotaHTML + `</p>`
	}
	gradesHTML := renderCourseGrades(b.l, b.gradesIndex[code])
	if gradesHTML != "" {
		gradesHTML = `<section class="seo-card seo-grades-card">` + gradesHTML + `</section>`
	}

	var summaryHTML string
	if sum := b.courseSummary(code, hc, termLabels); sum != "" {
		summaryHTML = `<p class="seo-summary">` + template.HTMLEscapeString(sum) + `</p>`
	}

	// Dönem geçmişi.
	var histRows []string
	for _, r := range hc.Rows {
		label := r.Term
		if l, ok := termLabels[r.Term]; ok {
			label = l
		}
		histRows = append(histRows, fmt.Sprintf(
			`<tr><td><a href="/dersler/%s/">%s</a></td><td>%s</td><td>%d</td><td>%d</td></tr>`,
			template.HTMLEscapeString(r.Term),
			template.HTMLEscapeString(label),
			instrLink(r.Instructor, instrSlugs),
			r.Capacity, r.Enrolled,
		))
	}

	appDetailSlug := strings.Join(strings.Fields(code), "-")
	ctaOpenLabel, ctaProgramLabel := "Canlı uygulamada aç", "Programıma ekle"
	if b.l.Code == "en" {
		ctaOpenLabel, ctaProgramLabel = "Open in live app", "Add to schedule"
	}
	ctaBarHTML := fmt.Sprintf(`<div class="seo-cta-bar">`+
		`<a class="btn-primary seo-cta-primary" %s>%s</a>`+
		`<a class="btn-ghost seo-cta-secondary" href="/#program" rel="nofollow">%s</a>`+
		`</div>`,
		appLinkAttrs("/#ders/"+appDetailSlug),
		template.HTMLEscapeString(ctaOpenLabel),
		template.HTMLEscapeString(ctaProgramLabel),
	)

	heroHTML := `<header class="seo-hero">` +
		fmt.Sprintf(`<h1>%s</h1>`, template.HTMLEscapeString(code)) +
		fmt.Sprintf(`<p class="lead">%s</p>`, template.HTMLEscapeString(hc.Name)) +
		summaryHTML +
		ctaBarHTML +
		`</header>`

	statsCardHTML := `<div class="seo-card seo-summary-card"><dl class="seo-stats">` +
		fmt.Sprintf(`<div><dt>%s</dt><dd>%d</dd></div>`, template.HTMLEscapeString(b.l.CourseStatTerms), len(hc.Terms)) +
		b.catalogStatsHTML(code) +
		`</dl></div>`

	examsHTML := b.renderCourseExams(code)

	content := template.HTML(buildContent(
		fmt.Sprintf(`<nav class="crumb" aria-label="Breadcrumb"><a href="/">%s</a> › <a href="/brans/%s/">%s</a> › <span>%s</span></nav>`,
			template.HTMLEscapeString(b.l.CrumbHome), template.HTMLEscapeString(branch), template.HTMLEscapeString(branch), template.HTMLEscapeString(code)),
		heroHTML,
		statsCardHTML,
		examsHTML,
		sectHTML,
		gradesHTML,
		b.renderCourseInstructorCompare(code, termLabels),
		quotaHTML,
		`<h2>`+template.HTMLEscapeString(b.l.CourseHistHead)+`</h2>`,
		`<div class="seo-tablewrap"><table class="seo-table"><thead><tr><th>`+template.HTMLEscapeString(b.l.CourseHistTerm)+`</th><th>`+
			template.HTMLEscapeString(b.l.CourseHistInstr)+`</th><th>`+template.HTMLEscapeString(b.l.CourseHistCap)+`</th><th>`+
			template.HTMLEscapeString(b.l.CourseHistEnr)+`</th></tr></thead><tbody>`+
			strings.Join(histRows, "")+`</tbody></table></div>`,
		b.renderCourseCatalog(code, hc.Name),
		b.renderCoursePrereqs(code),
		b.renderCourseCurricula(code),
		b.renderSimilarCourses(code),
	))

	var opts []pageOpts
	if isPlaceholderCourseCode(code) {
		opts = append(opts, pageOpts{NoIndex: true})
	}
	return b.writePage(filepath.Join(b.outRoot, "ders", slug, "index.html"),
		title, desc, canonical, fmtDate(b.index.ScrapedAt), content, jsonld, false, opts...)
}

// instrLink, hoca alanı için bağlantı(lar) üretir: "A , / B" gibi çok hocalı
// alanları kişilere ayırır, sayfası olanı bağlar; "-", "--", "***" gibi yer
// tutucular sakin bir "belirtilmemiş" olarak görünür.
func instrLink(name string, instrSlugs map[string]string) string {
	names := splitInstructorNames(name)
	if len(names) == 0 {
		return `<span class="ip-muted">belirtilmemiş</span>`
	}
	var parts []string
	for _, n := range names {
		if slug, ok := instrSlugs[n]; ok {
			parts = append(parts, fmt.Sprintf(`<a href="/hoca/%s/">%s</a>`, slug, template.HTMLEscapeString(n)))
		} else {
			parts = append(parts, template.HTMLEscapeString(n))
		}
	}
	return strings.Join(parts, ", ")
}

// --- sıralı anahtar yardımcıları ---

func sortedKeys(m any) []string {
	switch m := m.(type) {
	case map[string]*branchAgg:
		out := make([]string, 0, len(m))
		for k := range m {
			out = append(out, k)
		}
		sort.Strings(out)
		return out
	case map[string]struct{}:
		out := make([]string, 0, len(m))
		for k := range m {
			out = append(out, k)
		}
		sort.Strings(out)
		return out
	}
	return nil
}
