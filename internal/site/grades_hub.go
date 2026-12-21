package site

// /not-dagilimi/: OBS'nin yayımladığı harf notu dağılımlarının giriş sayfası.
//
// Önce arama ve büyük bir dağılım grafiği, altında üç sıralı ders tablosu
// (en kalabalık, AA/BA'sı yüksek, FF/VF'si yüksek), en altta açıklamalar ve
// branş dizini. Hepsi HTML'de durur. Arama /data/grades-hub.json'dan çalışır;
// seçilen dersin grafiği /data/grades/<BRANŞ>.json'dan aynı sayfada çizilir.
// Yalnızca TR üretilir: ders sayfalarının İngilizce karşılığı yok.

import (
	"encoding/json"
	"fmt"
	"html/template"
	"path/filepath"
	"reflect"
	"regexp"
	"sort"
	"strings"
)

const (
	gradesHubMinTotal = 150 // sıralı tablolara girmek için gereken not sayısı
	gradesHubRows     = 60  // sekme başına HTML'e yazılan ders sayısı
	gradesHubShort    = 12  // JS varken ilk bakışta açık duran satır sayısı
	gradesHubBranches = 30  // JS varken ilk bakışta açık duran branş sayısı
)

// gradeYear, bir dersin tek akademik yıldaki notlarının toplamı.
type gradeYear struct {
	Year    string   // "2025-2026"
	Seasons []string // "Güz", "Bahar", "Yaz" (yalnız notu açıklananlar, sırayla)
	Total   int
	Counts  []int // gradeLetterOrder sırasında
}

func (y gradeYear) letters() int {
	n := 0
	for _, c := range y.Counts {
		n += c
	}
	return n
}

// lettered, dersin harf notuyla değerlendirildiğini söyler (BL/BZ dersleri değil).
func (y gradeYear) lettered() bool { return y.Total > 0 && y.letters()*5 >= y.Total*4 }

// top AA+BA+BA+, fail FF+VF yüzdesi.
func (y gradeYear) top() int { return pctRound(y.Counts[0]+y.Counts[1]+y.Counts[2], y.Total) }
func (y gradeYear) fail() int {
	return pctRound(y.Counts[len(y.Counts)-2]+y.Counts[len(y.Counts)-1], y.Total)
}

// splitGradeTerm, "2025-2026 Summer Semester" -> ("2025-2026", "Yaz").
func splitGradeTerm(label string) (year, season string) {
	f := strings.Fields(normalizeTurkishTermLabel(label))
	if len(f) < 2 {
		return "", ""
	}
	return f[0], f[1]
}

// latestGradeYear, dersin notu açıklanan en son akademik yılını toplar.
func latestGradeYear(records map[string]gradeFileRow) (gradeYear, bool) {
	var out gradeYear
	for _, r := range records {
		if y, _ := splitGradeTerm(r.Term); r.Total > 0 && y > out.Year {
			out.Year = y
		}
	}
	if out.Year == "" {
		return out, false
	}
	out.Counts = make([]int, len(gradeLetterOrder))
	has := map[string]bool{}
	for _, r := range records {
		y, s := splitGradeTerm(r.Term)
		if r.Total <= 0 || y != out.Year {
			continue
		}
		has[s] = true
		out.Total += r.Total
		for i, l := range gradeLetterOrder {
			out.Counts[i] += r.Grades[l]
		}
	}
	for _, s := range []string{"Güz", "Bahar", "Yaz"} {
		if has[s] {
			out.Seasons = append(out.Seasons, s)
		}
	}
	return out, true
}

// gradeHubEntry, tablo satırı. OBS bir dersin Türkçe, İngilizce ve lab
// kodlarını tek dağılımda topladığından aynı dağılımı taşıyan kodlar tek
// satırda birleşir; codes[0] en kısa olandır.
type gradeHubEntry struct {
	codes []string
	name  string
	y     gradeYear
}

var courseNumberRe = regexp.MustCompile(`^(\S+ \d+)`)

