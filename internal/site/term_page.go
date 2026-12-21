package site

// /dersler/<dönem>/ sayfaları: güz, bahar ve yaz için tek ortak şablon.
//
// Sayfa JavaScript olmadan da ders listesini gösterir. Küçük dönemlerde (yaz)
// bütün dersler HTML'dedir; büyük dönemlerde en kalabalık termStaticRows ders
// HTML'de durur, arama/süzgeç /data/terms/<dönem>/courses.json'dan çalışır.
//
// Arşivde bazı dönemlerin yazılan sayısı (2024-2025 Yaz, 2025-2026 Güz), bazı
// dönemlerin kontenjanı da (2022-2023 Güz) hiç yok. Böyle dönemlerde o bilgi
// "0" diye gösterilmez, sütun ve metin kendini daraltır.

import (
	"encoding/json"
	"fmt"
	"html/template"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"itu-scraper/internal/term"
)

const (
	termStaticAll  = 300 // bu sayıya kadar bütün dersler HTML'e yazılır
	termStaticRows = 100 // daha büyük dönemlerde HTML'e yazılan ders sayısı
	termShortRows  = 20  // JS varken ilk bakışta açık duran satır sayısı
	termHistoryLen = 6   // "son 6 yaz" sütununun uzunluğu
)

// termCourse, bir dönemdeki tek ders kodunun şube toplamı.
type termCourse struct {
	Code, Name, Branch       string
	Sections, Cap, Enr, Full int
	Grad                     int // lisansüstü şube sayısı (yalnız yeni dönemlerde taranıyor)
	Instructors              []string
	Days                     [7]bool
}

// allFull, dersin bütün şubelerinin dolu olduğunu söyler.
func (c *termCourse) allFull() bool { return c.Sections > 0 && c.Full == c.Sections }

var (
	trDayNames  = []string{"Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"}
	trDayShort  = []string{"Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"}
	enDayShort  = []string{"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"}
	instrJoinRe = regexp.MustCompile(`\s*,\s*/\s*|\s*/\s*|\s*,\s*`)
)

// cleanInstructor, OBS'nin "Ad Soyad , / Ad Soyad" biçimini virgüle indirger.
func cleanInstructor(s string) string {
	s = strings.Trim(instrJoinRe.ReplaceAllString(strings.TrimSpace(s), ", "), " ,")
	if s == "-" || s == "." || s == "--" {
		return ""
	}
	return s
}

// addTermRow, search.json satırını dönemin ders toplamlarına ekler.
func (b *Builder) addTermRow(slug string, r []json.RawMessage) {
	if len(r) < 8 {
		return
	}
	var code, name, branch, instr, when string
	var capacity, enrolled int
	json.Unmarshal(r[1], &code)
	json.Unmarshal(r[2], &name)
	json.Unmarshal(r[3], &branch)
	json.Unmarshal(r[4], &instr)
	json.Unmarshal(r[5], &when)
	json.Unmarshal(r[6], &capacity)
	json.Unmarshal(r[7], &enrolled)
	if code == "" {
		return
	}
	if b.termCourses == nil {
		b.termCourses = map[string]map[string]*termCourse{}
	}
	m := b.termCourses[slug]
	if m == nil {
		m = map[string]*termCourse{}
		b.termCourses[slug] = m
	}
	c := m[code]
	if c == nil {
		c = &termCourse{Code: code, Name: name, Branch: branch}
		m[code] = c
	}
	c.Sections++
	if len(r) > 8 {
		var level string
		json.Unmarshal(r[8], &level)
		if level == "LU" || level == "LUI" {
			c.Grad++
		}
	}
	c.Cap += capacity
	c.Enr += enrolled
	if capacity > 0 && enrolled >= capacity {
		c.Full++
	}
	if in := cleanInstructor(instr); in != "" {
		known := false
		for _, x := range c.Instructors {
			if x == in {
				known = true
				break
			}
		}
		if !known {
			c.Instructors = append(c.Instructors, in)
		}
	}
	for _, part := range strings.Split(when, "|") {
		f := strings.Fields(part)
		if len(f) == 0 {
			continue
		}
		for i, d := range trDayNames {
			if f[0] == d {
				c.Days[i] = true
			}
		}
	}
}

// termSeason, slug'ın mevsim ekini döner ("2025-2026-yaz" -> "yaz").
func termSeason(slug string) string {
	if i := strings.LastIndexByte(slug, '-'); i >= 0 {
		return slug[i+1:]
	}
	return ""
}

// termYear, dönemin başladığı takvim yılı: güz ilk yıl, bahar ve yaz ikinci yıl.
func termYear(slug string) string {
	p := strings.Split(slug, "-")
	if len(p) < 3 {
		return slug
	}
	if p[2] == "guz" {
		return p[0]
	}
	return p[1]
}

