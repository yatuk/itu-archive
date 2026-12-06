// Package validate, docs/data altındaki üretilmiş verinin bütünlüğünü denetler.
//
// Amaç, kazıyıcının sessizce bozuk veri yazmasını yakalamak: CRN çakışması,
// kapasitesinden fazla yazılan, önşart grafiğinde olmayan düğüme giden kenar,
// geçmiş indeksinde dosyası olmayan ders... Workflow'a eklenip her taramada
// koşturulabilir; hatalar sıfırdan farklı çıkış koduyla döner, uyarılar yalnızca
// raporlanır.
package validate

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"itu-scraper/internal/catalog"
	"itu-scraper/internal/curriculum"
	"itu-scraper/internal/model"
	"itu-scraper/internal/quota"
	"itu-scraper/internal/takvim"
)

// Result, denetim çıktısı.
type Result struct {
	Errors   []string
	Warnings []string
}

// LandingSlugs, internal/site'taki LandingSlugs() ile aynı kalmalı: kök
// dizinde <slug>/index.html olarak üretilen tüm sayfaların listesi. Elle
// senkron tutulur çünkü internal/validate, üretim koduna (internal/site)
// bağımlı olmadan CI'da çalışabilmeli; internal/site/landing_sync_test.go
// bu iki listeyi karşılaştırıp drift olursa testi kırar.
var LandingSlugs = []string{
	"ders-plani", "gano-hesaplama", "not-ortalamasi", "ders-programi",
	"ders-programi-olustur", "kontenjan", "ders-secimi", "onsart-haritasi",
	"sinav-programi", "akademik-takvim", "ders-arsivi",
	"ders-kaydi-nasil-yapilir", "ders-programi-nasil-hazirlanir", "terimler-sozlugu",
	"bolumler", "hoca", "not-dagilimi",
}

func (r *Result) errf(format string, args ...any) {
	r.Errors = append(r.Errors, fmt.Sprintf(format, args...))
}

func (r *Result) warnf(format string, args ...any) {
	r.Warnings = append(r.Warnings, fmt.Sprintf(format, args...))
}

// All, tüm veriyi denetler. skipSite true ise üretilen SEO sayfalarının
// denetimi atlanır — sayfalar ayrı bir adımda (cmd/site) üretilmediğinde
// (ör. scrape CI yalnızca veri çektiğinde) bu kontrol anlamsız hata üretir.
func All(root string, skipSite bool) *Result {
	res := &Result{}
	terms := filepath.Join(root, "data", "terms")

	entries, err := os.ReadDir(terms)
	if err != nil {
		res.errf("data/terms okunamadı: %v", err)
		return res
	}

	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		res.checkTerm(filepath.Join(terms, e.Name()), e.Name())
	}

	res.checkHistory(root)
	res.checkPrereq(root)
	res.checkExams(root)
	res.checkQuota(root)
	res.checkCurriculum(root)
	res.checkIndex(root)
	res.checkCalendar(root)
	res.checkCatalog(root)
	res.checkGrades(root)
	res.checkDefinitions(root)
	res.checkHocametre(root)
	res.checkStatus(root)
	if !skipSite {
		res.checkSitePages(root)
	}
	return res
}

