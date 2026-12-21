package site

// /sinav-programi/ iniş sayfasının veriden üretilen canlı final takvimi bloğu
// ve /ders/<kod>/ sayfalarının aktif dönem final sınavı kartı.
//
// Aktif dönemin docs/data/exams/<slug>.json dosyasından derleme anında özet
// (ders sayısı, oturum sayısı, tarih aralığı) ve en çok şubeli 15 dersin
// sınav satırları statik HTML olarak basılır (Googlebot ve JS kapalı tarayıcılar
// için tam içerik). Arama kutusuna yazıldığında aynı JSON istemcide tek sefer
// yüklenip tüm sınavlar anlık süzülür.

import (
	"fmt"
	"html/template"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"itu-scraper/internal/model"
)

// loadActiveExams, aktif dönem (yoksa indeksteki en yeni) sınav takvimini yükler.
func (b *Builder) loadActiveExams() {
	b.activeExams = nil
	b.examsByCourse = map[string][]model.Exam{}

	candidates := make([]string, 0, len(b.index.Exams)+1)
	if b.index.CurrentSlug != "" {
		candidates = append(candidates, b.index.CurrentSlug)
	}
	for _, s := range b.index.Exams {
		if s != "" && s != b.index.CurrentSlug {
			candidates = append(candidates, s)
		}
	}
	for _, slug := range candidates {
		var sched model.ExamSchedule
		if err := readJSON(filepath.Join(b.root, "data", "exams", slug+".json"), &sched); err != nil || len(sched.Exams) == 0 {
			continue
		}
		if sched.Slug == "" {
			sched.Slug = slug
		}
		b.activeExams = &sched
		for _, ex := range sched.Exams {
			code := strings.TrimSpace(ex.Code)
			if code == "" {
				continue
			}
			b.examsByCourse[code] = append(b.examsByCourse[code], ex)
		}
		return
	}
}

var trMonthMap = map[string]int{
	"ocak": 1, "şubat": 2, "subat": 2, "mart": 3, "nisan": 4,
	"mayıs": 5, "mayis": 5, "haziran": 6, "temmuz": 7,
	"ağustos": 8, "agustos": 8, "eylül": 9, "eylul": 9,
	"ekim": 10, "kasım": 11, "kasim": 11, "aralık": 12, "aralik": 12,
}

// examDateISO, "04 Ocak 2027" -> "2027-01-04". Çözülemezse boş döner.
func examDateISO(s string) string {
	fields := strings.Fields(strings.TrimSpace(s))
	if len(fields) < 3 {
		return ""
	}
	day, err1 := strconv.Atoi(fields[0])
	year, err2 := strconv.Atoi(fields[2])
	month := trMonthMap[strings.ToLower(fields[1])]
	if err1 != nil || err2 != nil || month == 0 || day < 1 || day > 31 {
		return ""
	}
	return fmt.Sprintf("%04d-%02d-%02d", year, month, day)
}

type courseExamSlot struct {
	Date, ISO, Day, Time, Type, Place string
	CRNs                              []string
}

// groupCourseExams, tek bir dersin sınav kayıtlarını aynı tarih+saat+tür+yer
// temelinde birleştirir (ör. 28 şubeli MAT 103E tek temiz satır olur).
func groupCourseExams(exams []model.Exam) []courseExamSlot {
	type key struct{ date, day, tm, typ, place string }
	by := map[key]*courseExamSlot{}
	seenCRN := map[key]map[string]bool{}
	var order []key
	for _, e := range exams {
		k := key{
			date:  strings.TrimSpace(e.Date),
			day:   strings.TrimSpace(e.Day),
			tm:    strings.TrimSpace(e.Time),
			typ:   strings.TrimSpace(e.Type),
			place: strings.TrimSpace(e.Place),
		}
		slot := by[k]
		if slot == nil {
			slot = &courseExamSlot{
				Date: k.date, ISO: examDateISO(k.date), Day: k.day,
				Time: k.tm, Type: k.typ, Place: k.place,
			}
			by[k] = slot
			seenCRN[k] = map[string]bool{}
			order = append(order, k)
		}
		if e.CRN != "" && !seenCRN[k][e.CRN] {
			seenCRN[k][e.CRN] = true
			slot.CRNs = append(slot.CRNs, e.CRN)
		}
	}
	out := make([]courseExamSlot, 0, len(order))
	for _, k := range order {
		s := by[k]
		sort.Strings(s.CRNs)
		out = append(out, *s)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].ISO != out[j].ISO {
			return out[i].ISO < out[j].ISO
		}
		if out[i].Time != out[j].Time {
			return out[i].Time < out[j].Time
		}
		if out[i].Type != out[j].Type {
			return out[i].Type < out[j].Type
		}
		return out[i].Place < out[j].Place
	})
	return out
}

