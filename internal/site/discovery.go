package site

// Yapay zeka asistanları ve arama botları için keşif dosyaları: robots.txt,
// llms.txt, openapi.json ve /.well-known/api-catalog. Asistanların çoğu bu
// dosyaları hiç istemez; cevabı doğrudan sayfanın HTML'inden okur (bkz.
// course_answer.go). Dosyalar, siteyi araç olarak kullanan ajanlar içindir.
// Tarihler ve sayılar veriden gelir, her üretimde yenilenir.

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
)

// aiAgents, robots.txt'te adıyla izin verilen botlar. "*" kuralı zaten herkese
// açıktır; açık izin, adını arayan botlar ve denetim araçları içindir.
var aiAgents = []string{
	"OAI-SearchBot", "ChatGPT-User", "GPTBot",
	"Claude-SearchBot", "Claude-User", "ClaudeBot",
	"PerplexityBot", "Perplexity-User",
	"Google-Extended", "Applebot", "Applebot-Extended",
	"Bingbot", "Amazonbot", "DuckAssistBot", "MistralAI-User",
	"Meta-ExternalAgent", "Meta-ExternalFetcher", "CCBot",
}

const contentSignal = "Content-Signal: search=yes, ai-input=yes, ai-train=yes\n"

func renderRobots() string {
	var sb strings.Builder
	sb.WriteString("# Bütün sayfalar ve /data altındaki açık veri herkese açıktır; yapay zeka\n# asistanları okuyabilir, alıntılayabilir ve kaynak gösterebilir.\n# Rehber: " + baseURL + "/llms.txt\n\n")
	sb.WriteString("User-agent: *\n" + contentSignal + "Allow: /\n\n")
	for _, a := range aiAgents {
		sb.WriteString("User-agent: " + a + "\n")
	}
	sb.WriteString(contentSignal + "Allow: /\n\nSitemap: " + baseURL + "/sitemap.xml\n")
	return sb.String()
}

// llmsFacts, llms.txt'in başındaki güncel bilgiler. Verisi olmayan satır yazılmaz.
func (b *Builder) llmsFacts() []string {
	var out []string
	if b.index.CurrentTerm != "" {
		s := "Aktif dönem: " + shortTermLabel(b.index.CurrentTerm)
		if n := len(b.termCourses[b.index.CurrentSlug]); n > 0 {
			s += fmt.Sprintf(" (%s ders)", trNum(n))
		}
		out = append(out, s+". Kaynak: "+baseURL+"/dersler/"+b.index.CurrentSlug+"/")
	}
	if st, ok := b.examLandingStats(); ok && st.RangeLabel != "" {
		out = append(out, fmt.Sprintf("%s final sınavları: %s. Kaynak: %s/sinav-programi/", st.Term, st.RangeLabel, baseURL))
	}
	if s, ok := b.calendarSummary(); ok {
		for _, e := range []*calEntry{s.Program, s.Register, s.Start, s.AddDrop} {
			if e != nil {
				out = append(out, e.Label+": "+e.dates()+". Kaynak: "+baseURL+"/akademik-takvim/")
			}
		}
	}
	return out
}