func (b *Builder) gradeHubEntries(years map[string]gradeYear) []gradeHubEntry {
	codes := make([]string, 0, len(years))
	for c := range years {
		codes = append(codes, c)
	}
	sort.Slice(codes, func(i, j int) bool {
		if len(codes[i]) != len(codes[j]) {
			return len(codes[i]) < len(codes[j])
		}
		return codes[i] < codes[j]
	})
	byBase := map[string][]int{}
	var out []gradeHubEntry
	for _, c := range codes {
		base := c
		if m := courseNumberRe.FindString(c); m != "" {
			base = m
		}
		merged := false
		for _, i := range byBase[base] {
			if reflect.DeepEqual(out[i].y, years[c]) {
				out[i].codes = append(out[i].codes, c)
				merged = true
				break
			}
		}
		if merged {
			continue
		}
		name := ""
		if hc := b.courses[c]; hc != nil {
			name = hc.Name
		}
		byBase[base] = append(byBase[base], len(out))
		out = append(out, gradeHubEntry{codes: []string{c}, name: name, y: years[c]})
	}
	return out
}

// label, "MAT 103 / 103E" biçiminde kod listesi.
func (e gradeHubEntry) label() string {
	s := e.codes[0]
	for _, c := range e.codes[1:] {
		if i := strings.IndexByte(c, ' '); i >= 0 {
			c = c[i+1:]
		}
		s += " / " + c
	}
	return s
}