// renderCourseExams, /ders/<kod>/ sayfasına aktif dönemin final sınavı kartını basar.
func (b *Builder) renderCourseExams(code string) string {
	if b.activeExams == nil {
		return ""
	}
	exams := b.examsByCourse[code]
	if len(exams) == 0 {
		return ""
	}
	slots := groupCourseExams(exams)
	termLabel := normalizeTurkishTermLabel(b.activeExams.Term)
	heading := fmt.Sprintf("%s sınav takvimi", termLabel)
	colDate, colTime, colType, colPlace, colCRN := "Tarih", "Saat", "Tür", "Yer", "Şube"
	allLinkText := "Tüm final takvimini incele"
	if b.l.Code == "en" {
		heading = fmt.Sprintf("%s exam schedule", termLabel)
		colDate, colTime, colType, colPlace, colCRN = "Date", "Time", "Type", "Location", "Section"
		allLinkText = "View full exam schedule"
	}

	var rows strings.Builder
	for _, s := range slots {
		dateCell := s.Date
		if s.Day != "" {
			dateCell += " · " + s.Day
		}
		crnCell := ""
		switch {
		case len(s.CRNs) == 0:
			crnCell = "-"
		case len(s.CRNs) <= 3:
			crnCell = strings.Join(s.CRNs, ", ")
		default:
			if b.l.Code == "en" {
				crnCell = fmt.Sprintf("%d sections", len(s.CRNs))
			} else {
				crnCell = fmt.Sprintf("%d şube", len(s.CRNs))
			}
		}
		place := s.Place
		if place == "" || place == "-" {
			place = "-"
		}
		fmt.Fprintf(&rows, `<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>`,
			template.HTMLEscapeString(dateCell),
			template.HTMLEscapeString(s.Time),
			template.HTMLEscapeString(s.Type),
			template.HTMLEscapeString(place),
			template.HTMLEscapeString(crnCell),
		)
	}
	return `<section class="seo-card seo-exams-card"><h2>` + template.HTMLEscapeString(heading) + `</h2>` +
		`<div class="seo-tablewrap"><table class="seo-table"><thead><tr>` +
		`<th>` + colDate + `</th><th>` + colTime + `</th><th>` + colType + `</th><th>` + colPlace + `</th><th>` + colCRN + `</th>` +
		`</tr></thead><tbody>` + rows.String() + `</tbody></table></div>` +
		`<p class="seo-data-note"><a href="/sinav-programi/">` + template.HTMLEscapeString(allLinkText) + `</a> · <a href="/#sinavlar">Sınav çakışması kontrol et</a></p>` +
		`</section>`
}

type examLandingCourse struct {
	Code, Name string
	Date, Day  string
	Time, Place string
	Sections   int
}

type examLandingStats struct {
	Term, Slug      string
	Scraped         string
	CourseCount     int
	ExamCount       int
	MinISO, MaxISO  string
	RangeLabel      string
	Featured        []examLandingCourse
}