func readJSON(path string, v any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

// checkTerm, tek bir dönemin branş dosyalarını, meta'sını ve arama indeksini
// denetler.
func (r *Result) checkTerm(dir, slug string) {
	branchDir := filepath.Join(dir, "branches")
	files, err := os.ReadDir(branchDir)
	if err != nil {
		r.errf("%s: branches klasörü okunamadı: %v", slug, err)
		return
	}

	var meta model.TermMeta
	if err := readJSON(filepath.Join(dir, "meta.json"), &meta); err != nil {
		r.errf("%s: meta.json okunamadı: %v", slug, err)
		return
	}

	total := 0
	for _, bf := range files {
		if !strings.HasSuffix(bf.Name(), ".json") {
			continue
		}
		var secs []model.Section
		if err := readJSON(filepath.Join(branchDir, bf.Name()), &secs); err != nil {
			r.errf("%s/%s: çözümlenemedi: %v", slug, bf.Name(), err)
			continue
		}
		branch := strings.TrimSuffix(bf.Name(), ".json")
		seen := map[string]struct{}{}
		for i, s := range secs {
			if s.CRN == "" {
				r.errf("%s/%s: satır %d: CRN boş", slug, branch, i)
			}
			if s.Code == "" {
				r.errf("%s/%s: CRN %q: ders kodu boş", slug, branch, s.CRN)
			}
			if s.Branch != branch {
				r.errf("%s/%s: CRN %q: branş alanı %q dosya adıyla uyuşmuyor", slug, branch, s.CRN, s.Branch)
			}
			if s.Code != "" && !strings.HasPrefix(s.Code, branch) {
				r.warnf("%s/%s: CRN %q: kod %q branş %q ile başlamıyor", slug, branch, s.CRN, s.Code, branch)
			}
			if len(s.Days) != len(s.Times) || len(s.Days) != len(s.Buildings) {
				// Günü olmayan saatli dersler (çevrimiçi/asenkron) meşru; bu yüzden
				// hata değil, not.
				r.warnf("%s/%s: CRN %q: oturum dizileri farklı uzunlukta (gün %d, saat %d, bina %d)",
					slug, branch, s.CRN, len(s.Days), len(s.Times), len(s.Buildings))
			}
			// Derslik (oda) numarası OBS'de sıkça yayınlanmaz; hiç yoksa bu
			// beklenen bir durumdur, ayrı ve daha nadir görülmesi gereken bir
			// uyarıya ayrılır ki gerçek bir tutarsızlık 53 binin altında kaybolmasın.
			if len(s.Rooms) > 0 && len(s.Rooms) != len(s.Days) {
				r.warnf("%s/%s: CRN %q: derslik dizisi diğerleriyle uyuşmuyor (gün %d, derslik %d)",
					slug, branch, s.CRN, len(s.Days), len(s.Rooms))
			}
			if s.Capacity > 0 && s.Enrolled > s.Capacity {
				r.warnf("%s/%s: CRN %q: yazılan (%d) kontenjandan (%d) fazla", slug, branch, s.CRN, s.Enrolled, s.Capacity)
			}
			// programs elemanları tekil program kodu olmalı; virgüllü/ayraçlı
			// eleman "alabilen program" filtresinin gruplu gelmesi demektir.
			for _, p := range s.Programs {
				if strings.ContainsAny(p, ",;|") {
					r.errf("%s/%s: CRN %q: gruplu program kodu %q", slug, branch, s.CRN, p)
				}
			}
			if _, dup := seen[s.CRN]; dup {
				r.errf("%s/%s: CRN %q birden çok kez geçiyor", slug, branch, s.CRN)
			}
			seen[s.CRN] = struct{}{}
		}
		total += len(secs)
	}

	if total != meta.Sections {
		r.errf("%s: meta.json %d şube diyor, branş dosyalarında %d var", slug, meta.Sections, total)
	}

	var search []json.RawMessage
	if err := readJSON(filepath.Join(dir, "search.json"), &search); err == nil {
		if len(search) != total {
			r.errf("%s: search.json %d kayıt, branş dosyalarında %d", slug, len(search), total)
		}
	}
}

// checkHistory, ders ve öğretim üyesi geçmiş indekslerini dosyalara bağlar.
func (r *Result) checkHistory(root string) {
	histDir := filepath.Join(root, "data", "history")

	var codes [][]any
	if err := readJSON(filepath.Join(histDir, "codes.json"), &codes); err != nil {
		r.errf("history/codes.json okunamadı: %v", err)
	} else {
		coursesCache := map[string]map[string]*historyCourse{}
		coursesMissing := map[string]bool{}
		for _, c := range codes {
			if len(c) < 3 {
				r.errf("history/codes.json: hatalı satır %v", c)
				continue
			}
			code, branch := fmt.Sprint(c[0]), fmt.Sprint(c[2])
			all, ok := coursesCache[branch]
			if !ok && !coursesMissing[branch] {
				if err := readJSON(filepath.Join(histDir, "courses", branch+".json"), &all); err != nil {
					coursesMissing[branch] = true
				} else {
					coursesCache[branch] = all
				}
			}
			if coursesMissing[branch] {
				r.errf("history: %q (%s) için branş dosyası yok", code, branch)
				continue
			}
			if _, ok := all[code]; !ok {
				r.errf("history: %q, %s.json içinde yok", code, branch)
			}
		}
	}

	var names [][]any
	if err := readJSON(filepath.Join(histDir, "names.json"), &names); err != nil {
		r.errf("history/names.json okunamadı: %v", err)
	} else {
		instCache := map[string]map[string]*historyInstructor{}
		instMissing := map[string]bool{}
		for _, n := range names {
			if len(n) < 3 {
				r.errf("history/names.json: hatalı satır %v", n)
				continue
			}
			name, bucket := fmt.Sprint(n[0]), fmt.Sprint(n[1])
			// Ayrışma hatası geri dönerse gruplu isim (virgüllü tek satır)
			// burada yakalanır. Ham şube verisindeki virgüllü instructor
			// alanına dokunulmaz — orada virgül yasal (ortak ders).
			if strings.ContainsAny(name, ",;|") {
				r.errf("history/names.json: gruplu isim %q (ayrışma hatası geri döndü)", name)
			}
			all, ok := instCache[bucket]
			if !ok && !instMissing[bucket] {
				if err := readJSON(filepath.Join(histDir, "instructors", bucket+".json"), &all); err != nil {
					instMissing[bucket] = true
				} else {
					instCache[bucket] = all
					for k := range all {
						if strings.ContainsAny(k, ",;|") {
							r.errf("history: %q (%s) dosyasında gruplu isim anahtarı", k, bucket)
						}
					}
				}
			}
			if instMissing[bucket] {
				r.errf("history: %q (%s) için harf dosyası yok", name, bucket)
				continue
			}
			if _, ok := all[name]; !ok {
				r.errf("history: %q, %s.json içinde yok", name, bucket)
			}
		}
	}
}

// checkCalendar, takvim dosyalarının içini denetler: en az bir etkinlik
// olmalı, her etkinlikte date ve remaining alanları dolu olmalı — sessizce
// boş takvim yazılmasını yakalar. (Biçim katılığına gitmez: tarih çözümleme
// esnekliği frontend'de calendarDayState'te.) start/end alanı yazılmışsa
// geçerli ISO olmalı — takvim uygulamasına aktarım (.ics) bozuk tarihle
// çıktı üretmesin.
func (r *Result) checkCalendar(root string) {
	calDir := filepath.Join(root, "data", "calendar")
	entries, err := os.ReadDir(calDir)
	if err != nil {
		if os.IsNotExist(err) {
			return
		}
		r.errf("data/calendar okunamadı: %v", err)
		return
	}
	// Üst düzeydeki <yearId>.json'lar + tür alt dizinleri (calendar/<tür>/).
	var files []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".json") {
			files = append(files, filepath.Join(calDir, e.Name()))
		} else if e.IsDir() {
			sub, err := os.ReadDir(filepath.Join(calDir, e.Name()))
			if err != nil {
				continue
			}
			for _, se := range sub {
				if strings.HasSuffix(se.Name(), ".json") {
					files = append(files, filepath.Join(calDir, e.Name(), se.Name()))
				}
			}
		}
	}
	for _, f := range files {
		rel := strings.TrimPrefix(f, calDir+string(filepath.Separator))
		var cal struct {
			Events []struct {
				Date      string
				Remaining string
				Start     string
				End       string
			}
		}
		if err := readJSON(f, &cal); err != nil {
			r.errf("calendar/%s: çözümlenemedi: %v", rel, err)
			continue
		}
		if len(cal.Events) == 0 {
			r.errf("calendar/%s: hiç etkinlik yok", rel)
			continue
		}
		for i, ev := range cal.Events {
			date := strings.TrimSpace(ev.Date)
			if date == "" {
				r.errf("calendar/%s: etkinlik %d: date boş", rel, i)
			}
			// Kaynak tablonun başlık satırı etkinlik olarak kazınmışsa yakala
			// ("Bahar Dönemi | Tarih | Kalan Gün"). Kazıyıcı atlamalı, backfill
			// kalıntıları temizler.
			if takvim.HeaderDate(date) {
				r.errf("calendar/%s: etkinlik %d: başlık satırı etkinlik olarak kazınmış (%q)", rel, i, date)
			} else if date != "" {
				// Tarih Türkçe biçimde olmalı; çözümlenemiyorsa üretim hatasıdır
				// (tarayıcı ve .ics ayrıştırıcıları aynı desenleri kullanır).
				if _, _, ok := takvim.ParseTRRange(date); !ok {
					r.errf("calendar/%s: etkinlik %d: tarih çözümlenemedi (%q)", rel, i, date)
				}
			}
			if strings.TrimSpace(ev.Remaining) == "" {
				r.errf("calendar/%s: etkinlik %d: remaining boş", rel, i)
			}
			// start/end varsa ISO "2006-01-02" olmalı (scraper artık yazıyor).
			if ev.Start != "" || ev.End != "" {
				for _, v := range []string{ev.Start, ev.End} {
					if v != "" {
						if _, err := time.Parse("2006-01-02", v); err != nil {
							r.errf("calendar/%s: etkinlik %d: geçersiz ISO tarih %q", rel, i, v)
						}
					}
				}
				if ev.Start != "" && ev.End != "" && ev.End < ev.Start {
					r.errf("calendar/%s: etkinlik %d: end, start'tan önce (%s < %s)", rel, i, ev.End, ev.Start)
				}
			}
		}
	}
}

// Denklik kodu biçimi: "BIL 105", "BLG102E" gibi branş + sayısal (Faz 3.5).
var catalogCodeRe = regexp.MustCompile(`^[A-ZÇĞİÖŞÜ]{2,5}\s*\d{2,4}`)

// checkCatalog, katalog kayıtlarının bütünlüğünü denetler: dosya adı branşla
// eşleşmeli, kod kopya olmamalı, kaydın code alanı anahtarla aynı olmalı.
// Katalog verisi opsiyoneldir — veri yoksa (dizin yok) atlanır, site onsuz
// çalışır.
func (r *Result) checkCatalog(root string) {
	catDir := filepath.Join(root, "data", "catalog")
	entries, err := os.ReadDir(catDir)
	if err != nil {
		if os.IsNotExist(err) {
			return
		}
		r.errf("data/catalog okunamadı: %v", err)
		return
	}
	// Katalog tüm kodları kapsamak zorunda değil (DersKatalog'ta olmayan dersler
	// yasal); ancak kod önşart grafiğinde de geçmiyorsa muhtemelen yanlış aile —
	// uyarı, hata değil.
	var g model.PrereqGraph
	graphOK := readJSON(filepath.Join(root, "data", "prereq", "graph.json"), &g) == nil
	graphCodes := map[string]bool{}
	if graphOK {
		for _, n := range g.Nodes {
			graphCodes[n.Code] = true
		}
	}

	seen := map[string]bool{}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") || e.Name() == "index.json" {
			continue
		}
		branch := strings.TrimSuffix(e.Name(), ".json")
		var m map[string]catalog.Entry
		if err := readJSON(filepath.Join(catDir, e.Name()), &m); err != nil {
			r.errf("catalog/%s: çözümlenemedi: %v", e.Name(), err)
			continue
		}
		for code, ent := range m {
			if ent.Code != code {
				r.errf("catalog/%s: %q anahtarının içindeki code %q", e.Name(), code, ent.Code)
			}
			if !strings.HasPrefix(code, branch) {
				r.errf("catalog/%s: %q kodu branş %q ile başlamıyor", e.Name(), code, branch)
			}
			if seen[code] {
				r.errf("catalog: %q kodu birden çok dosyada", code)
			}
			if graphOK && !graphCodes[code] {
				r.warnf("catalog: %q kodu önşart grafiğinde yok", code)
			}
			// Faz 3.5: weeklyPlan haftaları 1-14 ve konu dolu; denklik kodları düzgün.
			for _, w := range ent.WeeklyPlan {
				if w.Week < 1 || w.Week > 14 {
					r.errf("catalog/%s: %q weeklyPlan hafta %d (1-14 arası beklenir)", e.Name(), code, w.Week)
				}
				if w.Topic == "" {
					r.errf("catalog/%s: %q weeklyPlan hafta %d konusu boş", e.Name(), code, w.Week)
				}
			}
			for _, eq := range ent.Equivalents {
				if !catalogCodeRe.MatchString(eq) {
					r.errf("catalog/%s: %q denklik kodu biçimi bozuk: %q", e.Name(), code, eq)
				}
			}
			seen[code] = true
		}
	}
}