func (b *Builder) writeGradesHubPage(courseSlugs map[string]string) error {
	esc := template.HTMLEscapeString
	years := map[string]gradeYear{}
	byBranch := map[string]int{}
	since := ""
	firstDonem := ""
	for code, records := range b.gradesIndex {
		if courseSlugs[code] == "" {
			continue
		}
		y, ok := latestGradeYear(records)
		if !ok {
			continue
		}
		years[code] = y
		br, _, _ := strings.Cut(code, " ")
		byBranch[br]++
		for _, r := range records {
			if r.Total > 0 && (firstDonem == "" || r.Donem < firstDonem) {
				firstDonem, since = r.Donem, normalizeTurkishTermLabel(r.Term)
			}
		}
	}
	total := len(years)

	// Arama indeksi: [kod, ad, slug, AA/BA %, FF/VF %, not sayısı, öteki dildeki ad].
	codes := make([]string, 0, total)
	for c := range years {
		codes = append(codes, c)
	}
	sort.Strings(codes)
	hubRows := make([][]any, 0, total)
	for _, c := range codes {
		name := ""
		if hc := b.courses[c]; hc != nil {
			name = hc.Name
		}
		y := years[c]
		hubRows = append(hubRows, []any{c, name, courseSlugs[c], y.top(), y.fail(), y.Total, b.altCourseName(c)})
	}
	data, err := json.Marshal(hubRows)
	if err != nil {
		return err
	}
	if err := writeFileIfChanged(filepath.Join(b.root, "data", "grades-hub.json"), data); err != nil {
		return err
	}

	// Tabloların akademik yılı: en az iki dönemi açıklanmış en son yıl. Güz
	// notları girilirken yarım yıla geçip listeyi boşaltmasın.
	seasonsOf := map[string]map[string]bool{}
	for _, y := range years {
		if seasonsOf[y.Year] == nil {
			seasonsOf[y.Year] = map[string]bool{}
		}
		for _, s := range y.Seasons {
			seasonsOf[y.Year][s] = true
		}
	}
	listYear, anyYear := "", ""
	for y, s := range seasonsOf {
		anyYear = max(anyYear, y)
		if len(s) >= 2 {
			listYear = max(listYear, y)
		}
	}
	if listYear == "" {
		listYear = anyYear
	}
	// Dersin son yılı daha yeniyse listYear'a ait toplamı ayrıca hesaplanır.
	listYears := map[string]gradeYear{}
	for c := range years {
		only := map[string]gradeFileRow{}
		for k, r := range b.gradesIndex[c] {
			if y, _ := splitGradeTerm(r.Term); y == listYear {
				only[k] = r
			}
		}
		if y, ok := latestGradeYear(only); ok && y.lettered() {
			listYears[c] = y
		}
	}
	var pool []gradeHubEntry
	for _, e := range b.gradeHubEntries(listYears) {
		if e.y.Total >= gradesHubMinTotal {
			pool = append(pool, e)
		}
	}
	ranked := func(key func(gradeYear) int) []gradeHubEntry {
		l := append([]gradeHubEntry(nil), pool...)
		sort.Slice(l, func(i, j int) bool {
			if a, c := key(l[i].y), key(l[j].y); a != c {
				return a > c
			}
			if l[i].y.Total != l[j].y.Total {
				return l[i].y.Total > l[j].y.Total
			}
			return l[i].codes[0] < l[j].codes[0]
		})
		if len(l) > gradesHubRows {
			l = l[:gradesHubRows]
		}
		return l
	}
	row := func(e gradeHubEntry, i int) string {
		cls := ""
		if i >= gradesHubShort {
			cls = ` class="x"`
		}
		links := ""
		for k, c := range e.codes {
			text := c
			if k > 0 {
				links += " / "
				if _, n, ok := strings.Cut(c, " "); ok {
					text = n
				}
			}
			links += `<a href="/ders/` + courseSlugs[c] + `/">` + esc(text) + `</a>`
		}
		return fmt.Sprintf(`<tr%s><th scope="row"><b>%s</b><span>%s</span></th><td class="n w">%s</td><td class="w">%s</td><td class="n">%%%d</td><td class="n">%%%d</td></tr>`,
			cls, links, esc(e.name), trNum(e.y.Total), gradeStrip(e.y.top(), e.y.fail()), e.y.top(), e.y.fail())
	}
	tbody := func(id string, l []gradeHubEntry, hidden bool) string {
		var s strings.Builder
		s.WriteString(`<tbody data-gh-body="` + id + `"`)
		if hidden {
			s.WriteString(` hidden`)
		}
		s.WriteString(`>`)
		for i, e := range l {
			s.WriteString(row(e, i))
		}
		return s.String() + `</tbody>`
	}
	byTotal := ranked(func(y gradeYear) int { return y.Total })
	table := tbody("n", byTotal, false) +
		tbody("a", ranked(gradeYear.top), true) +
		tbody("f", ranked(gradeYear.fail), true)

	// Açılış grafiği: en çok not girilen ders.
	chart := ""
	if len(byTotal) > 0 {
		chart = b.gradeHubChart(byTotal[0], courseSlugs)
	}

	// Branşlar: ders sayısına göre.
	branches := make([]string, 0, len(byBranch))
	for br := range byBranch {
		branches = append(branches, br)
	}
	sort.Slice(branches, func(i, j int) bool {
		if byBranch[branches[i]] != byBranch[branches[j]] {
			return byBranch[branches[i]] > byBranch[branches[j]]
		}
		return branches[i] < branches[j]
	})
	var grid strings.Builder
	for i, br := range branches {
		cls := ""
		if i >= gradesHubBranches {
			cls = ` class="x"`
		}
		fmt.Fprintf(&grid, `<a%s href="/brans/%s/" data-gh-br="%s"><b>%s</b><span>%d</span></a>`, cls, esc(br), esc(br), esc(br), byBranch[br])
	}
	moreBr := ""
	if len(branches) > gradesHubBranches {
		moreBr = fmt.Sprintf(`<button type="button" class="ap-btn js" id="gh-allbr">Tüm %d branşı göster</button>`, len(branches))
	}

	canonical := baseURL + "/" + gradesHubSlug + "/"
	h1 := "İTÜ not dağılımı"
	title := "İTÜ Not Dağılımı · ders ders AA, BA ve FF oranları"
	description := fmt.Sprintf("İTÜ not dağılımı arşivi: %s dersin OBS'de açıklanan harf notu dağılımı. Ders kodu veya adıyla ara; AA/BA ve FF oranlarını dönem dönem karşılaştır.", trNum(total))
	lead := fmt.Sprintf("%s ders kodunda kaç kişi AA aldı, kaç kişi kaldı. OBS'de açıklanan notlar", trNum(total))
	if since != "" {
		lead += ", " + since + " döneminden bu yana"
	}
	lead += "."

	content := template.HTML(buildContent(
		archiveStyle, gradesHubStyle,
		`<div class="ap">`,
		`<section class="ap-top gh-top"><div class="ap-intro">`+hubCrumb(h1)+`<h1>`+esc(h1)+`</h1><p class="ap-lead">`+esc(lead)+`</p></div>`+
			`<div class="ap-search js"><label for="hub-q">Ders kodu veya adıyla ara</label><input id="hub-q" type="search" autocomplete="off" spellcheck="false" placeholder="ör. MAT 103E, Mukavemet"><div class="gh-hits" id="gh-hits" hidden></div></div></section>`,
		chart,
		`<section class="ap-sec" id="gh-list"><div class="ap-head"><h2 id="gh-h">En çok not girilen dersler</h2><div class="ap-tools js"><span role="group" aria-label="Listeyi sırala">`+
			`<button type="button" data-gh-tab="n" aria-pressed="true">En kalabalık</button><button type="button" data-gh-tab="a" aria-pressed="false">AA/BA oranı yüksek</button><button type="button" data-gh-tab="f" aria-pressed="false">FF/VF oranı yüksek</button></span></div></div>`+
			`<div class="ap-box"><table class="ap-t is-short" id="gh-t"><thead><tr><th scope="col">Ders</th><th scope="col" class="n w">Not sayısı</th><th scope="col" class="w gh-w">Dağılım</th><th scope="col" class="n">AA/BA</th><th scope="col" class="n">FF/VF</th></tr></thead>`+table+`</table>`+
			`<button type="button" class="ap-more" id="gh-more">Listenin devamını göster</button></div>`+
			`<p class="ap-note" id="gh-note">`+esc(fmt.Sprintf("%s yılında en az %d not girilen %d ders arasında. OBS bir dersin Türkçe, İngilizce ve lab kodlarını tek dağılımda topladığında kodlar aynı satırda durur.", listYear, gradesHubMinTotal, len(pool)))+`</p></section>`,
		`<section class="gh-two"><div class="ap-sec gh-read"><h2>Nasıl okunur?</h2>`+
			`<p><strong>AA/BA</strong>, en yüksek notları (BA+ dahil) alanların payı. <strong>FF</strong> başarısız, <strong>VF</strong> devamsızlıktan kalan demek.</p>`+
			`<p>Dağılım şubeye değil derse ait. Dersi birden fazla hoca verdiyse bütün şubeler birlikte sayılır, yani tek bir hocanın notunu göstermez.</p>`+
			`<p>Geçmiş notların özetidir, senin notunun tahmini değildir. Resmî kayıt için OBS esastır.</p></div>`+
			`<div class="ap-sec gh-br"><h2>Branşa göre</h2><div class="ap-grid is-short" id="gh-grid">`+grid.String()+`</div>`+moreBr+`</div></section>`,
		`<section class="ap-sec"><h2>İlgili sayfalar</h2><ul class="seo-action-list">`+
			`<li><a href="/gano-hesaplama/"><strong>GPA / GANO hesaplama</strong><span>`+esc(landingActionDetails["/gano-hesaplama/"])+`</span></a></li>`+
			`<li><a href="/not-ortalamasi/"><strong>Harf notu katsayıları</strong><span>`+esc(landingActionDetails["/not-ortalamasi/"])+`</span></a></li>`+
			`<li><a href="/hoca/"><strong>Hocalar</strong><span>Hocanın tek başına verdiği derslerin not dağılımını hoca sayfasında gör.</span></a></li>`+
			`<li><a href="/ders-arsivi/"><strong>Geçmiş dönem ders arşivi</strong><span>`+esc(landingActionDetails["/#gecmis"])+`</span></a></li></ul></section>`,
		`</div>`,
		gradesHubScript,
	))
	return b.writePage(filepath.Join(b.outRoot, gradesHubSlug, "index.html"),
		title, description, canonical, fmtDate(b.index.ScrapedAt), content,
		hubSchema(canonical, title, description, h1, dateOf(b.index.ScrapedAt)), false)
}