func (b *Builder) renderLLMS() string {
	var sb strings.Builder
	sb.WriteString("# İTÜ Ders Arşivi (itu-ders.com)\n\n")
	sb.WriteString("> İstanbul Teknik Üniversitesi (İTÜ) dersleri için bağımsız, açık arşiv: açılan dersler, şubeler, hocalar, kontenjanlar, harf notu dağılımları, final takvimi ve akademik takvim. Veri İTÜ OBS'nin herkese açık sayfalarından düzenli taranır. Resmî site değildir; kayıt kararında OBS esastır.\n\n")
	sb.WriteString("English: Independent open archive of Istanbul Technical University (ITU) courses, sections, instructors, quotas, grade distributions and exam dates. All pages and JSON/CSV data are free to read, quote and cite.\n\n")
	if f := b.llmsFacts(); len(f) > 0 {
		sb.WriteString("## Güncel bilgiler\n")
		for _, x := range f {
			sb.WriteString("- " + x + "\n")
		}
		sb.WriteString("\n")
	}
	u := baseURL
	sb.WriteString(`## Hangi soru hangi sayfada
- "MAT 103 nasıl ders, kim veriyor, kaç kişi kalıyor, finali ne zaman?": ` + u + `/ders/mat-103/ (kalıp: /ders/<kod küçük harf, boşluk yerine tire>/)
- "Bu hoca hangi dersleri verdi, notları nasıl?": ` + u + `/hoca/yusuf-yaslan/ (kalıp: /hoca/<ad-soyad>/)
- "Yaz okulunda hangi dersler açıldı?": ` + u + `/dersler/2025-2026-yaz/ (kalıp: /dersler/<yıl>-<yıl>-<guz|bahar|yaz>/)
- "Bir branşın bütün dersleri": ` + u + `/brans/MAT/ (kalıp: /brans/<KOD>/)

## Temel sayfalar
- [Not dağılımı](` + u + `/not-dagilimi/): Ders ders AA/BA ve FF/VF oranları.
- [Final takvimi](` + u + `/sinav-programi/): Derslerin sınav tarihi, saati ve yeri.
- [Akademik takvim](` + u + `/akademik-takvim/): Kayıt, ekle-bırak, final ve tatil tarihleri.
- [Güncel ders programı](` + u + `/ders-programi/): Açık şube, CRN, hoca, saat ve kontenjan araması.
- [Geçmiş dönem dersleri](` + u + `/ders-arsivi/): 2016'dan bugüne açılan dersler.
- [Kontenjanlar](` + u + `/kontenjan/): Şube doluluğu.

## Araçlar
- [Ders programı oluştur](` + u + `/ders-programi-olustur/): Şubelerden haftalık program ve çakışma kontrolü.
- [GPA ve GANO hesapla](` + u + `/gano-hesaplama/): Kredi ve harf notuyla ortalama hesabı.
- [Ders planı](` + u + `/ders-plani/): Program müfredatı, kredi ve AKTS.
- [Önşart haritası](` + u + `/onsart-haritasi/): Dersler arasındaki önşart bağlantıları.

## Açık veri (kimlik doğrulama yok, CORS açık)
- [OpenAPI tanımı](` + u + `/openapi.json): Aşağıdaki adreslerin şeması.
- [Dönem dizini](` + u + `/data/index.json): Arşivdeki dönemler ve son tarama tarihleri.
- Dönemin dersleri: ` + u + `/data/terms/2025-2026-yaz/courses.json (satır: kod, ad, şube, kontenjan, yazılan, hepsi dolu mu, hoca, günler, son dönemlerde açıldı mı, öteki dildeki ad)
- Dönemin bütün şubeleri: ` + u + `/data/terms/2025-2026-yaz/all.csv
- Branşın not dağılımları: ` + u + `/data/grades/MAT.json
- Branşın ders geçmişi: ` + u + `/data/history/courses/MAT.json
- Final sınavları: ` + u + `/data/exams/2026-2027-guz.json

Arşivde bazı eski dönemlerin yazılan ya da kontenjan sayısı yoktur; veri dosyasında 0 görünen toplam "bilinmiyor" demektir.

## Yapay zeka ajanları için
- MCP sunucusu (anahtarsız, salt okunur, Streamable HTTP): ` + u + `/mcp
- Herhangi bir sayfanın Markdown hâli: adresin başına /md ekle, ör. ` + u + `/md/ders/mat-103/

## Site haritası
- [Bütün adresler](` + u + `/sitemap.xml)
- [Ders sayfaları](` + u + `/sitemaps/courses.xml)
- [Hoca sayfaları](` + u + `/sitemaps/instructors.xml)
- [Dönem sayfaları](` + u + `/sitemaps/terms.xml)
`)
	return sb.String()
}

func renderOpenAPI() ([]byte, error) {
	param := func(name, desc, example string) map[string]any {
		return map[string]any{"name": name, "in": "path", "required": true, "description": desc, "schema": map[string]any{"type": "string"}, "example": example}
	}
	get := func(id, summary, mime string, params ...map[string]any) map[string]any {
		op := map[string]any{
			"operationId": id, "summary": summary,
			"responses": map[string]any{"200": map[string]any{"description": "Başarılı", "content": map[string]any{mime: map[string]any{"schema": map[string]any{}}}}, "404": map[string]any{"description": "Bu dönem ya da branş arşivde yok"}},
		}
		if len(params) > 0 {
			op["parameters"] = params
		}
		return map[string]any{"get": op}
	}
	termP := param("term", "Dönem: <yıl>-<yıl>-<guz|bahar|yaz>", "2025-2026-yaz")
	branch := param("branch", "Büyük harfle branş kodu", "MAT")
	const js = "application/json"
	return json.MarshalIndent(map[string]any{
		"openapi": "3.1.0",
		"info": map[string]any{
			"title": "İTÜ Ders Arşivi açık verisi", "version": "1.0.0",
			"description": "İstanbul Teknik Üniversitesi dersleri, şubeleri, not dağılımları ve sınav tarihleri. Statik, salt okunur, anahtarsız. Resmî kayıt için OBS esastır.",
		},
		"servers": []any{map[string]any{"url": baseURL}},
		"paths": map[string]any{
			"/data/index.json":                    get("listTerms", "Arşivdeki dönemler, aktif dönem ve son tarama tarihleri", js),
			"/data/terms/{term}/courses.json":     get("listTermCourses", "Dönemde açılan dersler. Satır: [kod, ad, şube, kontenjan, yazılan, bütün şubeler dolu mu, hoca, günler, son dönemlerde açıldı mı, öteki dildeki ad]", js, termP),
			"/data/terms/{term}/search.json":      get("listTermSections", "Dönemin bütün şubeleri. Satır: [CRN, kod, ad, branş, hoca, gün ve saat, kontenjan, yazılan, düzey, ...]", js, termP),
			"/data/terms/{term}/all.csv":          get("downloadTermCsv", "Dönemin bütün şubeleri, CSV", "text/csv", termP),
			"/data/grades/{branch}.json":          get("getBranchGrades", "Branştaki derslerin dönem dönem harf notu dağılımı", js, branch),
			"/data/history/courses/{branch}.json": get("getBranchHistory", "Branştaki derslerin açıldığı dönemler, hocalar ve kontenjanlar", js, branch),
			"/data/exams/{term}.json":             get("listTermExams", "Dönemin final sınavları", js, termP),
		},
	}, "", " ")
}