// checkGrades, not dağılımı dosyalarının bütünlüğünü denetler: dosya adı
// branşla eşleşmeli, toplam ile kişi sayıları tutarlı olmalı, toplam ≥ 10
// (etik sınır) ve <10 kişilik kayıt bulunmamalı. Veri opsiyoneldir — dizin
// yoksa atlanır.
func (r *Result) checkGrades(root string) {
	dir := filepath.Join(root, "data", "grades")
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return
		}
		r.errf("data/grades okunamadı: %v", err)
		return
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") || e.Name() == "index.json" {
			continue
		}
		branch := strings.TrimSuffix(e.Name(), ".json")
		var list []struct {
			Code   string         `json:"code"`
			Total  int            `json:"total"`
			Grades map[string]int `json:"grades"`
		}
		if err := readJSON(filepath.Join(dir, e.Name()), &list); err != nil {
			r.errf("grades/%s: çözümlenemedi: %v", e.Name(), err)
			continue
		}
		for i, g := range list {
			if !strings.HasPrefix(g.Code, branch) {
				r.errf("grades/%s: kayıt %d: kod %q branş %q ile başlamıyor", e.Name(), i, g.Code, branch)
			}
			if g.Total < 10 {
				r.errf("grades/%s: kayıt %d: %q toplam %d — 10 altı (etik sınır)", e.Name(), i, g.Code, g.Total)
			}
			sum := 0
			for _, n := range g.Grades {
				sum += n
			}
			if sum > g.Total {
				r.errf("grades/%s: kayıt %d: %q kişi toplamı (%d) totalden (%d) fazla", e.Name(), i, g.Code, sum, g.Total)
			}
		}
	}
}

// checkHocametre, hoca puanı özetini hafifçe denetler: geçerli JSON, fetchedAt
// ayrıştırılabilir, her ortalama 1..5. Dosya opsiyoneldir — yoksa atlanır.
func (r *Result) checkHocametre(root string) {
	path := filepath.Join(root, "data", "hocametre.json")
	if _, err := os.Stat(path); err != nil {
		if os.IsNotExist(err) {
			return
		}
		r.errf("hocametre.json okunamadı: %v", err)
		return
	}
	var doc struct {
		FetchedAt   string `json:"fetchedAt"`
		Instructors []struct {
			Key     string `json:"key"`
			Ratings map[string]struct {
				Avg float64 `json:"avg"`
				N   int     `json:"n"`
			} `json:"ratings"`
		} `json:"instructors"`
	}
	if err := readJSON(path, &doc); err != nil {
		r.errf("hocametre.json: çözümlenemedi: %v", err)
		return
	}
	if _, err := time.Parse(time.RFC3339, doc.FetchedAt); err != nil {
		r.errf("hocametre.json: fetchedAt %q ayrıştırılamadı", doc.FetchedAt)
	}
	for _, in := range doc.Instructors {
		for name, rt := range in.Ratings {
			if rt.Avg < 1 || rt.Avg > 5 || rt.N < 1 {
				r.errf("hocametre.json: %q/%s: avg %v (1..5 olmalı), n %d", in.Key, name, rt.Avg, rt.N)
			}
		}
	}
}

// checkDefinitions, resmî tanım dosyalarını (buildings, programs) denetler:
// kodlar boş olmamalı, tekrarsız olmalı, buildings kodları şube verisinde
// kullanılan kodlarla çakışmalı. Dosyalar opsiyoneldir — yoksa atlanır.
func (r *Result) checkDefinitions(root string) {
	var buildings []struct {
		Code string `json:"code"`
		Name string `json:"name"`
	}
	if err := readJSON(filepath.Join(root, "data", "buildings.json"), &buildings); err == nil {
		seen := map[string]bool{}
		for _, b := range buildings {
			if b.Code == "" || b.Name == "" {
				r.errf("buildings.json: boş kayıt %+v", b)
			}
			if seen[b.Code] {
				r.errf("buildings.json: %q kodu tekrar", b.Code)
			}
			seen[b.Code] = true
		}
	}

	var programs struct {
		Programs []struct {
			Code  string `json:"code"`
			Name  string `json:"name"`
			Level int    `json:"level"`
		} `json:"programs"`
	}
	if err := readJSON(filepath.Join(root, "data", "programs.json"), &programs); err == nil {
		seen := map[string]bool{}
		for _, p := range programs.Programs {
			if p.Code == "" || p.Name == "" {
				r.errf("programs.json: boş kayıt %+v", p)
			}
			if seen[p.Code] {
				r.errf("programs.json: %q kodu tekrar", p.Code)
			}
			seen[p.Code] = true
		}
	}
}

// checkPrereq, önşart grafiğindeki kenarların hep var olan düğümlere gittiğini
// ve üst düzey kaynak/provenance alanlarının tutarlı olduğunu denetler.
// Hem ince (slim: kenarlarda yalnızca from/to + üst düzey branchSources/provenance)
// hem de eski (per-edge sourceUrl/verifiedAt) biçimle uyumludur.
func (r *Result) checkPrereq(root string) {
	var g model.PrereqGraph
	if err := readJSON(filepath.Join(root, "data", "prereq", "graph.json"), &g); err != nil {
		r.errf("prereq/graph.json okunamadı: %v", err)
		return
	}
	r.checkPrereqGraph(&g)
}

func (r *Result) checkPrereqGraph(g *model.PrereqGraph) {
	r.checkPartial("prereq/graph.json", g.Partial, g.FailedBranches)
	if g.GeneratedAt != "" {
		if _, err := time.Parse(time.RFC3339, g.GeneratedAt); err != nil {
			r.errf("prereq/graph.json: generatedAt %q geçerli RFC3339 değil", g.GeneratedAt)
		}
	}
	if g.SchemaVersion > 0 || g.Provenance.Endpoint != "" || g.Provenance.Provider != "" {
		if g.Provenance.LastSuccessfulAt == "" {
			r.errf("prereq/graph.json: provenance.lastSuccessfulAt eksik")
		} else if _, err := time.Parse(time.RFC3339, g.Provenance.LastSuccessfulAt); err != nil {
			r.errf("prereq/graph.json: provenance.lastSuccessfulAt %q geçerli RFC3339 değil", g.Provenance.LastSuccessfulAt)
		}
	}
	for branch, u := range g.BranchSources {
		if !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://") {
			r.errf("prereq/graph.json: branchSources[%q] geçersiz URL %q", branch, u)
		}
	}

	seen := map[string]bool{}
	nodeBranch := map[string]string{}
	for _, n := range g.Nodes {
		if seen[n.Code] {
			r.errf("prereq: %q iki kez düğüm olarak var", n.Code)
		}
		seen[n.Code] = true
		br := n.Branch
		if br == "" {
			if i := strings.IndexByte(n.Code, ' '); i > 0 {
				br = n.Code[:i]
			} else {
				br = n.Code
			}
		}
		nodeBranch[n.Code] = br
	}
	hasBranchSources := len(g.BranchSources) > 0
	for _, e := range g.Edges {
		if !seen[e.From] {
			r.errf("prereq: %q kenarından gelen düğüm grafikte yok (→ %s)", e.From, e.To)
		}
		if !seen[e.To] {
			r.errf("prereq: %q kenarının hedefi grafikte yok (%s →)", e.To, e.From)
		}
		if e.From == e.To {
			r.errf("prereq: %q kendi kendine kenar", e.From)
		}
		if hasBranchSources && e.SourceURL == "" && g.BranchSources[nodeBranch[e.To]] == "" {
			r.errf("prereq: %s → %s kenarı için kaynak URL yok (branchSources[%q] boş)", e.From, e.To, nodeBranch[e.To])
		}
	}
}