// gradeStrip, tablo satırındaki üç parçalı şerit (sayılar yan sütunlarda).
func gradeStrip(top, fail int) string {
	return fmt.Sprintf(`<span class="gh-s" aria-hidden="true"><i style="width:%d%%"></i><i></i><i style="width:%d%%"></i></span>`, top, fail)
}

// gradeHubChart, açılıştaki dağılım kartı. JS aynı düğümleri seçilen dersle doldurur.
func (b *Builder) gradeHubChart(e gradeHubEntry, courseSlugs map[string]string) string {
	esc := template.HTMLEscapeString
	peak := 1
	for _, c := range e.y.Counts {
		peak = max(peak, c)
	}
	var bars strings.Builder
	for i, l := range gradeLetterOrder {
		cls := "m"
		if i < 3 {
			cls = "t"
		} else if i >= len(gradeLetterOrder)-2 {
			cls = "f"
		}
		fmt.Fprintf(&bars, `<li class="%s" title="%s: %s kişi"><span>%%%d</span><i style="height:%dpx"></i><b>%s</b></li>`,
			cls, l, trNum(e.y.Counts[i]), pctRound(e.y.Counts[i], e.y.Total), max(2, e.y.Counts[i]*190/peak), l)
	}
	rows := make([]gradeFileRow, 0, 9)
	for _, r := range b.gradesIndex[e.codes[0]] {
		if r.Total > 0 {
			rows = append(rows, r)
		}
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].Donem < rows[j].Donem })
	if len(rows) > 9 {
		rows = rows[len(rows)-9:]
	}
	rate := func(r gradeFileRow) int { return pctRound(r.Grades["FF"]+r.Grades["VF"], r.Total) }
	hi := 1
	for _, r := range rows {
		hi = max(hi, rate(r))
	}
	var hist strings.Builder
	for _, r := range rows {
		y, s := splitGradeTerm(r.Term)
		fmt.Fprintf(&hist, `<li><span>%s %s</span><i><i style="width:%d%%"></i></i><b>%%%d</b></li>`, esc(s), gradeTermYear(y, s), rate(r)*100/hi, rate(r))
	}
	return `<section class="gh-card" id="gh-card" aria-live="polite"><div class="gh-main"><p class="gh-code"><b id="gh-code">` + esc(e.label()) + `</b> <span id="gh-name">` + esc(e.name) + `</span></p>` +
		`<h2 id="gh-head">` + fmt.Sprintf("%%%d AA ya da BA aldı, %%%d kaldı", e.y.top(), e.y.fail()) + `</h2>` +
		`<p class="ap-status" id="gh-sub">` + esc(fmt.Sprintf("%s %s, toplam %s not", e.y.Year, joinTR(e.y.Seasons), trNum(e.y.Total))) + `</p>` +
		`<ol class="gh-bars" id="gh-bars">` + bars.String() + `</ol>` +
		`<p class="gh-key"><span class="t">AA, BA+, BA</span><span class="m">BB+ ile DD arası</span><span class="f">FF ve VF</span></p></div>` +
		`<div class="gh-side"><div><h3>Dönem dönem kalanlar (FF + VF)</h3><ol class="gh-hist" id="gh-hist">` + hist.String() + `</ol></div>` +
		`<a class="gh-go" id="gh-go" href="/ders/` + courseSlugs[e.codes[0]] + `/">` + esc(e.codes[0]) + ` sayfasını aç</a></div></section>`
}