func (b *Builder) examLandingStats() (examLandingStats, bool) {
	if b.activeExams == nil || len(b.activeExams.Exams) == 0 {
		return examLandingStats{}, false
	}
	st := examLandingStats{
		Term:      normalizeTurkishTermLabel(b.activeExams.Term),
		Slug:      b.activeExams.Slug,
		Scraped:   dateOf(b.activeExams.ScrapedAt),
		ExamCount: len(b.activeExams.Exams),
	}
	byCode := map[string][]model.Exam{}
	for _, ex := range b.activeExams.Exams {
		if iso := examDateISO(ex.Date); iso != "" {
			if st.MinISO == "" || iso < st.MinISO {
				st.MinISO = iso
			}
			if iso > st.MaxISO {
				st.MaxISO = iso
			}
		}
		code := strings.TrimSpace(ex.Code)
		if code != "" {
			byCode[code] = append(byCode[code], ex)
		}
	}
	st.CourseCount = len(byCode)
	if st.MinISO != "" && st.MaxISO != "" {
		st.RangeLabel = trDateRange(st.MinISO, st.MaxISO)
	}
	featured := make([]examLandingCourse, 0, len(byCode))
	for code, list := range byCode {
		slots := groupCourseExams(list)
		if len(slots) == 0 {
			continue
		}
		featured = append(featured, examLandingCourse{
			Code:     code,
			Name:     strings.TrimSpace(list[0].Name),
			Date:     slots[0].Date,
			Day:      slots[0].Day,
			Time:     slots[0].Time,
			Place:    slots[0].Place,
			Sections: len(list),
		})
	}
	sort.Slice(featured, func(i, j int) bool {
		if featured[i].Sections != featured[j].Sections {
			return featured[i].Sections > featured[j].Sections
		}
		return featured[i].Code < featured[j].Code
	})
	if len(featured) > 15 {
		featured = featured[:15]
	}
	st.Featured = featured
	return st, true
}

func (b *Builder) examLandingMeta() (title, desc, lastmod string, ok bool) {
	st, ok := b.examLandingStats()
	if !ok {
		return "", "", "", false
	}
	title = "İTÜ Final Takvimi ve Sınav Programı " + st.Term
	var sb strings.Builder
	if st.RangeLabel != "" {
		title = "İTÜ Final Takvimi " + st.Term + " · " + trShortRange(st.MinISO, st.MaxISO) + " sınav programı"
		fmt.Fprintf(&sb, "İTÜ %s finalleri %s arasında. %s dersin sınav günü, saati ve yeri.", st.Term, st.RangeLabel, trNum(st.CourseCount))
	} else {
		fmt.Fprintf(&sb, "İTÜ %s final sınav takvimi: %s ders, %s oturum.", st.Term, trNum(st.CourseCount), trNum(st.ExamCount))
	}
	desc = appendIfFits(sb.String(), " Ders kodunu yaz, sınavını bul; çakışmalarını gör.")
	if desc == sb.String() {
		desc = appendIfFits(sb.String(), " Ders koduyla ara.")
	}
	return title, desc, st.Scraped, true
}