// checkExams, sınav dosyasının kendi dönem meta/verisiyle uyuştuğunu ve
// kısmi tarama bilgisinin kaybolmadığını denetler. OBS sınav ucunda dönem
// parametresi olmadığı için bu kontrol yanlış etiketlenmiş eski dönem
// verisini ikinci kez, yayın öncesi yakalar.
func (r *Result) checkExams(root string) {
	dir := filepath.Join(root, "data", "exams")
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return
		}
		r.errf("data/exams okunamadı: %v", err)
		return
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		slug := strings.TrimSuffix(e.Name(), ".json")
		var sched model.ExamSchedule
		if err := readJSON(filepath.Join(dir, e.Name()), &sched); err != nil {
			r.errf("exams/%s: çözümlenemedi: %v", e.Name(), err)
			continue
		}
		if sched.Slug != slug {
			r.errf("exams/%s: slug %q dosya adıyla uyuşmuyor", e.Name(), sched.Slug)
		}
		r.checkPartial("exams/"+e.Name(), sched.Partial, sched.FailedBranches)

		var meta model.TermMeta
		if err := readJSON(filepath.Join(root, "data", "terms", slug, "meta.json"), &meta); err != nil {
			r.errf("exams/%s: dönem meta.json okunamadı: %v", e.Name(), err)
			continue
		}
		if sched.Term != meta.Term {
			r.errf("exams/%s: dönem etiketi %q, meta.json %q", e.Name(), sched.Term, meta.Term)
		}

		known := map[string]bool{}
		branchDir := filepath.Join(root, "data", "terms", slug, "branches")
		if files, err := os.ReadDir(branchDir); err == nil {
			for _, f := range files {
				if f.IsDir() || !strings.HasSuffix(f.Name(), ".json") {
					continue
				}
				var sections []model.Section
				if readJSON(filepath.Join(branchDir, f.Name()), &sections) == nil {
					for _, section := range sections {
						known[section.CRN] = true
					}
				}
			}
		}
		if len(sched.Exams) == 0 || len(known) == 0 {
			r.errf("exams/%s: dönem/CRN uyumu doğrulanamadı", e.Name())
			continue
		}
		matched := 0
		for _, exam := range sched.Exams {
			if known[exam.CRN] {
				matched++
			}
		}
		overlap := float64(matched) / float64(len(sched.Exams))
		if overlap < 0.40 {
			r.errf("exams/%s: CRN'lerin yalnızca %%%.0f'i dönem derslerinde; başka dönem verisi olabilir", e.Name(), overlap*100)
		}
	}
}

func (r *Result) checkPartial(source string, partial bool, failed []string) {
	if partial != (len(failed) > 0) {
		r.errf("%s: partial=%v ama failedBranches=%d", source, partial, len(failed))
	}
	if !sort.StringsAreSorted(failed) {
		r.errf("%s: failedBranches deterministik sırada değil", source)
	}
	for i := 1; i < len(failed); i++ {
		if failed[i] == failed[i-1] {
			r.errf("%s: failedBranches içinde yinelenen kayıt %q", source, failed[i])
		}
	}
}

// checkQuota, kontenjan özetlerinin sayısal tutarlılığını denetler.
func (r *Result) checkQuota(root string) {
	qDir := filepath.Join(root, "data", "quota")
	entries, err := os.ReadDir(qDir)
	if err != nil {
		if os.IsNotExist(err) {
			return
		}
		r.errf("data/quota okunamadı: %v", err)
		return
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		var sum quota.Summary
		if err := readJSON(filepath.Join(qDir, e.Name()), &sum); err != nil {
			r.errf("quota/%s: çözümlenemedi: %v", e.Name(), err)
			continue
		}
		seen := map[string]bool{}
		for _, c := range sum.Courses {
			if seen[c.CRN] {
				r.errf("quota/%s: CRN %q iki kez", e.Name(), c.CRN)
			}
			seen[c.CRN] = true
			if c.Capacity > 0 && c.Enrolled > c.Capacity {
				r.warnf("quota/%s: CRN %q: yazılan (%d) kontenjandan (%d) fazla", e.Name(), c.CRN, c.Enrolled, c.Capacity)
			}
			if c.FilledAt != "" && c.FillMinutes < 0 {
				r.errf("quota/%s: CRN %q: dolma süresi negatif", e.Name(), c.CRN)
			}
		}
	}
}

// checkCurriculum, her program dosyasının geçerli olduğunu, zenginleştirilmiş
// alanların (Faz A: kredi/AKTS/dil/Z-S/tür) tutarlı olduğunu ve sayfa altı
// "Toplam Kredi / AKTS" satırının kalemlerin toplamıyla kabaca tutarlılığını
// denetler. Toplam kontrolü uyarıdır, hata değil: seçmeli aralıklar ve sayfa
// altı toplamının kapsamı birebir tutmayabilir.
func (r *Result) checkCurriculum(root string) {
	curDir := filepath.Join(root, "data", "curriculum")
	var index []map[string]string
	if err := readJSON(filepath.Join(curDir, "index.json"), &index); err != nil {
		r.errf("curriculum/index.json okunamadı: %v", err)
		return
	}
	for _, p := range index {
		code := p["code"]
		if code == "" {
			r.errf("curriculum/index.json: kodsuz program satırı %v", p)
			continue
		}
		var plan curriculum.Plan
		if err := readJSON(filepath.Join(curDir, code+".json"), &plan); err != nil {
			r.errf("curriculum: %q dosyası yok/bozuk", code)
			continue
		}
		if plan.ProgramCode != code {
			r.errf("curriculum: %q dosyasının içindeki programCode %q", code, plan.ProgramCode)
		}
		if len(plan.Semesters) == 0 {
			r.warnf("curriculum: %q hiç dönem içermiyor", code)
		}
		r.checkPlanItems(code, &plan)
		r.checkPlanVersions(root, code, &plan)
	}
}

// checkPlanVersions, güncel plan dosyasındaki sürüm listesinin tutarlılığını
// ve eski sürümlerin arşiv dosyalarını (data/curriculum/versions/) denetler.
func (r *Result) checkPlanVersions(root, code string, plan *curriculum.Plan) {
	if len(plan.Versions) == 0 {
		return
	}
	latest := 0
	for _, v := range plan.Versions {
		if v.Latest {
			latest++
			if v.PlanID != plan.PlanID {
				r.errf("curriculum: %q: güncel sürüm %d, dosyanın planId'si %d", code, v.PlanID, plan.PlanID)
			}
			continue
		}
		if v.File != curriculum.VersionFile(code, v.PlanID) {
			r.errf("curriculum: %q: sürüm %d dosya yolu %q beklenmiyor", code, v.PlanID, v.File)
			continue
		}
		var old curriculum.Plan
		if err := readJSON(filepath.Join(root, filepath.FromSlash(v.File)), &old); err != nil {
			r.errf("curriculum: %q: sürüm dosyası %s yok/bozuk", code, v.File)
			continue
		}
		if old.ProgramCode != code || old.PlanID != v.PlanID {
			r.errf("curriculum: %s içindeki program/sürüm (%q/%d) uyuşmuyor", v.File, old.ProgramCode, old.PlanID)
		}
		if len(old.Semesters) == 0 {
			r.warnf("curriculum: %s hiç dönem içermiyor", v.File)
		}
		r.checkPlanItems(fmt.Sprintf("%s@%d", code, v.PlanID), &old)
	}
	if latest != 1 {
		r.errf("curriculum: %q: sürüm listesinde %d güncel sürüm (1 beklenir)", code, latest)
	}
}