// gradeTermYear, dönemin takvim yılı (güz ilk yıl, bahar ve yaz ikinci yıl).
func gradeTermYear(year, season string) string {
	a, z, ok := strings.Cut(year, "-")
	if !ok || season == "Güz" {
		return a
	}
	return z
}

const gradesHubStyle = `<style>
.gh-top{gap:20px 56px}
.gh-top .ap-intro,.gh-top .ap-search{flex:1 1 420px;min-width:0;width:auto}
.gh-hits{position:absolute;z-index:20;top:100%;left:0;right:0;margin-top:6px;border:1px solid var(--line-hot);border-radius:8px;background:var(--panel);overflow:hidden;box-shadow:0 10px 28px rgba(0,0,0,.16)}
.gh-hits a{display:flex;align-items:baseline;gap:12px;min-height:46px;box-sizing:border-box;padding:11px 14px;border-bottom:1px solid var(--line);color:var(--fg);text-decoration:none}
.gh-hits a:last-child{border-bottom:0}
.gh-hits a:hover,.gh-hits a:focus{background:var(--row-hover)}
.gh-hits b{flex:none;color:var(--cyan)}
.gh-hits p{margin:0;padding:14px}
.gh-card{display:flex;flex-wrap:wrap;gap:26px 48px;margin-top:-18px;padding:clamp(16px,2.4vw,28px);border:1px solid var(--line);border-radius:14px;background:var(--panel)}
.gh-main{flex:999 1 540px;min-width:0;display:grid;gap:14px}
.gh-code{margin:0 0 -10px}
.gh-code b{color:var(--cyan)}
.ap .gh-card h2{font-size:clamp(21px,2.6vw,29px)}
.gh-main .ap-status{margin-top:-8px}
.gh-bars{display:grid;grid-template-columns:repeat(15,minmax(0,1fr));align-items:end;gap:clamp(2px,.6vw,8px);height:240px;margin:0;padding:0;list-style:none}
.gh-bars li{display:grid;gap:4px;text-align:center}
.gh-bars span{color:var(--dim);font:13px var(--mono)}
.gh-bars i{display:block;border-radius:3px 3px 0 0}
.gh-bars b{font-size:clamp(10px,2.6vw,14px);letter-spacing:-.03em}
.gh-bars .t i,.gh-key .t:before,.gh-s i:first-child{background:var(--acid-vivid)}
.gh-bars .m i,.gh-key .m:before{background:var(--ap-mid)}
.gh-bars .f i,.gh-key .f:before,.gh-s i:last-child,.gh-hist i i{background:var(--ap-dark)}
.gh-key{display:flex;flex-wrap:wrap;gap:6px 20px;margin:0;font-size:14px}
.gh-key span{display:flex;align-items:center;gap:7px}
.gh-key span:before{content:"";width:14px;height:14px;border-radius:3px}
.gh-side{flex:1 1 270px;min-width:0;display:flex;flex-direction:column;justify-content:space-between;gap:18px}
.gh-hist{display:grid;gap:6px;margin:10px 0 0;padding:0;list-style:none;font-size:14px}
.gh-hist li{display:grid;grid-template-columns:84px minmax(0,1fr) 44px;gap:8px;align-items:center}
.gh-hist i{display:block;height:14px;border-radius:2px;background:var(--panel-2)}
.gh-hist b{font-weight:400;text-align:right}
.gh-go{display:flex;align-items:center;justify-content:center;min-height:48px;border-radius:8px;background:var(--ap-navy);color:var(--ap-on);font-weight:600;text-decoration:none}
.gh-go:hover{color:var(--ap-on);text-decoration:underline;text-underline-offset:3px}
.gh-s{display:flex;gap:2px;height:16px}
.gh-s i{border-radius:2px}
.gh-s i:nth-child(2){flex:1;background:var(--ap-mid2)}
.gh-w{width:32%}
#gh-t tbody th a{display:inline;color:var(--cyan)}
#gh-t tbody th a:hover{text-decoration:underline;text-underline-offset:3px}
.gh-two{display:flex;flex-wrap:wrap;gap:36px 56px}
.gh-read{flex:1 1 320px;min-width:0;align-content:start}
.gh-read p{margin:0;max-width:62ch}
.gh-br{flex:2 1 500px;min-width:0;align-content:start}
.ap-btn{justify-self:start;min-height:44px;padding:0 16px;border:1px solid var(--line-hot);border-radius:8px;background:var(--panel);color:var(--cyan);font:inherit;font-weight:600;cursor:pointer}
@media(max-width:760px){.gh-bars span{display:none}}
</style>`