// sameSeasonTerms, arşivde verisi olan aynı mevsimin bu döneme kadarki
// dönemlerini eskiden yeniye verir (slug'ın kendisi sonda).
func (b *Builder) sameSeasonTerms(slug string) []string {
	season, key := termSeason(slug), term.SortKey(slug)
	var out []string
	for s := range b.termCourses {
		if termSeason(s) == season && term.SortKey(s) <= key {
			out = append(out, s)
		}
	}
	sort.Slice(out, func(i, j int) bool { return term.SortKey(out[i]) < term.SortKey(out[j]) })
	return out
}

// altCourseName, dersin öteki dildeki adını verir (MAT 271E <-> MAT 271):
// "olasılık" yazan da İngilizce adlı dersi bulsun.
func (b *Builder) altCourseName(code string) string {
	alt := code + "E"
	if strings.HasSuffix(code, "E") {
		alt = strings.TrimSuffix(code, "E")
	}
	if hc := b.courses[alt]; hc != nil {
		return hc.Name
	}
	return ""
}

// termWords, mevsime göre değişen metin parçaları.
type termWords struct{ plain, genitive, plural string }

func seasonWords(season, lang string) termWords {
	if lang == "en" {
		switch season {
		case "yaz":
			return termWords{"summer", "summers", "Summer"}
		case "bahar":
			return termWords{"spring", "springs", "Spring"}
		}
		return termWords{"fall", "falls", "Fall"}
	}
	switch season {
	case "yaz":
		return termWords{"yaz", "yazın", "Yaz"}
	case "bahar":
		return termWords{"bahar", "baharın", "Bahar"}
	}
	return termWords{"güz", "güzün", "Güz"}
}