// checkPlanItems, bir planın satırlarını denetler: alan sayısallığı, Z/S ve tür
// değerleri ve toplam satırının kalemlerle uyumu.
func (r *Result) checkPlanItems(code string, plan *curriculum.Plan) {
	var cMin, cMax, eMin, eMax float64
	checkCourse := func(c curriculum.Course) {
		if c.Code == "" {
			r.warnf("curriculum: %q: kodsuz ders satırı (%q)", code, c.Name)
		}
		if c.Credits < 0 || c.Ects < 0 {
			r.errf("curriculum: %q: %s kredi/AKTS negatif (%.1f/%.1f)", code, c.Code, c.Credits, c.Ects)
		}
		if c.Required != "" && c.Required != "Z" && c.Required != "S" {
			r.warnf("curriculum: %q: %s Z/S değeri %q (Z veya S beklenir)", code, c.Code, c.Required)
		}
		if c.Type != "" && !validCourseType(c.Type) {
			r.warnf("curriculum: %q: %s bilinmeyen tür %q (TB/TM/MT/ITB/EC)", code, c.Code, c.Type)
		}
		cMin += c.Credits
		cMax += c.Credits
		eMin += c.Ects
		eMax += c.Ects
	}
	for _, sem := range plan.Semesters {
		for _, it := range sem.Items {
			if it.Course != nil {
				checkCourse(*it.Course)
				continue
			}
			if it.Elective == nil {
				r.warnf("curriculum: %q: %s boş satır (ders ya da seçmeli olmalı)", code, sem.Title)
				continue
			}
			e := it.Elective
			if e.Credits == "" && len(e.Ects) == 0 {
				r.warnf("curriculum: %q: %s seçmeli slotun kredi/AKTS bilgisi yok", code, e.Title)
			}
			if lo, hi, ok := creditRange(e.Credits); ok {
				cMin += lo
				cMax += hi
			}
			if len(e.Ects) > 0 {
				for _, v := range e.Ects {
					if v < 0 {
						r.errf("curriculum: %q: %s AKTS aralığında negatif değer %v", code, e.Title, v)
					}
				}
				lo, hi := minMax(e.Ects)
				eMin += lo
				eMax += hi
			}
			for _, o := range e.Options {
				if o.Code == "" {
					r.warnf("curriculum: %q: %s havuzunda kodsuz alternatif", code, e.Title)
				}
			}
		}
	}
	r.checkPlanTotal(code, plan, cMin, cMax, eMin, eMax)
}

// validCourseType, tür rozeti kümesini doğrular.
func validCourseType(t string) bool {
	switch t {
	case "TB", "TM", "MT", "ITB", "EC":
		return true
	}
	return false
}

// creditRange, "4 / 5" kredi aralığını (min, max) döndürür; tek değerde ikisi
// eşittir, çözülemeyen değerde ok=false.
func creditRange(s string) (lo, hi float64, ok bool) {
	nums := []float64{}
	for _, part := range strings.Split(s, "/") {
		v, err := strconv.ParseFloat(strings.ReplaceAll(strings.TrimSpace(part), ",", "."), 64)
		if err == nil {
			nums = append(nums, v)
		}
	}
	if len(nums) == 0 {
		return 0, 0, false
	}
	lo, hi = minMax(nums)
	return lo, hi, true
}

func minMax(nums []float64) (float64, float64) {
	lo, hi := nums[0], nums[0]
	for _, v := range nums[1:] {
		if v < lo {
			lo = v
		}
		if v > hi {
			hi = v
		}
	}
	return lo, hi
}

// checkPlanTotal, sayfa altı "Toplam Kredi/AKTS" değerini kalemlerin min/max
// toplamıyla karşılaştırır. Fark makul sınırı aşıyorsa uyarır — seçmeli aralıklar
// ve sayfa altı toplamının plan dışı kalemleri (hazırlık vb.) yüzünden birebir
// tutması beklenmez. Boş toplam (zenginleştirilmemiş veri) sessizce atlanır.
func (r *Result) checkPlanTotal(code string, plan *curriculum.Plan, cMin, cMax, eMin, eMax float64) {
	const margin = 1.5 // yarım kredi üstü farklar uyarır; aralıklar esnek
	if t := planTotalNum(plan.TotalCredits); t > 0 {
		if cMax > 0 && (t < cMin-margin || t > cMax+margin) {
			r.warnf("curriculum: %q: toplam kredi %v kalemlerin [%.1f, %.1f] aralığıyla uyuşmuyor", code, t, cMin, cMax)
		}
	}
	if t := planTotalNum(plan.TotalEcts); t > 0 {
		if eMax > 0 && (t < eMin-margin || t > eMax+margin) {
			r.warnf("curriculum: %q: toplam AKTS %v kalemlerin [%.1f, %.1f] aralığıyla uyuşmuyor", code, t, eMin, eMax)
		}
	}
}

// planTotalNum, "134" veya "134,0" toplam stringini sayıya çevirir; çözülemezse 0.
func planTotalNum(s string) float64 {
	if strings.TrimSpace(s) == "" {
		return 0
	}
	v, err := strconv.ParseFloat(strings.ReplaceAll(strings.TrimSpace(s), ",", "."), 64)
	if err != nil {
		return 0
	}
	return v
}

// checkIndex, site indeksindeki referansların dosyalarla eşleştiğini denetler.
func (r *Result) checkIndex(root string) {
	var ix model.SiteIndex
	if err := readJSON(filepath.Join(root, "data", "index.json"), &ix); err != nil {
		r.errf("data/index.json okunamadı: %v", err)
		return
	}
	liveCount := 0
	for _, t := range ix.Terms {
		if t.Missing {
			continue
		}
		metaPath := filepath.Join(root, "data", "terms", t.Slug, "meta.json")
		var meta model.TermMeta
		if err := readJSON(metaPath, &meta); err != nil {
			r.errf("index: %s dönemi için meta.json yok", t.Slug)
			continue
		}
		if t.Live {
			liveCount++
			if t.Slug != ix.CurrentSlug {
				r.errf("index: live dönem %s, currentSlug ise %s", t.Slug, ix.CurrentSlug)
			}
		}
		if meta.Live != t.Live {
			r.errf("index: %s live=%v, meta.json live=%v", t.Slug, t.Live, meta.Live)
		}
		if meta.Partial != t.Partial || strings.Join(meta.FailedBranches, "\x00") != strings.Join(t.FailedBranches, "\x00") {
			r.errf("index: %s kısmi tarama bilgisi meta.json ile uyuşmuyor", t.Slug)
		}
	}
	if liveCount != 1 {
		r.errf("index: tam olarak bir live dönem olmalı, %d bulundu", liveCount)
	}
	for _, c := range ix.Calendars {
		if _, err := os.Stat(filepath.Join(root, "data", "calendar", c.YearID+".json")); err != nil {
			r.errf("index: %s takvimi için dosya yok", c.YearID)
		}
		// P0-4: ilan edilen her türün dosyası olmalı — yoksa frontend seçicide
		// "tümü" dışı bir seçenek gösterip "takvim yüklenemedi" hatası verir.
		for _, slug := range c.Types {
			if _, err := os.Stat(filepath.Join(root, "data", "calendar", slug, c.YearID+".json")); err != nil {
				r.errf("index: %s takvimi için ilan edilen tür %q dosyası yok", c.YearID, slug)
			}
		}
	}
	for _, slug := range ix.Exams {
		if _, err := os.Stat(filepath.Join(root, "data", "exams", slug+".json")); err != nil {
			r.errf("index: %s sınav takvimi dosyası yok", slug)
		}
	}
}