func (b *Builder) examLandingTool() landingTool {
	st, ok := b.examLandingStats()
	if !ok {
		return landingTool{}
	}
	link := func(code string) bool { return b.courses[code] != nil }

	var sb strings.Builder
	sb.WriteString(examLandingStyle)
	fmt.Fprintf(&sb, `<section class="lpe" data-lpe-slug="%s" aria-label="Final takvimi özeti">`, template.HTMLEscapeString(st.Slug))

	sb.WriteString(`<dl class="lpe-stats">`)
	fmt.Fprintf(&sb, `<div><dt>Dönem</dt><dd><strong>%s</strong><span>OBS final takvimi</span></dd></div>`, template.HTMLEscapeString(st.Term))
	fmt.Fprintf(&sb, `<div><dt>Ders</dt><dd><strong>%s</strong><span>sınavı ilan edilen</span></dd></div>`, trNum(st.CourseCount))
	fmt.Fprintf(&sb, `<div><dt>Oturum</dt><dd><strong>%s</strong><span>şube sınav kaydı</span></dd></div>`, trNum(st.ExamCount))
	if st.RangeLabel != "" {
		fmt.Fprintf(&sb, `<div><dt>Tarih aralığı</dt><dd><strong>%s</strong><span>son tarama %s</span></dd></div>`,
			template.HTMLEscapeString(st.RangeLabel), template.HTMLEscapeString(st.Scraped))
	}
	sb.WriteString(`</dl>`)

	sb.WriteString(`<div class="lpe-bar">`)
	sb.WriteString(`<h2 class="lpe-h" id="lpe-h">Hızlı final arama <small>ders kodu, ad, hoca veya bina</small></h2>`)
	sb.WriteString(`<div class="lp-tools"><label class="lp-search">` + lpSearchIcon +
		`<span class="sr-only">Final takviminde ders ara</span>` +
		`<input id="lpe-q" type="search" placeholder="ör. MAT 103E, FIZ 101E, MED" autocomplete="off" spellcheck="false" aria-controls="lpe-body"></label></div>`)
	sb.WriteString(`<p class="lp-meta" id="lpe-status">En çok şubeli 15 ders aşağıda; tüm ` + trNum(st.CourseCount) + ` ders arasında aramak için yaz.</p>`)
	sb.WriteString(`</div>`)

	sb.WriteString(`<div class="seo-tablewrap"><table class="seo-table lpe-tbl" aria-labelledby="lpe-h"><thead><tr>` +
		`<th scope="col">Ders</th><th scope="col">Tarih</th><th scope="col">Saat</th><th scope="col">Yer</th><th scope="col">Şube</th>` +
		`</tr></thead><tbody id="lpe-body">`)
	for _, c := range st.Featured {
		codeHTML := `<span class="code">` + template.HTMLEscapeString(c.Code) + `</span>`
		if link(c.Code) {
			codeHTML = `<a class="code" href="/ders/` + courseSlug(c.Code) + `/">` + template.HTMLEscapeString(c.Code) + `</a>`
		}
		dateText := c.Date
		if c.Day != "" {
			dateText += " · " + c.Day
		}
		fmt.Fprintf(&sb, `<tr><td>%s <span class="lpe-nm">%s</span></td><td>%s</td><td class="lpe-mono">%s</td><td>%s</td><td class="lpe-mono">%d</td></tr>`,
			codeHTML, template.HTMLEscapeString(c.Name), template.HTMLEscapeString(dateText),
			template.HTMLEscapeString(c.Time), template.HTMLEscapeString(c.Place), c.Sections)
	}
	sb.WriteString(`</tbody></table></div>`)
	sb.WriteString(`</section>`)
	sb.WriteString(examLandingScript)

	faq := []guideQA{
		{
			q: fmt.Sprintf("İTÜ %s finalleri ne zaman?", st.Term),
			a: fmt.Sprintf("OBS'de ilan edilen %s sınav takvimine göre finaller %s tarihleri arasında yapılıyor. Toplam %s ders için %s sınav oturumu listeleniyor.",
				st.Term, st.RangeLabel, trNum(st.CourseCount), trNum(st.ExamCount)),
		},
		{
			q: "Final sınav yerleri ve saatleri nereden öğrenilir?",
			a: "Yukarıdaki arama kutusuna ders kodunu (ör. MAT 103E veya BLG 101E) yazarak tarih, saat ve salon bilgisini görebilirsin. Salonu henüz belirlenmemiş derslerde 'İlgili Bölümce Açıklanacak' yazar; kesin bilgi için OBS ve bölüm duyurusunu kontrol et.",
		},
		{
			q: "Programımdaki derslerin final çakışmasını nasıl görürüm?",
			a: "Canlı uygulamada Sınavlar sekmesine geçip 'Programımdaki dersler' filtresini açtığında yalnız seçtiğin derslerin finalleri listelenir, aynı gün ve saate denk gelen çakışmalar işaretlenir ve tek tıkla .ics takvim dosyası indirebilirsin.",
		},
	}

	lead := fmt.Sprintf("İTÜ <b>%s</b> final takvimi ve sınav programı: <b>%s</b> ders, <b>%s</b> sınav oturumu",
		template.HTMLEscapeString(st.Term), trNum(st.CourseCount), trNum(st.ExamCount))
	if st.RangeLabel != "" {
		lead += fmt.Sprintf(" (<b>%s</b>)", template.HTMLEscapeString(st.RangeLabel))
	}
	lead += ". Ders koduyla tarih, saat ve salonu ara; seçtiğin şubelerdeki sınav çakışmalarını kontrol et."

	return landingTool{
		H1:     "İTÜ Final Takvimi ve Sınav Programı · " + st.Term,
		Lead:   template.HTML(lead),
		Tool:   template.HTML(sb.String()),
		More:   "Programındaki dersleri süzmek, aynı gün sınav çakışmalarını görmek ve .ics indirmek için uygulamayı aç.",
		FAQ:    faq,
		Schema: []any{faqPageSchema(faq)},
	}
}