func (b *Builder) writeTermPage(tr termRow, courseSlugs map[string]string) error {
	en := b.l.Code == "en"
	t := func(trText, enText string) string {
		if en {
			return enText
		}
		return trText
	}
	esc := template.HTMLEscapeString
	num := func(n int) string {
		if en {
			return strings.ReplaceAll(trNum(n), ".", ",")
		}
		return trNum(n)
	}
	prefix, days := "", trDayShort
	if en {
		prefix, days = "/en", enDayShort
	}
	slug := tr.tref.Slug
	season := termSeason(slug)
	w := seasonWords(season, b.l.Code)
	termLabel := localizedTermLabel(slug, tr.tref.Label, b.l.Code)
	shortLabel := strings.TrimSuffix(shortTermLabel(termLabel), " Term")
	canonical := fmt.Sprintf("%s%s/dersler/%s/", baseURL, prefix, slug)

	title := termLabel + " " + b.l.TermSuffix
	h1 := t(termLabel+"'nde açılan dersler", "Courses offered in "+termLabel)
	if season == "yaz" {
		h1 = t(strings.TrimSuffix(slug, "-yaz")+" yaz okulunda açılan dersler", h1)
		title = t(termLabel+" · yaz okulu açılan dersler", title)
	}
	desc := fmt.Sprintf(b.l.TermLeadFmt, termLabel, tr.meta.Courses, tr.meta.Sections, len(tr.meta.Branches))
	if !en {
		desc = fmt.Sprintf("İTÜ %s: açılan %s ders ve %s şube. Ders kodu, ders adı veya hocaya göre ara; gün, hoca ve kontenjan bilgisini gör.",
			termLabel, num(tr.meta.Courses), num(tr.meta.Sections))
	}

	// --- veri ---
	var list []*termCourse
	totCap, totEnr, totFull := 0, 0, 0
	for _, c := range b.termCourses[slug] {
		list = append(list, c)
		totCap, totEnr, totFull = totCap+c.Cap, totEnr+c.Enr, totFull+c.Full
	}
	hasCap, hasEnr := totCap > 0, totCap > 0 && totEnr > 0
	sort.Slice(list, func(i, j int) bool {
		x, y := list[i], list[j]
		// Yazılan sayısı yoksa şube sayısı: OBS'deki tek tük hatalı kontenjan
		// (ör. 5301) listenin başına geçmesin.
		if !hasEnr && x.Sections != y.Sections {
			return x.Sections > y.Sections
		}
		if x.Enr != y.Enr {
			return x.Enr > y.Enr
		}
		if x.Cap != y.Cap {
			return x.Cap > y.Cap
		}
		if x.Sections != y.Sections {
			return x.Sections > y.Sections
		}
		return x.Code < y.Code
	})
	same := b.sameSeasonTerms(slug)
	recent := same
	if len(recent) > termHistoryLen {
		recent = recent[len(recent)-termHistoryLen:]
	}
	hasHist := len(recent) >= 3
	histOf := func(code string) string {
		var s strings.Builder
		for _, x := range recent {
			if b.termCourses[x][code] != nil {
				s.WriteByte('1')
			} else {
				s.WriteByte('0')
			}
		}
		return s.String()
	}
	instrOf := func(c *termCourse) string {
		switch len(c.Instructors) {
		case 0:
			return ""
		case 1:
			return c.Instructors[0]
		}
		return fmt.Sprintf("%s +%d", c.Instructors[0], len(c.Instructors)-1)
	}
	daysOf := func(c *termCourse) string {
		var d []string
		for i, on := range c.Days {
			if on {
				d = append(d, days[i])
			}
		}
		return strings.Join(d, " ")
	}

	// Arama/süzgeç indeksi. Gün kısaltmaları TR yazılır; EN sayfa çevirir.
	if !en {
		rows := make([][]any, 0, len(list))
		for _, c := range list {
			full := 0
			if c.allFull() {
				full = 1
			}
			row := []any{c.Code, c.Name, c.Sections, c.Cap, c.Enr, full, instrOf(c), daysOf(c), histOf(c.Code), b.altCourseName(c.Code)}
			if courseSlugs[c.Code] == "" {
				row = append(row, 0) // ders sayfası yok: bağlantı verilmez
			}
			rows = append(rows, row)
		}
		data, err := json.Marshal(rows)
		if err != nil {
			return err
		}
		if err := writeFileIfChanged(filepath.Join(b.root, "data", "terms", slug, "courses.json"), data); err != nil {
			return err
		}
	}

	// --- üst bölüm ---
	var lead string
	{
		lead = t(fmt.Sprintf("%s ders, %s şube açıldı.", num(len(list)), num(tr.meta.Sections)),
			fmt.Sprintf("%s courses in %s sections.", num(len(list)), num(tr.meta.Sections)))
		switch {
		case hasEnr:
			lead += t(fmt.Sprintf(" %s şube tamamen doldu, toplam doluluk %%%d.", num(totFull), pctRound(totEnr, totCap)),
				fmt.Sprintf(" %s sections filled up; overall occupancy is %d%%.", num(totFull), pctRound(totEnr, totCap)))
		case hasCap:
			lead += t(fmt.Sprintf(" Toplam kontenjan %s. Bu dönemin yazılan sayıları arşivde yok.", num(totCap)),
				fmt.Sprintf(" Total quota is %s. Enrolment counts are not in the archive for this term.", num(totCap)))
		default:
			lead += t(" Bu dönemin kontenjan bilgisi arşivde yok.", " Quota data is not in the archive for this term.")
		}
	}

	arrow := `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`
	openBar := fmt.Sprintf(`<a class="ap-open" %s><strong>%s</strong><span>%s%s</span></a>`,
		appLinkAttrs(appURL(b.index.CurrentSlug, map[string]string{"term": slug})),
		esc(t("Dersler sayfasında "+shortLabel+" dönemini aç", "Open "+termLabel+" in the course search")),
		esc(t("Gün, saat ve CRN ile ara", "Filter by day, time and CRN")), arrow)

	// Aynı mevsimin şube sayıları. Eski dönemlerde yalnız lisans tarandığından
	// karşılaştırma lisans şubeleriyle yapılır; yoksa yeni dönem yapay yüksek çıkar.
	chart := ""
	if len(same) >= 2 {
		shown := same
		if len(shown) > 10 {
			shown = shown[len(shown)-10:]
		}
		grad := false
		secs := func(s string) int {
			n := 0
			for _, c := range b.termCourses[s] {
				n += c.Sections - c.Grad
				grad = grad || c.Grad > 0
			}
			return n
		}
		peak := 1
		for _, s := range shown {
			peak = max(peak, secs(s))
		}
		var bars strings.Builder
		for _, s := range shown {
			n, cls := secs(s), ""
			if s == slug {
				cls = ` aria-current="page"`
			}
			fmt.Fprintf(&bars, `<li><a href="%s/dersler/%s/"%s aria-label="%s"><span>%s</span><i style="height:%dpx"></i><span>%s</span></a></li>`,
				prefix, s, cls,
				esc(fmt.Sprintf("%s: %s %s", localizedTermLabel(s, trTermLabel(s), b.l.Code), num(n), b.l.StatSections)),
				num(n), max(3, n*130/peak), esc(termYear(s)))
		}
		prev := same[len(same)-2]
		only := ""
		if grad {
			only = t(" Lisansüstü şubeler eski dönemlerde taranmadığından grafiğe katılmadı.", " Graduate sections are left out because older terms were not scanned for them.")
		}
		chart = fmt.Sprintf(`<figure class="ap-years"><figcaption>%s</figcaption><ol>%s</ol><p>%s</p></figure>`,
			esc(t(w.plural+" dönemlerinde açılan şube sayısı", "Sections offered in "+w.genitive)), bars.String(),
			esc(t(fmt.Sprintf("Arşivdeki bir önceki %s (%s): %s şube. Sütuna basınca o dönem açılır.", w.plain, termYear(prev), num(secs(prev)))+only,
				fmt.Sprintf("Previous %s in the archive (%s): %s sections. Select a bar to open that term.", w.plain, termYear(prev), num(secs(prev)))+only)))
	}

	// --- ders tablosu ---
	quotaHead := t("Yazılan / kontenjan", "Enrolled / quota")
	if !hasEnr {
		quotaHead = t("Kontenjan", "Quota")
	}
	histHead := t(fmt.Sprintf("Son %d %s", len(recent), w.plain), fmt.Sprintf("Last %d %s", len(recent), w.genitive))
	secWord := func(n int) string {
		if en && n == 1 {
			return "1 section"
		}
		return num(n) + " " + b.l.StatSections
	}
	static := list
	if len(static) > termStaticAll {
		static = static[:termStaticRows]
	}
	var body strings.Builder
	for i, c := range static {
		cls := ""
		if i >= termShortRows {
			cls = ` class="x"`
		}
		label := `<b>` + esc(c.Code) + `</b><span>` + esc(c.Name) + `</span>`
		if s := courseSlugs[c.Code]; s != "" {
			label = `<a href="/ders/` + s + `/">` + label + `</a>`
		}
		in, dy := instrOf(c), daysOf(c)
		if in == "" {
			in = t("Açıklanmadı", "Not announced")
		}
		if dy == "" {
			dy = t("Belirtilmemiş", "Not listed")
		}
		fmt.Fprintf(&body, `<tr%s><th scope="row">%s</th><td class="w">%s</td><td class="w d">%s</td><td class="q">`, cls, label, esc(in), dy)
		switch {
		case hasEnr && c.Cap > 0:
			fmt.Fprintf(&body, `<b>%d / %d</b>`, c.Enr, c.Cap)
		case hasCap && c.Cap > 0:
			fmt.Fprintf(&body, `<b>%d</b>`, c.Cap)
		}
		body.WriteString(`<span>` + secWord(c.Sections))
		if c.allFull() {
			body.WriteString(` · <em>` + t("dolu", "full") + `</em>`)
		}
		body.WriteString(`</span></td>`)
		if hasHist {
			h := histOf(c.Code)
			fmt.Fprintf(&body, `<td>%s</td>`, histBoxes(h, t(fmt.Sprintf("Son %d %s %d tanesinde açıldı", len(h), w.genitive, strings.Count(h, "1")),
				fmt.Sprintf("Offered in %d of the last %d %s", strings.Count(h, "1"), len(h), w.genitive))))
		}
		body.WriteString(`</tr>`)
	}
	histTH := ""
	if hasHist {
		histTH = `<th scope="col">` + esc(histHead) + `</th>`
	}

	var opts strings.Builder
	var brs []branchLink
	for _, br := range tr.meta.Branches {
		brs = append(brs, branchLink{Code: br.Code, Sections: br.Sections})
	}
	sort.Slice(brs, func(i, j int) bool { return brs[i].Code < brs[j].Code })
	var brGrid strings.Builder
	for _, br := range brs {
		fmt.Fprintf(&opts, `<option value="%s">%s (%s)</option>`, esc(br.Code), esc(br.Code), secWord(br.Sections))
		fmt.Fprintf(&brGrid, `<a href="%s/brans/%s/"><b>%s</b><span>%s</span></a>`, prefix, esc(br.Code), esc(br.Code), num(br.Sections))
	}

	chips := `<button type="button" data-ap-tab="all" aria-pressed="true">` + t("Hepsi", "All") + `</button>`
	if len(recent) >= 4 {
		chips += `<button type="button" data-ap-tab="sure" aria-pressed="false">` + esc(t("Çoğu "+w.plain+" açılanlar", "Offered most "+w.genitive)) + `</button>`
	}
	if hasEnr {
		chips += `<button type="button" data-ap-tab="full" aria-pressed="false">` + t("Tamamen dolanlar", "Completely full") + `</button>`
	}
	order := t("en çok öğrencisi olandan başlayarak", "largest enrolment first")
	if !hasEnr {
		order = t("şubesi en çok olandan başlayarak", "most sections first")
	}
	more := ""
	if len(list) > termShortRows {
		more = fmt.Sprintf(`<button type="button" class="ap-more" id="ap-more">%s</button>`,
			esc(t(fmt.Sprintf("Kalan %s dersi göster", num(len(list)-termShortRows)), fmt.Sprintf("Show the remaining %s courses", num(len(list)-termShortRows)))))
	}
	years := make([]string, len(recent))
	for i, s := range recent {
		years[i] = termYear(s)
	}
	note := ""
	if hasHist {
		note = t(histHead+" sütunu soldan sağa "+strings.Join(years, ", ")+"; dolu kutu, dersin o dönem açıldığını gösterir. ",
			"The "+strings.ToLower(histHead)+" column runs "+strings.Join(years, ", ")+" from left to right; a filled box means the course was offered. ")
	}
	note += t("Veri: OBS, "+fmtDate(tr.tref.ScrapedAt)+" taraması.", "Data: OBS, scraped "+dateOf(tr.tref.ScrapedAt)+".")

	if len(static) < len(list) {
		note = t(fmt.Sprintf("Liste en kalabalık %d dersle açılır; arama bütün derslere bakar. ", len(static)),
			fmt.Sprintf("The list opens with the %d largest courses; search covers all of them. ", len(static))) + note
	}

	table := `<section class="ap-sec"><div class="ap-head"><h2>` + t("Açılan dersler", "Courses") + `</h2><div class="ap-tools js"><span role="group" aria-label="` +
		t("Listeyi süz", "Filter the list") + `">` + chips + `</span><label for="ap-br">` + t("Branş", "Branch") + `</label><select id="ap-br"><option value="">` +
		t(fmt.Sprintf("Hepsi (%d)", len(brs)), fmt.Sprintf("All (%d)", len(brs))) + `</option>` + opts.String() + `</select></div></div>` +
		`<p class="ap-status" id="ap-status" aria-live="polite">` + num(len(list)) + t(" ders, ", " courses, ") + order + `</p>` +
		`<div class="ap-box"><table class="ap-t is-short" id="ap-t"><thead><tr><th scope="col">` + t("Ders", "Course") + `</th><th scope="col" class="w">` +
		t("Öğretim üyesi", "Instructor") + `</th><th scope="col" class="w">` + t("Günler", "Days") + `</th><th scope="col">` + quotaHead + `</th>` + histTH +
		`</tr></thead><tbody>` + body.String() + `</tbody></table>` +
		`<p class="ap-none" id="ap-none" hidden>` + t(`Bu dönemde eşleşen ders yok. <a href="/#gecmis">Geçmiş dönemlerde ara</a>`, `No matching course this term. <a href="/?lang=en#gecmis">Search past terms</a>`) + `</p>` +
		more + `</div>` +
		`<p class="ap-note">` + esc(note) + ` <a href="/data/terms/` + slug + `/all.csv" rel="nofollow">` + t("CSV indir", "Download CSV") + `</a> · <a href="/data/terms/` + slug + `/search.json" rel="nofollow">JSON</a></p></section>`

	cfg, _ := json.Marshal(map[string]any{
		"u": "/data/terms/" + slug + "/courses.json", "enr": hasEnr, "cap": hasCap, "hist": hasHist, "n": len(recent),
		"static": len(static), "short": termShortRows, "en": en, "gen": w.genitive, "order": order,
	})

	content := template.HTML(buildContent(
		archiveStyle,
		`<div class="ap">`,
		openBar,
		`<section class="ap-top"><div class="ap-intro">`,
		fmt.Sprintf(`<nav class="crumb" aria-label="Breadcrumb"><a href="/">%s</a> › <span>%s</span></nav>`, esc(b.l.CrumbHome), esc(termLabel)),
		`<h1>`+esc(h1)+`</h1>`,
		b.liveBadge(tr.meta.Live),
		`<p class="ap-lead">`+esc(lead)+`</p>`,
		`<div class="ap-search js"><label for="ap-q">`+t("Ders kodu, ders adı veya hoca ara", "Search by course code, name or instructor")+`</label><input id="ap-q" type="search" autocomplete="off" spellcheck="false" placeholder="`+t("ör. MAT 271E, Mukavemet", "e.g. MAT 271E, Economics")+`"></div>`,
		`</div>`, chart, `</section>`,
		table,
		b.termSpotlight(list, recent, w, hasEnr, courseSlugs, t),
		`<section class="ap-sec"><h2>`+t("Branşa göre", "By branch")+`</h2><div class="ap-grid">`+brGrid.String()+`</div><p class="ap-note">`+
			t("Sayılar bu dönem açılan şube sayısıdır.", "Numbers are sections offered this term.")+`</p></section>`,
		`</div>`,
		`<script>window.AP=`+string(cfg)+`;</script>`,
		termPageScript,
	))
	jsonld := jsonldScript([]any{
		map[string]any{
			"@context":    "https://schema.org",
			"@type":       "WebPage",
			"url":         canonical,
			"name":        title,
			"description": desc,
			"inLanguage":  b.l.Code,
		},
	})
	return b.writePage(filepath.Join(b.outRoot, "dersler", slug, "index.html"),
		title, desc, canonical, fmtDate(tr.tref.ScrapedAt), content, jsonld, false,
		b.translatedDataPageOpts(fmt.Sprintf("/dersler/%s/", slug)))
}

