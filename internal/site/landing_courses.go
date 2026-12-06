package site

// /ders-programi/ iniş sayfasının veriden üretilen canlı ders programı özeti:
// aktif dönem istatistikleri (açılan ders, şube, branş), anlık arama kutusu
// (ilk yazışta aktif dönemin search.json dosyasını yükler), en çok şubeli 15
// ders tablosu ve en yoğun 36 branş bağlantısı.

import (
	"encoding/json"
	"fmt"
	"html/template"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"itu-scraper/internal/model"
)

type courseLandingRow struct {
	Code, Name string
	Sections   int
	Cap, Enr   int
}

func (b *Builder) coursesLandingTool() landingTool {
	slug := b.index.CurrentSlug
	if slug == "" || b.index.CurrentTerm == "" {
		return landingTool{}
	}
	var m model.TermMeta
	if err := readJSON(filepath.Join(b.root, "data", "terms", slug, "meta.json"), &m); err != nil || m.Sections == 0 {
		return landingTool{}
	}
	var rawRows [][]json.RawMessage
	if err := readJSON(filepath.Join(b.root, "data", "terms", slug, "search.json"), &rawRows); err != nil || len(rawRows) == 0 {
		return landingTool{}
	}

	byCode := map[string]*courseLandingRow{}
	for _, r := range rawRows {
		if len(r) < 8 {
			continue
		}
		var code, name string
		var capN, enrN int
		_ = json.Unmarshal(r[1], &code)
		_ = json.Unmarshal(r[2], &name)
		_ = json.Unmarshal(r[6], &capN)
		_ = json.Unmarshal(r[7], &enrN)
		code = strings.TrimSpace(code)
		if code == "" {
			continue
		}
		row := byCode[code]
		if row == nil {
			row = &courseLandingRow{Code: code, Name: strings.TrimSpace(name)}
			byCode[code] = row
		}
		row.Sections++
		if capN > 0 {
			row.Cap += capN
			row.Enr += enrN
		}
	}

	topCourses := make([]courseLandingRow, 0, len(byCode))
	for _, c := range byCode {
		topCourses = append(topCourses, *c)
	}
	sort.Slice(topCourses, func(i, j int) bool {
		if topCourses[i].Sections != topCourses[j].Sections {
			return topCourses[i].Sections > topCourses[j].Sections
		}
		if topCourses[i].Cap != topCourses[j].Cap {
			return topCourses[i].Cap > topCourses[j].Cap
		}
		return topCourses[i].Code < topCourses[j].Code
	})
	if len(topCourses) > 15 {
		topCourses = topCourses[:15]
	}

	branches := slices.Clone(m.Branches)
	sort.Slice(branches, func(i, j int) bool {
		if branches[i].Sections != branches[j].Sections {
			return branches[i].Sections > branches[j].Sections
		}
		return branches[i].Code < branches[j].Code
	})
	topBranches := branches
	if len(topBranches) > 36 {
		topBranches = topBranches[:36]
	}

	label := shortTermLabel(b.index.CurrentTerm)
	scraped := dateOf(m.ScrapedAt)
	link := func(code string) bool { return b.courses[code] != nil }

	var sb strings.Builder
	sb.WriteString(courseLandingStyle)
	fmt.Fprintf(&sb, `<section class="lpd" data-lpd-slug="%s" aria-label="Açılan dersler özeti">`, template.HTMLEscapeString(slug))

	sb.WriteString(`<dl class="lpd-stats">`)
	fmt.Fprintf(&sb, `<div><dt>Aktif dönem</dt><dd><strong>%s</strong><span>OBS ders programı</span></dd></div>`, template.HTMLEscapeString(label))
	fmt.Fprintf(&sb, `<div><dt>Açılan ders</dt><dd><strong>%s</strong><span>farklı ders kodu</span></dd></div>`, trNum(m.Courses))
	fmt.Fprintf(&sb, `<div><dt>Toplam şube</dt><dd><strong>%s</strong><span>CRN kaydı</span></dd></div>`, trNum(m.Sections))
	fmt.Fprintf(&sb, `<div><dt>Branş</dt><dd><strong>%s</strong><span>son tarama %s</span></dd></div>`, trNum(len(m.Branches)), template.HTMLEscapeString(scraped))
	sb.WriteString(`</dl>`)

	sb.WriteString(`<h2 class="lpd-h" id="lpd-h">Açılan derslerde hızlı ara <small>kod, ad, CRN veya hoca</small></h2>`)
	sb.WriteString(`<div class="lp-tools"><label class="lp-search">` + lpSearchIcon +
		`<span class="sr-only">Açılan derslerde ara</span>` +
		`<input id="lpd-q" type="search" placeholder="ör. BLG 101E, MAT 103E, CRN veya hoca adı" autocomplete="off" spellcheck="false" aria-controls="lpd-body"></label></div>`)
	fmt.Fprintf(&sb, `<p class="lp-meta" id="lpd-status">En çok şubeli 15 ders aşağıda; tüm %s şube içinde aramak için yaz.</p>`, trNum(m.Sections))

	sb.WriteString(`<div class="seo-tablewrap"><table class="seo-table lpd-tbl" aria-labelledby="lpd-h"><thead><tr>` +
		`<th scope="col">Ders</th><th scope="col">Şube / CRN</th><th scope="col">Doluluk</th>` +
		`</tr></thead><tbody id="lpd-body">`)
	for _, c := range topCourses {
		codeHTML := `<span class="code">` + template.HTMLEscapeString(c.Code) + `</span>`
		if link(c.Code) {
			codeHTML = `<a class="code" href="/ders/` + courseSlug(c.Code) + `/">` + template.HTMLEscapeString(c.Code) + `</a>`
		}
		capStr := "-"
		if c.Cap > 0 {
			capStr = fmt.Sprintf("%s / %s", trNum(c.Enr), trNum(c.Cap))
		}
		fmt.Fprintf(&sb, `<tr><td>%s <span class="lpd-nm">%s</span></td><td class="lpd-mono">%d şube</td><td class="lpd-mono">%s</td></tr>`,
			codeHTML, template.HTMLEscapeString(c.Name), c.Sections, capStr)
	}
	sb.WriteString(`</tbody></table></div>`)

	if len(topBranches) > 0 {
		sb.WriteString(`<h2 class="lpd-h lpd-h-sub">Branş kodlarına göre açılan dersler</h2><ul class="lpd-branches">`)
		for _, br := range topBranches {
			fmt.Fprintf(&sb, `<li><a href="/brans/%s/"><strong>%s</strong> <span>%d şube</span></a></li>`,
				template.HTMLEscapeString(br.Code), template.HTMLEscapeString(br.Code), br.Sections)
		}
		fmt.Fprintf(&sb, `<li class="lpd-branch-all"><a href="/dersler/%s/">Tüm %d branşı gör →</a></li>`,
			template.HTMLEscapeString(slug), len(m.Branches))
		sb.WriteString(`</ul>`)
	}
	sb.WriteString(`</section>`)
	sb.WriteString(courseLandingScript)

	faq := []guideQA{
		{
			q: fmt.Sprintf("İTÜ %s ders programında kaç ders ve şube açıldı?", label),
			a: fmt.Sprintf("OBS'nin %s dönem dökümünde %d branşta toplam %s ders ve %s şube (CRN) yer alıyor.",
				label, len(m.Branches), trNum(m.Courses), trNum(m.Sections)),
		},
		{
			q: "CRN nedir ve ders seçerken nasıl kullanılır?",
			a: "CRN (Course Reference Number), İTÜ'de her ders şubesine verilen 5 haneli benzersiz koddur. Canlı uygulamada Dersler sekmesinde CRN'nin üzerine tek tıkla kopyalayabilir ya da seçtiğin şubeleri Program sekmesine aktarabilirsin.",
		},
		{
			q: "Açılan derslerde kontenjan ve saat çakışması nasıl kontrol edilir?",
			a: "Canlı uygulamada 'Yalnızca boş yer olanlar' ve 'Çakışmayanlar' filtreleriyle mevcut programınla çakışmayan, boş kontenjanlı şubeleri tek listede süzebilirsin.",
		},
	}

	lead := fmt.Sprintf("İTÜ <b>%s</b> ders programı ve açılan dersler: <b>%s</b> ders, <b>%s</b> şube, <b>%d</b> branş. Kod, ad, CRN veya hocayla ara; saatleri, kontenjanı ve doluluğu karşılaştır.",
		template.HTMLEscapeString(label), trNum(m.Courses), trNum(m.Sections), len(m.Branches))

	return landingTool{
		H1:     "İTÜ Ders Programı ve Açılan Dersler · " + label,
		Lead:   template.HTML(lead),
		Tool:   template.HTML(sb.String()),
		More:   "Saat, gün, seviye, boş kontenjan ve program çakışması filtreleri için canlı uygulamayı aç.",
		FAQ:    faq,
		Schema: []any{faqPageSchema(faq)},
	}
}