const gradesHubScript = `<script>(function(){
var $=function(i){return document.getElementById(i)},q=$('hub-q'),hits=$('gh-hits'),T=$('gh-t'),more=$('gh-more'),H=$('gh-h'),note=$('gh-note');
if(!q||!T)return;
var all=null,wait=null,files={},pick=0,note0=note?note.textContent:'';
var G=['AA','BA+','BA','BB+','BB','CB+','CB','CC+','CC','DC+','DC','DD+','DD','FF','VF'];
var heads={n:'En çok not girilen dersler',a:'AA/BA oranı en yüksek dersler',f:'FF/VF oranı en yüksek dersler'};
function nf(n){return n.toLocaleString('tr-TR')}
function norm(s){return String(s||'').toLocaleLowerCase('tr').replace(/ı/g,'i').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'')}
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function path(s){return['','ders',s,''].join('/')}
// Google betikteki tırnaklı yol kalıplarını bağlantı sanıp tarıyor; adres parçadan kurulur.
function link(s){return'hr'+'ef="'+esc(path(s))+'"'}
function pct(a,b){return b?Math.round(100*a/b):0}
function load(){
  if(all)return Promise.resolve();
  if(!wait)wait=fetch('/data/grades-hub.json').then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(d){d.forEach(function(r){r.k=norm(r[0]+' '+r[1]+' '+r[6])});all=d}).catch(function(e){wait=null;throw e});
  return wait;
}
function find(v){
  var code=all.filter(function(r){return norm(r[0]).indexOf(v)===0}),rest=all.filter(function(r){return norm(r[0]).indexOf(v)!==0&&r.k.indexOf(v)>=0});
  rest.sort(function(a,b){return b[5]-a[5]});
  return code.concat(rest);
}
function suggest(){
  var v=norm(q.value);
  if(!v){hits.hidden=true;hits.innerHTML='';return}
  if(!all){hits.hidden=false;hits.innerHTML='<p>Ders listesi yükleniyor…</p>';load().then(suggest,function(){hits.innerHTML='<p>Ders listesi yüklenemedi. Bağlantını denetleyip yeniden dene.</p>'});return}
  var L=find(v).slice(0,8);
  hits.hidden=false;
  hits.innerHTML=L.length?L.map(function(r){return'<a '+link(r[2])+' data-c="'+esc(r[0])+'"><b>'+esc(r[0])+'</b><span>'+esc(r[1])+'</span></a>'}).join(''):'<p>Bu aramayla eşleşen ders yok. Ders kodunu boşluksuz da yazabilirsin.</p>';
}
function term(s){var m=String(s).match(/^(\d{4})-(\d{4})\s+(\S+)/);if(!m)return null;var n={Fall:'Güz',Spring:'Bahar',Summer:'Yaz'}[m[3]]||m[3];return{y:m[1]+'-'+m[2],s:n,l:n+' '+(n==='Güz'?m[1]:m[2])}}
function show(r){
  var br=r[0].split(' ')[0],my=++pick;
  if(!files[br])files[br]=fetch('/data/grades/'+encodeURIComponent(br)+'.json').then(function(x){if(!x.ok)throw 0;return x.json()});
  files[br].then(function(d){
    if(my!==pick)return;
    var rows=d.filter(function(x){return x.code===r[0]&&x.total>0&&term(x.term)}).sort(function(a,b){return a.donem<b.donem?-1:1});
    if(!rows.length){location.href=path(r[2]);return}
    var yr=rows.reduce(function(a,x){var y=term(x.term).y;return y>a?y:a},''),cur=rows.filter(function(x){return term(x.term).y===yr});
    var tot=0,cnt=G.map(function(){return 0});
    cur.forEach(function(x){tot+=x.total;G.forEach(function(g,i){cnt[i]+=x.grades[g]||0})});
    var sum=cnt.reduce(function(a,b){return a+b},0),mx=Math.max.apply(null,cnt.concat(1)),se=cur.map(function(x){return term(x.term).s});
    $('gh-code').textContent=r[0];$('gh-name').textContent=r[1];
    $('gh-head').textContent=sum<tot*.8?'Bu ders BL/BZ (geçti, kaldı) ile değerlendiriliyor':'%'+pct(cnt[0]+cnt[1]+cnt[2],tot)+' AA ya da BA aldı, %'+pct(cnt[13]+cnt[14],tot)+' kaldı';
    $('gh-sub').textContent=yr+' '+(se.length>1?se.slice(0,-1).join(', ')+' ve '+se[se.length-1]:se[0])+', toplam '+nf(tot)+' not';
    $('gh-bars').innerHTML=G.map(function(g,i){return'<li class="'+(i<3?'t':i>12?'f':'m')+'" title="'+g+': '+nf(cnt[i])+' kişi"><span>%'+pct(cnt[i],tot)+'</span><i style="height:'+Math.max(2,Math.round(cnt[i]/mx*190))+'px"></i><b>'+g+'</b></li>'}).join('');
    var h=rows.slice(-9).map(function(x){return[term(x.term).l,pct((x.grades.FF||0)+(x.grades.VF||0),x.total)]}),hi=Math.max.apply(null,h.map(function(x){return x[1]}).concat(1));
    $('gh-hist').innerHTML=h.map(function(x){return'<li><span>'+x[0]+'</span><i><i style="width:'+Math.round(x[1]*100/hi)+'%"></i></i><b>%'+x[1]+'</b></li>'}).join('');
    var go=$('gh-go');go.href=path(r[2]);go.textContent=r[0]+' sayfasını aç';
    $('gh-card').scrollIntoView({block:'nearest'});
  }).catch(function(){delete files[br];if(my===pick)location.href=path(r[2])});
}
function body(id){
  [].forEach.call(T.tBodies,function(b){b.hidden=b.getAttribute('data-gh-body')!==id});
  [].forEach.call(document.querySelectorAll('[data-gh-tab]'),function(x){x.setAttribute('aria-pressed',x.getAttribute('data-gh-tab')===id?'true':'false')});
}
function branch(br){
  load().then(function(){
    var L=all.filter(function(r){return r[0].split(' ')[0]===br}),b=T.querySelector('[data-gh-body="br"]');
    if(!b){b=document.createElement('tbody');b.setAttribute('data-gh-body','br');T.appendChild(b)}
    b.innerHTML=L.map(function(r){return'<tr><th scope="row"><b><a '+link(r[2])+'>'+esc(r[0])+'</a></b><span>'+esc(r[1])+'</span></th><td class="n w">'+nf(r[5])+'</td><td class="w"><span class="gh-s" aria-hidden="true"><i style="width:'+r[3]+'%"></i><i></i><i style="width:'+r[4]+'%"></i></span></td><td class="n">%'+r[3]+'</td><td class="n">%'+r[4]+'</td></tr>'}).join('');
    body('br');more.hidden=true;H.textContent=br+' dersleri ('+L.length+')';
    note.textContent='Her ders için notu açıklanan en son akademik yıl. ';
    var a=document.createElement('a');a.href='/brans/'+encodeURIComponent(br)+'/';a.textContent=br+' branş sayfası';note.appendChild(a);
    $('gh-list').scrollIntoView();
  }).catch(function(){location.href='/brans/'+encodeURIComponent(br)+'/'});
}
function plain(e){return!(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button)}
q.addEventListener('focus',function(){load().catch(function(){});if(q.value)suggest()});
q.addEventListener('input',suggest);
q.addEventListener('keydown',function(e){
  if(e.key==='Escape')hits.hidden=true;
  var a=hits.querySelector('a');
  if(!a||hits.hidden)return;
  if(e.key==='Enter'){e.preventDefault();a.click()}
  if(e.key==='ArrowDown'){e.preventDefault();a.focus()}
});
hits.addEventListener('keydown',function(e){
  var a=document.activeElement;
  if(e.key==='ArrowDown'&&a.nextElementSibling){e.preventDefault();a.nextElementSibling.focus()}
  if(e.key==='ArrowUp'){e.preventDefault();(a.previousElementSibling||q).focus()}
  if(e.key==='Escape'){hits.hidden=true;q.focus()}
});
hits.addEventListener('click',function(e){
  var a=e.target.closest('a');
  if(!a||!plain(e))return;
  e.preventDefault();
  var r=all.filter(function(x){return x[0]===a.getAttribute('data-c')})[0];
  hits.hidden=true;q.value='';
  if(r)show(r);
});
document.addEventListener('click',function(e){if(!e.target.closest('.ap-search'))hits.hidden=true});
[].forEach.call(document.querySelectorAll('[data-gh-tab]'),function(x){x.addEventListener('click',function(){var id=x.getAttribute('data-gh-tab');body(id);T.classList.add('is-short');more.hidden=false;H.textContent=heads[id];note.textContent=note0})});
more.addEventListener('click',function(){T.classList.remove('is-short');more.hidden=true});
$('gh-grid').addEventListener('click',function(e){var a=e.target.closest('[data-gh-br]');if(!a||!plain(e))return;e.preventDefault();branch(a.getAttribute('data-gh-br'))});
var ab=$('gh-allbr');
if(ab)ab.addEventListener('click',function(){$('gh-grid').classList.remove('is-short');ab.hidden=true});
})();</script>`