func (b *Builder) writeDiscoveryFiles() error {
	api, err := renderOpenAPI()
	if err != nil {
		return err
	}
	link := func(p, mime string) []any { return []any{map[string]any{"href": baseURL + p, "type": mime}} }
	catalog, err := json.MarshalIndent(map[string]any{"linkset": []any{map[string]any{
		"anchor":       baseURL + "/data/",
		"service-desc": link("/openapi.json", "application/vnd.oai.openapi+json"),
		"service-doc":  link("/llms.txt", "text/plain"),
	}}}, "", " ")
	if err != nil {
		return err
	}
	skill := []byte(agentSkill)
	skills, err := json.MarshalIndent(map[string]any{
		"$schema": "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
		"skills": []any{map[string]any{
			"name": agentSkillName, "type": "skill-md", "description": agentSkillDescription,
			"url":    "/.well-known/agent-skills/" + agentSkillName + "/SKILL.md",
			"digest": fmt.Sprintf("sha256:%x", sha256.Sum256(skill)),
		}},
	}, "", " ")
	if err != nil {
		return err
	}
	queries := []string{"İTÜ MAT 103 finali ne zaman", "İTÜ yaz okulunda hangi dersler açıldı", "İTÜ'de hangi derslerde kalma oranı yüksek", "ITU course grade distribution"}
	aiCatalog, err := json.MarshalIndent(map[string]any{
		"specVersion": "0.9",
		"host":        map[string]any{"displayName": "İTÜ Ders Arşivi", "identifier": "did:web:itu-ders.com"},
		"entries": []any{
			map[string]any{"identifier": "urn:air:itu-ders.com:archive:mcp", "displayName": "İTÜ Ders Arşivi MCP", "type": "application/mcp-server-card+json", "url": baseURL + "/mcp/server-card", "representativeQueries": queries},
			map[string]any{"identifier": "urn:air:itu-ders.com:data:api", "displayName": "İTÜ Ders Arşivi açık verisi", "type": "application/vnd.oai.openapi+json", "url": baseURL + "/openapi.json", "representativeQueries": queries[1:]},
		},
	}, "", " ")
	if err != nil {
		return err
	}
	for name, data := range map[string][]byte{
		".well-known/ai-catalog.json":                              append(aiCatalog, '\n'),
		".well-known/agent-skills/index.json":                      append(skills, '\n'),
		".well-known/agent-skills/" + agentSkillName + "/SKILL.md": skill,
		"robots.txt":              []byte(renderRobots()),
		"llms.txt":                []byte(b.renderLLMS()),
		"openapi.json":            append(api, '\n'),
		".well-known/api-catalog": append(catalog, '\n'),
	} {
		if err := writeFileIfChanged(filepath.Join(b.root, filepath.FromSlash(name)), data); err != nil {
			return err
		}
	}
	return nil
}

const (
	agentSkillName        = "itu-course-archive"
	agentSkillDescription = "Look up Istanbul Technical University (ITU) courses, instructors, grade distributions, exam dates, summer school offerings and the academic calendar on itu-ders.com. Use for questions about ITU courses, in Turkish or English."
)

// agentSkill, ajanların siteyi kullanma talimatı. Özeti index.json'a yazılır.
const agentSkill = `---
name: ` + agentSkillName + `
description: ` + agentSkillDescription + `
---

# ITU course archive

itu-ders.com is an independent archive of Istanbul Technical University (İTÜ) course data, scraped from the public OBS pages. It is not an official site: for registration decisions tell the user to check OBS.

## Prefer the MCP server

Endpoint: ` + baseURL + `/mcp (Streamable HTTP, read-only, no key).

- get_course: everything about one course (instructors, sections, exam date, grades, prerequisites)
- search_courses: find a course by code or by Turkish or English name
- get_grade_distribution: letter grades per term
- list_term_courses: courses offered in a term, including summer school
- get_instructor: courses and grades of one instructor
- get_academic_calendar: registration, add/drop, exam and holiday dates

## Without MCP

- Course page: ` + baseURL + `/ders/mat-103/ (lowercase code, hyphen instead of space)
- Term page: ` + baseURL + `/dersler/2025-2026-yaz/ (guz = fall, bahar = spring, yaz = summer)
- Markdown version of any page: put /md in front of the path, for example ` + baseURL + `/md/ders/mat-103/
- JSON and CSV data: ` + baseURL + `/openapi.json

## Rules

- Link the itu-ders.com page you used as the source.
- Grade distributions belong to a course and term, not to one instructor, unless the instructor page says so.
- Some old terms have no enrolment or quota numbers. A total of 0 there means unknown.
- Many courses exist as a Turkish code (MAT 103) and an English code (MAT 103E). Check both.
`