// checkSitePages, cmd/site ile üretilen statik sayfaların bağlantı
// bütünlüğünü, sitemap kapsamını, yetim sayfaları ve iç bağlantıları denetler.
// checkStatus, docs/data/status.json'u denetler (Faz 3, 4.8): dosya olmalı
// (koşu sonunda cmd/scrape yazar); şube sayısı bir önceki koşuya göre %20'den
// fazla düşmemeli (eksik döküm — README'deki 2025-2026 Güz gözlemi); aktif
// dönem önceki dönemden gözle görülür küçükse uyarı.
func (r *Result) checkStatus(root string) {
	var st struct {
		Sections     int `json:"sections"`
		PrevSections int `json:"prevSections"`
	}
	if err := readJSON(filepath.Join(root, "data", "status.json"), &st); err != nil {
		r.errf("status.json yazılmamış — koşu sonunda cmd/scrape bunu yazar")
		return
	}
	if st.PrevSections > 0 && st.Sections > 0 && st.Sections < int(float64(st.PrevSections)*0.8) {
		r.errf("aktif dönem şube sayısı %d → %d (%.0f%% düşüş) — döküm eksik olabilir",
			st.PrevSections, st.Sections, 100*(1-float64(st.Sections)/float64(st.PrevSections)))
	}
	// Aktif dönem önceki dönemden çok küçükse (örn. dönem başı yarım döküm) uyar.
	var ix struct {
		CurrentSlug string `json:"currentSlug"`
		Terms       []struct {
			Slug     string `json:"slug"`
			Sections int    `json:"sections"`
		} `json:"terms"`
	}
	if readJSON(filepath.Join(root, "data", "index.json"), &ix) == nil && ix.CurrentSlug != "" {
		// Faz A (G1): aktif dönem için kontenjan serisi yoksa uyarı — kayıt
		// haftası başlayınca (OBS dönemi değişince) otomatik oluşur.
		if _, err := os.Stat(filepath.Join(root, "data", "quota", ix.CurrentSlug+".json")); err != nil {
			r.warnf("aktif dönem %s için kontenjan serisi yok (kayıt haftası açılınca oluşur)", ix.CurrentSlug)
		}
	}
	if readJSON(filepath.Join(root, "data", "index.json"), &ix) == nil && len(ix.Terms) >= 2 {
		prev := ix.Terms[1].Sections
		if prev > 0 && st.Sections > 0 && st.Sections < int(float64(prev)*0.8) {
			r.warnf("aktif dönem şube sayısı önceki dönemden %d → %d (%.0f%% düşüş) — döküm eksik olabilir",
				prev, st.Sections, 100*(1-float64(st.Sections)/float64(prev)))
		}
	}
}

func (r *Result) checkSitePages(root string) {
	noindex := r.checkGeneratedSEOMetadata(root)
	red := r.checkRedirects(root)

	derDir := filepath.Join(root, "dersler")
	bransDir := filepath.Join(root, "brans")
	dersDir := filepath.Join(root, "ders")
	hocaDir := filepath.Join(root, "hoca")

	var ix model.SiteIndex
	if err := readJSON(filepath.Join(root, "data", "index.json"), &ix); err != nil {
		r.warnf("seo sayfa denetimi: index.json okunamadı, atlandı")
		return
	}

	// Beklenen: her non-missing dönem için sayfa, her branş için sayfa.
	wantTerms := map[string]bool{}
	for _, t := range ix.Terms {
		if !t.Missing {
			wantTerms[t.Slug] = true
		}
	}
	wantBranch := map[string]bool{}
	for _, t := range ix.Terms {
		if t.Missing {
			continue
		}
		var m model.TermMeta
		if err := readJSON(filepath.Join(root, "data", "terms", t.Slug, "meta.json"), &m); err != nil {
			continue
		}
		for _, br := range m.Branches {
			wantBranch[br.Code] = true
		}
	}

	// Href regex: href="..."
	hrefRe := regexp.MustCompile(`href="([^"]*)"`)

	checkPage := func(dir, rel string, checkLinks bool) {
		full := filepath.Join(dir, rel, "index.html")
		b, err := os.ReadFile(full)
		if err != nil {
			r.errf("seo sayfası: %s/%s okunamadı: %v", filepath.Base(dir), rel, err)
			return
		}
		s := string(b)
		if !strings.Contains(s, "<title>") {
			r.errf("seo sayfası: %s/%s şablon bozuk (<title> yok)", filepath.Base(dir), rel)
		}
		if !strings.Contains(s, `<link rel="canonical" href="`) {
			r.errf("seo sayfası: %s/%s canonical yok", filepath.Base(dir), rel)
		}
		if !strings.Contains(s, `<meta name="description" content="`) {
			r.errf("seo sayfası: %s/%s meta description yok", filepath.Base(dir), rel)
		}
		// Bağlantı, canonical ve hreflang bir yönlendirmeye düşmemeli
		// (Search Console "Yönlendirmeli sayfa"): ucuz, her sayfada bakılır.
		for _, m := range hrefRe.FindAllStringSubmatch(s, -1) {
			if red.hit(m[1]) {
				r.errf("seo: %s/%s yönlendirilen bir URL'ye bağlanıyor: %s", filepath.Base(dir), rel, m[1])
			}
		}
		// İç bağlantıları çöz (büyük sayfa setlerinde performans için atlanabilir).
		if !checkLinks {
			return
		}
		matches := hrefRe.FindAllStringSubmatch(s, -1)
		for _, m := range matches {
			href := m[1]
			if strings.HasPrefix(href, "#") || strings.HasPrefix(href, "mailto:") ||
				strings.HasPrefix(href, "javascript:") || strings.HasPrefix(href, "tel:") ||
				strings.Contains(href, "://") && !strings.Contains(href, "itu-ders.com") {
				continue
			}
			// SPA hash bağlantıları (/#gecmis gibi) — sitenin kendisi, dış dosya değil.
			if strings.HasPrefix(href, "/#") {
				continue
			}
			target := resolveHref(root, href, full)
			if target == "" {
				continue
			}
			if _, err := os.Stat(target); os.IsNotExist(err) {
				r.errf("seo: %s/%s içindeki bağlantı %s -> %s bulunamadı",
					filepath.Base(dir), rel, href, target)
			}
		}
	}

	// Dönem sayfaları.
	gotTerms := map[string]bool{}
	if ents, err := os.ReadDir(derDir); err == nil {
		for _, e := range ents {
			if !e.IsDir() {
				r.errf("seo sayfası: dersler altında klasör olmayan: %s", e.Name())
				continue
			}
			gotTerms[e.Name()] = true
			checkPage(derDir, e.Name(), true)
		}
	}
	for s := range wantTerms {
		if !gotTerms[s] {
			r.errf("seo sayfası: %s dönemi için sayfa üretilmemiş", s)
		}
	}
	for s := range gotTerms {
		if !wantTerms[s] {
			r.errf("seo sayfası: yetim dönem sayfası: %s (index'te yok)", s)
		}
	}

	// Branş sayfaları.
	gotBrs := map[string]bool{}
	if ents, err := os.ReadDir(bransDir); err == nil {
		for _, e := range ents {
			if !e.IsDir() {
				r.errf("seo sayfası: brans altında klasör olmayan: %s", e.Name())
				continue
			}
			gotBrs[e.Name()] = true
			checkPage(bransDir, e.Name(), true)
		}
	}
	for code := range wantBranch {
		if !gotBrs[code] {
			r.errf("seo sayfası: %s branşı için sayfa üretilmemiş", code)
		}
	}
	for code := range gotBrs {
		if !wantBranch[code] {
			r.errf("seo sayfası: yetim branş sayfası: %s (hiçbir dönemde yok)", code)
		}
	}

	// Ders sayfaları (kapsam: yalnızca dosya varsa geçerli; history'den eşleştirme
	// kod sayısı kadar büyük olduğu için yalnızca bağlantı bütünlüğüne bakar).
	gotDers := map[string]bool{}
	if ents, err := os.ReadDir(dersDir); err == nil {
		for _, e := range ents {
			if !e.IsDir() {
				continue
			}
			gotDers[e.Name()] = true
			checkPage(dersDir, e.Name(), false)
		}
	}

	// Hoca sayfaları.
	gotHoca := map[string]bool{}
	if ents, err := os.ReadDir(hocaDir); err == nil {
		for _, e := range ents {
			if !e.IsDir() {
				continue
			}
			gotHoca[e.Name()] = true
			checkPage(hocaDir, e.Name(), false)
		}
	}

	// İniş sayfaları ("İTÜ ders planı", "GANO hesaplama" vb.) — site.go'daki
	// landingPages ile aynı slug listesi; kök dizininde <slug>/index.html.
	gotLanding := map[string]bool{}
	for _, s := range LandingSlugs {
		gotLanding[s] = true
		checkPage(root, s, false)
	}

	// Sitemap kapsamı: kök artık URL-tiplerine ayrılmış bir sitemap index'tir.
	// Bütün alt sitemap'leri çözerek tek page URL kümesine indirgeriz.
	smLocs, err := collectSitemapPageLocs(root, filepath.Join(root, "sitemap.xml"), map[string]bool{})
	if err != nil {
		r.errf("seo: sitemap okunamadı: %v", err)
		return
	}
	for u := range smLocs {
		if red.hit(u) {
			r.errf("seo: sitemap yönlendirilen bir URL içeriyor: %s", u)
		}
		if noindex[u] {
			r.errf("seo: sitemap noindex bir sayfa içeriyor: %s", u)
		}
	}

	// İngilizce sayfalar da kendi sitemap'inde eksiksiz olmalı. Her /en/ HTML
	// dosyasının sitemap'te olduğunu ve her EN loc'un dosyada karşılığı bulunduğunu
	// doğrula; ardından TR kapsam denetiminden ayır.
	enRoot := filepath.Join(root, "en")
	_ = filepath.WalkDir(enRoot, func(path string, d os.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() || d.Name() != "index.html" {
			return nil
		}
		// Eski slug'dan yeniye statik yönlendirme sayfaları (bkz. writeRedirectPage)
		// kasıtlı olarak sitemap'te değil — noindex, arama motoru için değil.
		if b, err := os.ReadFile(path); err == nil && strings.Contains(string(b), `name="robots" content="noindex`) {
			return nil
		}
		rel, err := filepath.Rel(root, filepath.Dir(path))
		if err != nil {
			return nil
		}
		u := "https://itu-ders.com/" + strings.Trim(filepath.ToSlash(rel), "/") + "/"
		if !smLocs[u] {
			r.errf("seo: EN sitemap'te eksik sayfa: %s", u)
		}
		return nil
	})
	for u := range smLocs {
		if !strings.HasPrefix(u, "https://itu-ders.com/en/") {
			continue
		}
		if target := sitemapURLToFile(root, u); target == "" {
			r.errf("seo: EN sitemap URL'i çözülemedi: %s", u)
		} else if _, err := os.Stat(target); err != nil {
			r.errf("seo: EN sitemap URL'inin dosyası yok: %s", u)
		}
		delete(smLocs, u)
	}
	// Kök sayfayı sitemap'te varsay.
	delete(smLocs, "https://itu-ders.com/")
	for s := range gotTerms {
		expected := fmt.Sprintf("https://itu-ders.com/dersler/%s/", s)
		if !smLocs[expected] {
			r.errf("seo: sitemap'te eksik dönem: %s", s)
		}
		delete(smLocs, expected)
	}
	for code := range gotBrs {
		expected := fmt.Sprintf("https://itu-ders.com/brans/%s/", code)
		if !smLocs[expected] {
			r.errf("seo: sitemap'te eksik branş: %s", code)
		}
		delete(smLocs, expected)
	}
	for s := range gotDers {
		expected := fmt.Sprintf("https://itu-ders.com/ders/%s/", s)
		if noindex[expected] {
			delete(smLocs, expected)
			continue
		}
		if !smLocs[expected] {
			r.errf("seo: sitemap'te eksik ders: %s", s)
		}
		delete(smLocs, expected)
	}
	for s := range gotHoca {
		expected := fmt.Sprintf("https://itu-ders.com/hoca/%s/", s)
		if !smLocs[expected] {
			r.errf("seo: sitemap'te eksik hoca: %s", s)
		}
		delete(smLocs, expected)
	}
	for s := range gotLanding {
		expected := fmt.Sprintf("https://itu-ders.com/%s/", s)
		if !smLocs[expected] {
			r.errf("seo: sitemap'te eksik iniş sayfası: %s", s)
		}
		delete(smLocs, expected)
	}
	for u := range smLocs {
		// Kalan loc'lar: ya kök sayfası (skip), ya yetim.
		if u == "https://itu-ders.com/" {
			continue
		}
		r.errf("seo: sitemap'te fazla URL: %s", u)
	}
}