const courseLandingStyle = `<style>
.lpd{margin:0}
.lpd-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:0 0 18px}
.lpd-stats>div{padding:12px 14px;border:1px solid var(--line);border-radius:var(--radius-card,12px);background:var(--panel)}
.lpd-stats dt{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--dimmer);margin:0 0 4px}
.lpd-stats dd{margin:0;display:flex;flex-direction:column;gap:2px}
.lpd-stats strong{font:700 18px/1.2 var(--lp-display,var(--sans));color:var(--fg);font-variant-numeric:tabular-nums}
.lpd-stats span{font-size:12px;color:var(--dim)}
.lpd-h{margin:0 0 10px;font-size:17px;display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}
.lpd-h small{font-size:12.5px;font-weight:400;color:var(--dim)}
.lpd-h-sub{margin-top:22px}
.lpd-nm{color:var(--dim);font-size:12.5px;display:block}
.lpd-mono{font-family:var(--mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.lpd-branches{display:flex;flex-wrap:wrap;gap:6px;list-style:none;margin:0;padding:0}
.lpd-branches a{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--fg);text-decoration:none;font-size:12.5px}
.lpd-branches a:hover{border-color:var(--line-hot);color:var(--cyan)}
.lpd-branches span{font-size:11.5px;color:var(--dim)}
.lpd-branch-all a{border-color:var(--line-hot);font-weight:600}
@media(max-width:720px){.lpd-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>`