// termSpotlight, lacivert bölüm. Yazda "her yaz açılan dersler" (sonraki yazı
// planlayana yarar); güz ve baharda dersler zaten her yıl açıldığından bütün
// şubeleri dolan en kalabalık dersler.
func (b *Builder) termSpotlight(list []*termCourse, recent []string, w termWords, hasEnr bool, courseSlugs map[string]string, t func(string, string) string) string {
	var pick []*termCourse
	var head, text string
	if len(recent) >= 4 && termSeason(recent[len(recent)-1]) == "yaz" {
		for _, c := range list {
			always := true
			for _, s := range recent {
				if b.termCourses[s][c.Code] == nil {
					always = false
					break
				}
			}
			if always {
				pick = append(pick, c)
			}
		}
		head = t(fmt.Sprintf("Son %d %s hepsinde açılan dersler", len(recent), w.genitive), fmt.Sprintf("Offered in each of the last %d %s", len(recent), w.genitive))
		text = t("Sonraki yazı planlıyorsan önce bunlara bak. Açılacaklarının garantisi yok; kararı bölümler her yıl yeniden verir.",
			"Start here if you are planning the next summer. There is no guarantee; departments decide every year.")
	} else if hasEnr {
		for _, c := range list {
			if c.allFull() {
				pick = append(pick, c)
			}
		}
		head = t("Bütün şubeleri dolan en kalabalık dersler", "Largest courses with every section full")
		text = t("Kayıtta önce bunlara bak; arşivdeki son taramada boş yerleri kalmamıştı.", "Look at these first when registering; they had no seats left at the last scan.")
	}
	if len(pick) == 0 {
		return ""
	}
	if len(pick) > 16 {
		pick = pick[:16]
	}
	sort.Slice(pick, func(i, j int) bool { return pick[i].Code < pick[j].Code })
	var li strings.Builder
	for _, c := range pick {
		in := `<b>` + template.HTMLEscapeString(c.Code) + `</b><span>` + template.HTMLEscapeString(c.Name) + `</span>`
		if s := courseSlugs[c.Code]; s != "" {
			in = `<a href="/ders/` + s + `/">` + in + `</a>`
		}
		li.WriteString(`<li>` + in + `</li>`)
	}
	return `<section class="ap-spot"><div><h2>` + template.HTMLEscapeString(head) + `</h2><p>` + template.HTMLEscapeString(text) + `</p></div><ul>` + li.String() + `</ul></section>`
}