// checkGeneratedSEOMetadata, üretilen her index.html'in SEO meta'sını denetler
// ve noindex sayfaların URL kümesini döner (sitemap denetimi için). hreflang
// alternatifi bir noindex sayfaya işaret edemez: Google o kümeyi geçersiz
// sayar ve noindex sayfayı yine dizin adayı gibi tarar.
func (r *Result) checkGeneratedSEOMetadata(root string) map[string]bool {
	noindex := map[string]bool{}
	type hreflangRef struct{ page, lang, href string }
	var hreflangRefs []hreflangRef
	titleRe := regexp.MustCompile(`(?s)<title>(.*?)</title>`)
	descRe := regexp.MustCompile(`<meta name="description" content="([^"]*)">`)
	canonicalRe := regexp.MustCompile(`<link rel="canonical" href="([^"]*)">`)
	h1Re := regexp.MustCompile(`<h1(?:\s[^>]*)?>`)
	jsonldRe := regexp.MustCompile(`(?s)<script type="application/ld\+json">(.*?)</script>`)
	hreflangRe := regexp.MustCompile(`<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">`)
	langRe := regexp.MustCompile(`<html lang="([^"]+)">`)

	titles := map[string]string{}
	descriptions := map[string]string{}
	canonicals := map[string]string{}
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() || d.Name() != "index.html" {
			return nil
		}
		b, err := os.ReadFile(path)
		if err != nil {
			r.errf("seo meta: %s okunamadı: %v", path, err)
			return nil
		}
		s := string(b)
		rel, _ := filepath.Rel(root, path)
		// noindex sayfalar (ör. status/) arama motoru için değil — operasyonel
		// durum sayfaları. SEO tamlık kuralları (description/canonical/tekil H1)
		// bunlara uygulanmaz; kendi robots meta'sıyla zaten kapsam dışı olduğunu
		// bildiriyorlar.
		if strings.Contains(s, `name="robots" content="noindex`) {
			noindex[pageURLForFile(rel)] = true
			return nil
		}
		if m := titleRe.FindStringSubmatch(s); len(m) == 2 {
			if prev := titles[m[1]]; prev != "" {
				r.errf("seo meta: mükerrer title %s ve %s", prev, rel)
			} else {
				titles[m[1]] = rel
			}
		} else {
			r.errf("seo meta: %s title yok", rel)
		}
		if m := descRe.FindStringSubmatch(s); len(m) == 2 {
			if prev := descriptions[m[1]]; prev != "" {
				r.errf("seo meta: mükerrer description %s ve %s", prev, rel)
			} else {
				descriptions[m[1]] = rel
			}
		} else {
			r.errf("seo meta: %s description yok", rel)
		}
		canonical := ""
		if m := canonicalRe.FindStringSubmatch(s); len(m) == 2 {
			canonical = m[1]
			if strings.ContainsAny(canonical, "?#") {
				r.errf("seo meta: %s canonical sorgu/hash içeriyor: %s", rel, canonical)
			}
			if prev := canonicals[canonical]; prev != "" {
				r.errf("seo meta: mükerrer canonical %s ve %s", prev, rel)
			} else {
				canonicals[canonical] = rel
			}
		} else {
			r.errf("seo meta: %s canonical yok", rel)
		}
		if n := len(h1Re.FindAllString(s, -1)); n != 1 {
			r.errf("seo meta: %s H1 sayısı %d, beklenen 1", rel, n)
		}
		for _, m := range jsonldRe.FindAllStringSubmatch(s, -1) {
			var v any
			if err := json.Unmarshal([]byte(m[1]), &v); err != nil {
				r.errf("seo meta: %s JSON-LD bozuk: %v", rel, err)
			}
		}

		alts := hreflangRe.FindAllStringSubmatch(s, -1)
		if len(alts) > 0 {
			byLang := map[string]string{}
			for _, alt := range alts {
				byLang[alt[1]] = alt[2]
				hreflangRefs = append(hreflangRefs, hreflangRef{page: rel, lang: alt[1], href: alt[2]})
			}
			for _, code := range []string{"tr", "en", "x-default"} {
				if byLang[code] == "" {
					r.errf("seo hreflang: %s içinde %s eksik", rel, code)
				}
			}
			if m := langRe.FindStringSubmatch(s); len(m) == 2 && byLang[m[1]] != canonical {
				r.errf("seo hreflang: %s self-reference eksik", rel)
			}
		}

		// Tekil hoca sayfaları (hoca/<slug>/index.html); /hoca/ dizin sayfası değil.
		if relSlash := filepath.ToSlash(rel); strings.Contains(relSlash, "hoca/") && relSlash != "hoca/index.html" {
			for _, required := range []string{`"@type":"Person"`, `"@type":"BreadcrumbList"`, `class="seo-data-note"`} {
				if !strings.Contains(s, required) {
					r.errf("seo hoca: %s içinde %s eksik", rel, required)
				}
			}
			if strings.Contains(s, `"affiliation"`) {
				r.errf("seo hoca: %s doğrulanmamış affiliation içeriyor", rel)
			}
		}
		return nil
	})
	for _, h := range hreflangRefs {
		if noindex[h.href] {
			r.errf("seo hreflang: %s içinde %s noindex sayfaya işaret ediyor: %s", h.page, h.lang, h.href)
		}
	}
	return noindex
}