const courseLandingScript = `<script>(function(){
var root=document.querySelector('.lpd'),q=document.getElementById('lpd-q'),body=document.getElementById('lpd-body'),st=document.getElementById('lpd-status');
if(!root||!q||!body)return;
var slug=root.getAttribute('data-lpd-slug'),initialHTML=body.innerHTML,initialStatus=st?st.textContent:'';
var rows=null,loading=false;
function norm(s){return String(s||'').toLocaleLowerCase('tr').replace(/ı/g,'i').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'')}
function esc(s){return String(s||'').replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function slugify(code){return String(code||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}
function render(){
  var v=norm(q.value);
  if(!v){body.innerHTML=initialHTML;if(st)st.textContent=initialStatus;return;}
  if(!rows){if(st)st.textContent='Ders programı yükleniyor…';return;}
  var hits=[];
  for(var i=0;i<rows.length;i++){if(rows[i].s.indexOf(v)>=0){hits.push(rows[i]);if(hits.length>=60)break;}}
  if(!hits.length){
    body.innerHTML='<tr><td colspan="3">Eşleşen şube bulunamadı. Tüm filtreler için <a href="/#dersler">Dersler sekmesini</a> aç.</td></tr>';
    if(st)st.textContent='0 eşleşme';
    return;
  }
  var html='';
  for(var j=0;j<hits.length;j++){
    var r=hits[j],cap=r.cap>0?(r.enr+' / '+r.cap):'-';
    html+='<tr><td><a class="code" href="/ders/'+slugify(r.code)+'/">'+esc(r.code)+'</a> <span class="lpd-nm">'+esc(r.name)+(r.ins?' · '+esc(r.ins):'')+'</span></td><td class="lpd-mono">'+esc(r.crn)+(r.when?' <span class="lpd-nm">'+esc(r.when)+'</span>':'')+'</td><td class="lpd-mono">'+esc(cap)+'</td></tr>';
  }
  body.innerHTML=html;
  if(st)st.textContent=hits.length>=60?'İlk 60 şube gösteriliyor — tüm filtreler için Dersler sekmesini aç.':hits.length+' şube bulundu.';
}
function load(){
  if(rows||loading||!slug)return;
  loading=true;
  fetch('/data/terms/'+encodeURIComponent(slug)+'/search.json').then(function(r){return r.json()}).then(function(list){
    rows=(list||[]).map(function(r){
      var crn=String(r[0]||''),code=String(r[1]||''),name=String(r[2]||''),ins=String(r[4]||''),when=String(r[5]||'');
      return {crn:crn,code:code,name:name,ins:ins,when:when,cap:Number(r[6]||0),enr:Number(r[7]||0),s:norm(crn+' '+code+' '+name+' '+ins)};
    });
    loading=false;render();
  }).catch(function(){loading=false;if(st)st.textContent='Veri yüklenemedi; canlı uygulama için Dersler sekmesini aç.';});
}
q.addEventListener('focus',load,{once:true});
q.addEventListener('input',function(){if(!rows)load();render();});
})();</script>`