// histBoxes, "0101" dizisini dolu/boş kutulara çevirir.
func histBoxes(bits, label string) string {
	var s strings.Builder
	s.WriteString(`<span class="ap-h" role="img" aria-label="` + template.HTMLEscapeString(label) + `">`)
	for _, r := range bits {
		if r == '1' {
			s.WriteString(`<i class="o"></i>`)
		} else {
			s.WriteString(`<i></i>`)
		}
	}
	return s.String() + `</span>`
}

// trTermLabel, slug'dan Türkçe etiket kurar ("2025-2026-guz" -> "2025-2026 Güz Dönemi").
func trTermLabel(slug string) string {
	return strings.TrimSuffix(slug, "-"+termSeason(slug)) + " " + seasonWords(termSeason(slug), "tr").plural + " Dönemi"
}

func pctRound(part, total int) int {
	if total <= 0 {
		return 0
	}
	return (part*200 + total) / (2 * total)
}

// archiveStyle, dönem sayfaları ile /not-dagilimi/ sayfasının ortak stili.
// .js öğeleri ve kısaltılmış listeler yalnız JS çalışınca devreye girer: tema
// betiği <html>'e data-theme yazar, JS yoksa bu öznitelik de yoktur.
const archiveStyle = `<style>
.ap{--ap-navy:#1f3f6b;--ap-navy-line:#4b668c;--ap-on:#fff;--ap-gold:#f0d27a;--ap-mute:#a9b8ae;--ap-mid:#8fa3bd;--ap-mid2:#c9d3df;--ap-on-chip:#f0dda0;--ap-dark:#1f2a24;display:grid;grid-template-columns:minmax(0,1fr);gap:44px;padding:16px 0 24px;font-size:15px;line-height:1.5}
[data-theme="dark"] .ap{--ap-navy:#10213a;--ap-navy-line:#2b456b;--ap-gold:#ffc857;--ap-mute:#55554e;--ap-mid:#46688f;--ap-mid2:#22384f;--ap-on-chip:#3a300f;--ap-dark:#e9e6dc}
html:not([data-theme]) .js,html:not([data-theme]) .ap-more{display:none}
.ap h1{margin:0;font-family:"Space Grotesk",var(--sans);font-size:clamp(28px,4vw,42px);line-height:1.1;letter-spacing:-.01em;text-wrap:balance}
.ap h2{margin:0;font-family:"Space Grotesk",var(--sans);font-size:23px;line-height:1.2;text-transform:none;letter-spacing:0}
.ap h3{margin:0;font-size:15px}
.ap .crumb{margin:0}
.ap b{font-family:var(--mono);font-variant-numeric:tabular-nums}
.ap-open{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:2px 24px;margin-bottom:-18px;padding:13px 18px;border-radius:8px;background:var(--ap-navy);color:var(--ap-on);text-decoration:none}
.ap-open strong{font-size:16px}
.ap-open span{display:flex;align-items:center;gap:8px}
.ap-open:hover{color:var(--ap-on);text-decoration:underline;text-underline-offset:3px}
.ap-top{display:flex;flex-wrap:wrap;align-items:flex-end;gap:28px 56px}
.ap-intro{flex:999 1 460px;min-width:0;display:grid;gap:14px;justify-items:start}
.ap-lead{margin:0;max-width:58ch;color:var(--dim);font-size:17px;text-wrap:pretty}
.ap-search{display:grid;gap:6px;width:100%;position:relative}
.ap-search label,.ap-tools label{font-size:14px;font-weight:600}
.ap-search input{box-sizing:border-box;width:100%;height:52px;padding:0 16px;border:2px solid var(--cyan);border-radius:8px;background:var(--panel);color:var(--fg);font:inherit;font-size:16px}
.ap-years{flex:1 1 380px;min-width:0;margin:0;display:grid;gap:10px}
.ap-years figcaption{font-weight:600}
.ap-years ol{display:flex;align-items:flex-end;gap:clamp(3px,.5vw,6px);height:180px;margin:0;padding:0;list-style:none}
.ap-years li{flex:1 1 0;min-width:0;max-width:64px}
.ap-years a{display:grid;grid-template-columns:minmax(0,1fr);justify-items:center;gap:4px;text-align:center;text-decoration:none;color:var(--fg);font:12px/1.4 var(--mono);font-variant-numeric:tabular-nums}
.ap-years i{display:block;width:100%;border-radius:3px 3px 0 0;background:var(--ap-mute)}
.ap-years a:hover i{background:var(--cyan)}
.ap-years a[aria-current] i{background:var(--acid-vivid)}
.ap-years a[aria-current]{font-weight:700}
.ap-years p,.ap-note{margin:0;color:var(--dimmer);font-size:13px}
.ap-sec{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.ap-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px}
.ap-tools,.ap-tools>span{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.ap-tools button{min-height:44px;padding:0 14px;border:1px solid var(--line-hot);border-radius:999px;background:var(--panel);color:var(--fg);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.ap-tools button[aria-pressed="true"]{background:var(--ap-on-chip);border-color:var(--acid)}
.ap-tools select{height:44px;padding:0 10px;border:1px solid var(--line-hot);border-radius:8px;background:var(--panel);color:var(--fg);font:inherit}
.ap-status{margin:0;color:var(--dim);font-size:14px}
.ap-box{border:1px solid var(--line);border-radius:14px;background:var(--panel);overflow:clip}
.ap-t{width:100%;min-width:0;font-size:15px;border-collapse:separate;border-spacing:0}
.ap-t th,.ap-t td{padding:10px 14px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle;font-weight:400}
.ap .ap-t thead th{color:var(--dimmer);font:600 13px/1.4 var(--sans);letter-spacing:0;text-transform:none;white-space:normal;border-color:var(--line-hot)}
.ap-t tbody tr:hover>*{background:var(--row-hover)}
.ap-t tbody th a{display:block;text-decoration:none}
.ap-t tbody th span,.ap-t .q span{display:block}
.ap-t tbody th b{color:var(--cyan);font-size:14px}
.ap-t tbody th span{color:var(--fg)}
.ap-t tbody th a:hover span{text-decoration:underline;text-underline-offset:3px}
.ap-t .d{color:var(--dim);font-size:14px}
.ap-t .q b{font-weight:400;white-space:nowrap}
.ap-t .q span{color:var(--dimmer);font-size:13px}
.ap-t .q em{color:var(--red);font-style:normal;font-weight:600}
.ap-t .n{text-align:right;font-family:var(--mono);font-variant-numeric:tabular-nums;white-space:nowrap}
html[data-theme] .is-short .x{display:none}
.ap-h{display:inline-flex;gap:3px}
.ap-h i{width:9px;height:18px;border-radius:2px;box-shadow:inset 0 0 0 1px var(--ap-mute)}
.ap-h .o{background:var(--cyan);box-shadow:none}
.ap-none{margin:0;padding:26px 18px}
.ap-more{display:block;width:100%;min-height:50px;border:0;background:var(--panel-2);color:var(--cyan);font:inherit;font-weight:600;cursor:pointer}
.ap [hidden]{display:none!important}
.ap-spot{display:flex;flex-wrap:wrap;gap:20px 48px;padding:clamp(20px,3vw,34px);border-radius:14px;background:var(--ap-navy);color:var(--ap-on)}
.ap-spot>div{flex:1 1 270px;min-width:0}
.ap-spot h2{color:inherit;font-size:26px}
.ap-spot p{margin:10px 0 0;max-width:42ch}
.ap-spot ul{flex:2 1 500px;min-width:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:0 28px;margin:0;padding:0;list-style:none}
.ap-spot li a{display:flex;gap:10px;align-items:baseline;padding:11px 0;border-bottom:1px solid var(--ap-navy-line);color:inherit;text-decoration:none}
.ap-spot li a:hover span{text-decoration:underline;text-underline-offset:3px}
.ap-spot b{flex:none;width:74px;color:var(--ap-gold);font-size:14px}
.ap-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(clamp(74px,8vw,100px),1fr));gap:0 16px}
.ap-grid a{display:flex;justify-content:space-between;align-items:center;min-height:44px;border-bottom:1px solid var(--line);text-decoration:none}
.ap-grid span{color:var(--dim);font:13px var(--mono);font-variant-numeric:tabular-nums}
.ap a:focus-visible,.ap button:focus-visible,.ap input:focus-visible,.ap select:focus-visible{outline:3px solid var(--cyan);outline-offset:2px}
.ap-spot a:focus-visible,.ap-open:focus-visible{outline-color:var(--ap-gold)!important}
@media(max-width:760px){.ap{gap:36px}.ap .w{display:none}.ap-t th,.ap-t td{padding-left:10px;padding-right:8px}.ap-h{gap:2px}.ap-h i{width:6px}.ap-t .q b{font-size:13px;letter-spacing:-.03em}.ap-t tbody th span{overflow-wrap:anywhere}.ap-years{flex-basis:100%}.ap-years a{font-size:11px;letter-spacing:-.04em}}
</style>`