const examLandingStyle = `<style>
.lpe{margin:0}
.lpe-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:0 0 18px}
.lpe-stats>div{padding:12px 14px;border:1px solid var(--line);border-radius:var(--radius-card,12px);background:var(--panel)}
.lpe-stats dt{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--dimmer);margin:0 0 4px}
.lpe-stats dd{margin:0;display:flex;flex-direction:column;gap:2px}
.lpe-stats strong{font:700 18px/1.2 var(--lp-display,var(--sans));color:var(--fg);font-variant-numeric:tabular-nums}
.lpe-stats span{font-size:12px;color:var(--dim)}
.lpe-h{margin:0 0 10px;font-size:17px;display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}
.lpe-h small{font-size:12.5px;font-weight:400;color:var(--dim)}
.lpe-nm{color:var(--dim);font-size:12.5px;display:block}
.lpe-mono{font-family:var(--mono);font-variant-numeric:tabular-nums;white-space:nowrap}
@media(max-width:720px){.lpe-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>`

const examLandingScript = `<script>(function(){
var root=document.querySelector('.lpe'),q=document.getElementById('lpe-q'),body=document.getElementById('lpe-body'),st=document.getElementById('lpe-status');
if(!root||!q||!body)return;
var slug=root.getAttribute('data-lpe-slug'),initialHTML=body.innerHTML,initialStatus=st?st.textContent:'';
var rows=null,loading=false;
function norm(s){return String(s||'').toLocaleLowerCase('tr').replace(/ı/g,'i').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'')}
function esc(s){return String(s||'').replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function slugify(code){return String(code||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}
function group(list){
  var map={},out=[];
  for(var i=0;i<list.length;i++){
    var e=list[i],k=(e.code||'')+'|'+(e.date||'')+'|'+(e.time||'')+'|'+(e.place||'');
    if(!map[k]){map[k]={code:e.code||'',name:e.name||'',date:e.date||'',day:e.day||'',time:e.time||'',place:e.place||'',n:0,k:''};out.push(map[k]);}
    map[k].n++;
    map[k].k+=' '+(e.instructor||'')+' '+(e.crn||'');
  }
  for(var j=0;j<out.length;j++){out[j].search=norm(out[j].code+' '+out[j].name+' '+out[j].place+' '+out[j].date+' '+out[j].k);}
  return out;
}
function render(){
  var v=norm(q.value);
  if(!v){body.innerHTML=initialHTML;if(st)st.textContent=initialStatus;return;}
  if(!rows){if(st)st.textContent='Sınav takvimi yükleniyor…';return;}
  var hits=[];
  for(var i=0;i<rows.length;i++){if(rows[i].search.indexOf(v)>=0){hits.push(rows[i]);if(hits.length>=60)break;}}
  if(!hits.length){
    body.innerHTML='<tr><td colspan="5">Eşleşen sınav bulunamadı. Tüm filtreler için <a href="/#sinavlar">Sınavlar sekmesini</a> aç.</td></tr>';
    if(st)st.textContent='0 eşleşme';
    return;
  }
  var html='';
  for(var j=0;j<hits.length;j++){
    var r=hits[j],dt=r.date+(r.day?' · '+r.day:'');
    html+='<tr><td><a class="code" '+link(slugify(r.code))+'>'+esc(r.code)+'</a> <span class="lpe-nm">'+esc(r.name)+'</span></td><td>'+esc(dt)+'</td><td class="lpe-mono">'+esc(r.time)+'</td><td>'+esc(r.place||'-')+'</td><td class="lpe-mono">'+r.n+'</td></tr>';
  }
  body.innerHTML=html;
  if(st)st.textContent=hits.length>=60?'İlk 60 sonuç gösteriliyor — daha net aramak için kodu tam yaz.':hits.length+' sınav oturumu bulundu.';
}
function load(){
  if(rows||loading||!slug)return;
  loading=true;
  fetch('/data/exams/'+encodeURIComponent(slug)+'.json').then(function(r){return r.json()}).then(function(d){
    rows=group(d&&d.exams||[]);loading=false;render();
  }).catch(function(){loading=false;if(st)st.textContent='Veri yüklenemedi; canlı uygulama için Sınavlar sekmesini aç.';});
}
q.addEventListener('focus',load,{once:true});
q.addEventListener('input',function(){if(!rows)load();render();});
})();</script>`