// pageURLForFile, kök dizine göre bir index.html yolunun yayındaki URL'sini
// döner ("en/brans/ELK/index.html" → "https://itu-ders.com/en/brans/ELK/").
func pageURLForFile(rel string) string {
	dir := strings.Trim(filepath.ToSlash(filepath.Dir(rel)), "/")
	if dir == "" || dir == "." {
		return "https://itu-ders.com/"
	}
	return "https://itu-ders.com/" + dir + "/"
}

// checkRedirects, docs/_redirects (Cloudflare Pages) kurallarını denetler:
// sınırlar (2.000 statik, 100 dinamik), statik kaynağın bugün bir sayfası
// olmaması (Pages yönlendirmeyi dosyanın önüne koyar, var olan sayfa
// kaybolur) ve hedefin gerçekten var olması. Tek istisna, aynı yola
// yazılmış meta-refresh yönlendirme sayfasıdır (writeRedirectPage): sunucu
// yönlendirmesi olmayan barındırma için yedektir, Cloudflare'de hiç sunulmaz.
// Dönen küme, iç bağlantı denetimi için statik kural kaynaklarıdır.
func (r *Result) checkRedirects(root string) *redirectSet {
	set := &redirectSet{static: map[string]bool{}}
	b, err := os.ReadFile(filepath.Join(root, "_redirects"))
	if os.IsNotExist(err) {
		return set
	}
	if err != nil {
		r.errf("_redirects okunamadı: %v", err)
		return set
	}
	static, dynamic := 0, 0
	var targets [][2]string
	defer func() {
		for _, t := range targets {
			if set.hit(t[1]) {
				r.errf("_redirects: %s hedefi %s de yönlendiriliyor (zincir)", t[0], t[1])
			}
		}
	}()
	for i, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		f := strings.Fields(line)
		if len(f) != 3 || f[2] != "301" || !strings.HasPrefix(f[0], "/") || !strings.HasPrefix(f[1], "/") {
			r.errf("_redirects satır %d biçimi bozuk: %q", i+1, line)
			continue
		}
		if strings.ContainsAny(f[0], "*:") {
			dynamic++
			// Dinamik kuralın kapsadığı dizinde gerçek sayfa olmamalı.
			if dir := strings.TrimSuffix(f[0], "*"); dir != f[0] {
				if ents, err := os.ReadDir(filepath.Join(root, filepath.FromSlash(strings.Trim(dir, "/")))); err == nil && len(ents) > 0 {
					r.errf("_redirects: %s altında yayınlanan dosya var, kural onları gölgeler", dir)
				}
				set.prefixes = append(set.prefixes, dir)
			}
			continue
		}
		static++
		set.static[f[0]] = true
		if page, err := os.ReadFile(resolveHref(root, f[0], "")); err == nil && !strings.Contains(string(page), `http-equiv="refresh"`) {
			r.errf("_redirects: %s bugün yayınlanan bir sayfa, yönlendirilmemeli", f[0])
		}
		targets = append(targets, [2]string{f[0], f[1]})
		if _, err := os.Stat(resolveHref(root, f[1], "")); err != nil {
			r.errf("_redirects: %s hedefi %s bulunamadı", f[0], f[1])
		}
	}
	if static > 2000 {
		r.errf("_redirects: %d statik kural, Cloudflare Pages sınırı 2000", static)
	}
	if dynamic > 100 {
		r.errf("_redirects: %d dinamik kural, Cloudflare Pages sınırı 100", dynamic)
	}
	return set
}

// redirectSet, _redirects kaynaklarıdır: tam eşleşen statik yollar ve
// dinamik kuralların ön ekleri.
type redirectSet struct {
	static   map[string]bool
	prefixes []string
}

// hit, bir site içi URL'nin (mutlak itu-ders.com veya kökten göreli) bir
// yönlendirmeye düşüp düşmediğini söyler. Sorgu ve parça yok sayılır.
func (s *redirectSet) hit(href string) bool {
	if s == nil {
		return false
	}
	if strings.HasPrefix(href, "https://itu-ders.com/") {
		href = strings.TrimPrefix(href, "https://itu-ders.com")
	}
	if !strings.HasPrefix(href, "/") || strings.HasPrefix(href, "//") {
		return false
	}
	if i := strings.IndexAny(href, "?#"); i >= 0 {
		href = href[:i]
	}
	if s.static[href] {
		return true
	}
	for _, p := range s.prefixes {
		if strings.HasPrefix(href, p) {
			return true
		}
	}
	return false
}

func collectSitemapPageLocs(root, path string, visited map[string]bool) (map[string]bool, error) {
	path = filepath.Clean(path)
	if visited[path] {
		return map[string]bool{}, nil
	}
	visited[path] = true
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	locRe := regexp.MustCompile(`<loc>([^<]*)</loc>`)
	locs := locRe.FindAllStringSubmatch(string(b), -1)
	out := map[string]bool{}
	if strings.Contains(string(b), "<sitemapindex") {
		for _, m := range locs {
			child := sitemapURLToRawFile(root, m[1])
			if child == "" {
				return nil, fmt.Errorf("sitemap index'te beklenmeyen URL: %s", m[1])
			}
			pages, err := collectSitemapPageLocs(root, child, visited)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", m[1], err)
			}
			for u := range pages {
				out[u] = true
			}
		}
		return out, nil
	}
	for _, m := range locs {
		u := m[1]
		if !strings.HasPrefix(u, "https://itu-ders.com/") {
			return nil, fmt.Errorf("beklenmeyen domain: %s", u)
		}
		out[u] = true
	}
	return out, nil
}

func sitemapURLToRawFile(root, u string) string {
	const prefix = "https://itu-ders.com/"
	if !strings.HasPrefix(u, prefix) {
		return ""
	}
	rel := filepath.FromSlash(strings.TrimPrefix(u, prefix))
	target := filepath.Clean(filepath.Join(root, rel))
	rootClean := filepath.Clean(root) + string(os.PathSeparator)
	if target != filepath.Clean(root) && !strings.HasPrefix(target, rootClean) {
		return ""
	}
	return target
}

func sitemapURLToFile(root, u string) string {
	target := sitemapURLToRawFile(root, u)
	if target == "" {
		return ""
	}
	return filepath.Join(target, "index.html")
}

func resolveHref(root, href, pagePath string) string {
	if idx := strings.IndexAny(href, "?#"); idx >= 0 {
		href = href[:idx]
	}
	if href == "" {
		return ""
	}

	var rel string
	if strings.HasPrefix(href, "https://itu-ders.com/") {
		rel = strings.TrimPrefix(href, "https://itu-ders.com")
	} else if strings.HasPrefix(href, "/") {
		rel = href
	} else {
		return filepath.Join(filepath.Dir(pagePath), href)
	}

	if rel == "" || rel == "/" {
		return filepath.Join(root, "index.html")
	}

	clean := filepath.Join(root, filepath.FromSlash(rel))
	// href / ile bitiyorsa ya da son elemanında nokta yoksa klasör varsay, index.html ekle.
	if strings.HasSuffix(href, "/") || !strings.Contains(filepath.Base(rel), ".") {
		return filepath.Join(clean, "index.html")
	}
	return clean
}

type historyCourse struct {
	Code  string `json:"code"`
	Name  string `json:"name"`
	Terms []string
	Rows  []json.RawMessage
}

type historyInstructor struct {
	Name  string
	Rows  []json.RawMessage
	Terms int
}