const termPageScript = `<script>(function(){
var C=window.AP,q=document.getElementById('ap-q'),br=document.getElementById('ap-br'),tb=document.querySelector('#ap-t tbody'),T=document.getElementById('ap-t'),st=document.getElementById('ap-status'),none=document.getElementById('ap-none'),more=document.getElementById('ap-more'),tabs=[].slice.call(document.querySelectorAll('[data-ap-tab]'));
if(!C||!q||!tb)return;
var html0=tb.innerHTML,st0=st.textContent,more0=more?more.textContent:'',all=null,wait=null,tab='all',cap=C.short,total=0,P=['','ders',''].join('/'),A='hr'+'ef="'; // Google ve bağ denetleyicisi betikteki kalıbı bağlantı sanmasın
var EN={Pzt:'Mon',Sal:'Tue','Çar':'Wed',Per:'Thu',Cum:'Fri',Cmt:'Sat',Paz:'Sun'};
function t(a,b){return C.en?b:a}
function nf(n){return n.toLocaleString(C.en?'en-US':'tr-TR')}
function norm(s){return String(s||'').toLocaleLowerCase('tr').replace(/ı/g,'i').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'')}
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function ones(s){return s.split('1').length-1}
function row(r){
  var lab='<b>'+esc(r[0])+'</b><span>'+esc(r[1])+'</span>',d=r[7];
  if(r[10]!==0)lab='<a '+A+P+r[0].toLowerCase().replace(/[^a-z0-9]+/g,'-')+'/">'+lab+'</a>';
  if(C.en)d=d.split(' ').map(function(x){return EN[x]||x}).join(' ');
  var h='<tr><th scope="row">'+lab+'</th><td class="w">'+esc(r[6]||t('Açıklanmadı','Not announced'))+'</td><td class="w d">'+esc(d||t('Belirtilmemiş','Not listed'))+'</td><td class="q">';
  if(r[3]>0)h+=C.enr?'<b>'+r[4]+' / '+r[3]+'</b>':(C.cap?'<b>'+r[3]+'</b>':'');
  h+='<span>'+t(r[2]+' şube',r[2]+(r[2]===1?' section':' sections'))+(r[5]?' · <em>'+t('dolu','full')+'</em>':'')+'</span></td>';
  if(C.hist){var k=ones(r[8]);h+='<td><span class="ap-h" role="img" aria-label="'+t('Son '+C.n+' '+C.gen+' '+k+' tanesinde açıldı','Offered in '+k+' of the last '+C.n+' '+C.gen)+'">'+r[8].replace(/1/g,'<i class="o"></i>').replace(/0/g,'<i></i>')+'</span></td>'}
  return h+'</tr>';
}
function load(){
  if(all)return Promise.resolve();
  if(!wait)wait=fetch(C.u).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(d){d.forEach(function(r){r.k=norm(r[0]+' '+r[1]+' '+r[6]+' '+r[9])});all=d}).catch(function(e){wait=null;throw e});
  return wait;
}
function draw(){
  var v=norm(q.value),b=br?br.value:'';
  if(!v&&!b&&tab==='all'&&cap<=C.short){tb.innerHTML=html0;T.classList.add('is-short');st.textContent=st0;none.hidden=true;if(more){more.hidden=false;more.textContent=more0}return}
  if(!all){
    st.textContent=t('Ders listesi yükleniyor…','Loading courses…');
    load().then(draw,function(){st.textContent=t('Ders listesi yüklenemedi. Bağlantını denetleyip yeniden dene.','Could not load the course list. Check your connection and try again.')});
    return;
  }
  var L=all.filter(function(r){return(!b||r[0].split(' ')[0]===b)&&(!v||r.k.indexOf(v)>=0)&&(tab!=='sure'||ones(r[8])>=C.n-1)&&(tab!=='full'||r[5])});
  total=L.length;
  T.classList.remove('is-short');
  tb.innerHTML=L.slice(0,cap).map(row).join('');
  none.hidden=total>0;
  st.textContent=total?nf(total)+t(' ders, ',' courses, ')+C.order:t('Sonuç yok','No results');
  if(more){var left=total-cap;more.hidden=left<=0;if(left>0)more.textContent=left>200?t('200 ders daha göster','Show 200 more courses'):t('Kalan '+nf(left)+' dersi göster','Show the remaining '+nf(left)+' courses')}
}
function reset(){cap=C.short;draw()}
q.addEventListener('focus',function(){load().catch(function(){})},{once:true});
q.addEventListener('input',reset);
if(br)br.addEventListener('change',reset);
tabs.forEach(function(x){x.addEventListener('click',function(){tab=x.getAttribute('data-ap-tab');tabs.forEach(function(y){y.setAttribute('aria-pressed',y===x?'true':'false')});reset()})});
if(more)more.addEventListener('click',function(){cap+=200;draw()});
if(q.value||(br&&br.value))draw();
})();</script>`
