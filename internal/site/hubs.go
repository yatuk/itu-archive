package site

// Hub sayfaları: /hoca/ (bütün hoca sayfalarının dizini) ve /not-dagilimi/
// (not dağılımı verisi olan bütün ders sayfalarının dizini). İkisi de
// JavaScript olmadan düz bağlantı listesi olarak çalışır; JS varsa liste
// üstünde istemci taraflı bir süzgeç belirir. Yalnızca TR üretilir: hoca ve
// ders sayfalarının İngilizce karşılığı yok.

import (
	"encoding/json"
	"fmt"
	"html/template"
	"path/filepath"
	"sort"
	"strings"
)

const (
	hocaIndexSlug = "hoca"
	gradesHubSlug = "not-dagilimi"
)

// hubFilterHTML, JS ile görünür olan arama kutusu ve boş sonuç notu. Liste
// öğeleri data-hub-item, gruplar data-hub-group taşır.
func hubFilterHTML(label, placeholder, emptyText string) string {
	return `<div class="hub-filter" hidden><label for="hub-q">` + template.HTMLEscapeString(label) + `</label>` +
		`<input id="hub-q" type="search" autocomplete="off" spellcheck="false" placeholder="` + template.HTMLEscapeString(placeholder) + `"></div>` +
		`<p class="hub-empty" id="hub-empty" hidden>` + template.HTMLEscapeString(emptyText) + `</p>`
}

// hubFilterScript, Türkçe harfleri ve boşlukları yok sayarak süzer
// ("mak219" -> "MAK 219", "gunes" -> "Güneş").
const hubFilterScript = `<script>(function(){var w=document.querySelector('.hub-filter'),q=document.getElementById('hub-q');if(!w||!q)return;w.hidden=false;` +
	`var items=[].slice.call(document.querySelectorAll('[data-hub-item]')),groups=[].slice.call(document.querySelectorAll('[data-hub-group]')),empty=document.getElementById('hub-empty');` +
	`function n(s){return s.toLocaleLowerCase('tr').replace(/ı/g,'i').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/\s+/g,'')}` +
	`items.forEach(function(li){li.k=n(li.textContent)});` +
	`q.addEventListener('input',function(){var v=n(q.value),c=0;items.forEach(function(li){var ok=!v||li.k.indexOf(v)>=0;li.hidden=!ok;if(ok)c++});` +
	`groups.forEach(function(g){g.hidden=!g.querySelector('[data-hub-item]:not([hidden])')});if(empty)empty.hidden=c>0})})();</script>`

func hubSchema(canonical, title, description, h1, dateModified string) template.HTML {
	return jsonldScript([]any{
		map[string]any{
			"@context": "https://schema.org", "@type": "CollectionPage", "@id": canonical + "#webpage",
			"url": canonical, "name": title, "description": description,
			"inLanguage": "tr-TR", "dateModified": dateModified,
		},
		map[string]any{
			"@context": "https://schema.org", "@type": "BreadcrumbList",
			"itemListElement": []any{
				map[string]any{"@type": "ListItem", "position": 1, "name": langTR.SiteTitle, "item": baseURL + "/"},
				map[string]any{"@type": "ListItem", "position": 2, "name": h1, "item": canonical},
			},
		},
	})
}

func hubCrumb(h1 string) string {
	return `<nav class="crumb" aria-label="Breadcrumb"><a href="/">` + template.HTMLEscapeString(langTR.SiteTitle) +
		`</a> › <span>` + template.HTMLEscapeString(h1) + `</span></nav>`
}

// writeGradesHubPage, /not-dagilimi/ sayfasını üretir: not dağılımı nedir,
// nasıl okunur, branş dizini, en çok not kaydı olan 80 ders (statik HTML) ve
// 4.000+ dersin tamamında anlık arama (/data/grades-hub.json).
func (b *Builder) writeGradesHubPage(courseSlugs map[string]string) error {
	type entry struct {
		code, name, slug, branch string
		top, fail, total         int
	}
	byBranch := map[string]int{}
	var all []entry
	earliest := gradeFileRow{}
	for code, records := range b.gradesIndex {
		slug, ok := courseSlugs[code]
		if !ok {
			continue
		}
		latest, ok := latestGradeRecord(records)
		if !ok {
			continue
		}
		for _, r := range records {
			if r.Total > 0 && (earliest.Donem == "" || r.Donem < earliest.Donem) {
				earliest = r
			}
		}
		top, fail := gradeHeadlineRates(latest.Grades, latest.Total)
		name := ""
		if hc := b.courses[code]; hc != nil {
			name = hc.Name
		}
		branch := code
		if i := strings.IndexByte(code, ' '); i > 0 {
			branch = code[:i]
		}
		byBranch[branch]++
		all = append(all, entry{
			code: code, name: name, slug: slug, branch: branch,
			top: top, fail: fail, total: latest.Total,
		})
	}
	total := len(all)
	sort.Slice(all, func(i, j int) bool { return all[i].code < all[j].code })

	// Hafif arama indeksi: docs/data/grades-hub.json (yalnız arama/branş tıklayınca yüklenir).
	hubRows := make([][]any, 0, len(all))
	for _, e := range all {
		hubRows = append(hubRows, []any{e.code, e.name, e.slug, e.top, e.fail})
	}
	if data, err := json.Marshal(hubRows); err == nil {
		if err := writeFileIfChanged(filepath.Join(b.root, "data", "grades-hub.json"), data); err != nil {
			return err
		}
	}

	branches := make([]string, 0, len(byBranch))
	for br := range byBranch {
		branches = append(branches, br)
	}
	sort.Strings(branches)

	// Statik HTML'de en çok öğrenci kaydı olan 80 ders (DOM'u ~650 KB'tan ~28 KB'a indirir).
	featured := append([]entry(nil), all...)
	sort.Slice(featured, func(i, j int) bool {
		if featured[i].total != featured[j].total {
			return featured[i].total > featured[j].total
		}
		return featured[i].code < featured[j].code
	})
	if len(featured) > 80 {
		featured = featured[:80]
	}

	canonical := baseURL + "/" + gradesHubSlug + "/"
	h1 := "İTÜ not dağılımı"
	title := "İTÜ Not Dağılımı · ders ders AA, BA ve FF oranları"
	description := fmt.Sprintf("İTÜ not dağılımı arşivi: %s dersin OBS'de açıklanan harf notu dağılımı. Ders kodu veya adıyla ara; AA/BA ve FF oranlarını dönem dönem karşılaştır.", trNum(total))
	since := normalizeTurkishTermLabel(earliest.Term)

	var branchChips strings.Builder
	branchChips.WriteString(`<div class="hub-branches" aria-label="Branşlara göre süz">`)
	for _, br := range branches {
		fmt.Fprintf(&branchChips, `<a class="hub-br-chip" href="/brans/%s/" data-hub-branch="%s">%s <span>%d</span></a>`,
			template.HTMLEscapeString(br), template.HTMLEscapeString(br), template.HTMLEscapeString(br), byBranch[br])
	}
	branchChips.WriteString(`</div>`)

	var list strings.Builder
	list.WriteString(`<p class="lp-meta" id="hub-status">Son dönemde en çok not girilen ` + trNum(len(featured)) + ` ders aşağıda; tüm ` + trNum(total) + ` ders arasında aramak için yaz veya bir branş seç.</p>`)
	list.WriteString(`<ul class="hub-list" id="hub-list">`)
	for _, e := range featured {
		fmt.Fprintf(&list, `<li data-hub-item><a href="/ders/%s/"><span class="code">%s</span> %s</a> <span class="hub-meta">AA/BA %%%d · FF/VF %%%d</span></li>`,
			template.HTMLEscapeString(e.slug), template.HTMLEscapeString(e.code), template.HTMLEscapeString(e.name), e.top, e.fail)
	}
	list.WriteString(`</ul>`)

	sinceText := ""
	if since != "" {
		sinceText = " " + since + " döneminden bu yana"
	}
	content := template.HTML(buildContent(
		gradesHubStyle,
		hubCrumb(h1),
		`<h1>`+template.HTMLEscapeString(h1)+`</h1>`,
		`<p class="lead">`+template.HTMLEscapeString(description)+`</p>`,
		`<h2>Not dağılımı nedir?</h2>`,
		`<p>`+template.HTMLEscapeString("OBS her dönem sonunda, bir derste kaç öğrencinin hangi harf notunu aldığını ders ve dönem bazında yayımlar. Bu arşiv"+sinceText+" açıklanan dağılımları saklar ve her dersin kendi sayfasında dönem dönem gösterir.")+`</p>`,
		`<h2>Nasıl okunur?</h2>`,
		`<ul><li>AA/BA oranı, en yüksek iki notu (BA+ dahil) alanların payıdır. Listedeki oran dersin en son açıklanan dönemine aittir.</li>`+
			`<li>FF başarısız, VF devamsızlık nedeniyle başarısız notudur; ikisi ders sayfasında ayrıca gösterilir.</li>`+
			`<li>Dağılım şube değil ders bazındadır: aynı dönemde dersi birden fazla hoca verdiyse bütün şubelerin öğrencileri birlikte sayılır.</li>`+
			`<li>Bu veriler geçmiş kayıtların özetidir; başarı tahmini veya hoca değerlendirmesi değildir.</li></ul>`,
		`<h2>Ders ara (`+trNum(total)+` ders)</h2>`,
		hubFilterHTML("Ders kodu veya adıyla ara", "ör. MAK 219, MAT 103E veya Mukavemet", "Bu aramayla eşleşen ders yok. Ders kodunu boşluksuz da yazabilirsin."),
		branchChips.String(),
		list.String(),
		`<h2>İlgili sayfalar</h2><ul class="seo-action-list">`+
			`<li><a href="/gano-hesaplama/"><strong>GPA / GANO hesaplama</strong><span>`+template.HTMLEscapeString(landingActionDetails["/gano-hesaplama/"])+`</span></a></li>`+
			`<li><a href="/not-ortalamasi/"><strong>Harf notu katsayıları</strong><span>`+template.HTMLEscapeString(landingActionDetails["/not-ortalamasi/"])+`</span></a></li>`+
			`<li><a href="/hoca/"><strong>Hocalar</strong><span>Hocanın tek başına verdiği derslerin not dağılımını hoca sayfasında gör.</span></a></li>`+
			`<li><a href="/ders-arsivi/"><strong>Geçmiş dönem ders arşivi</strong><span>`+template.HTMLEscapeString(landingActionDetails["/#gecmis"])+`</span></a></li>`+
			`</ul>`,
		`<p class="seo-data-note">Kaynak: OBS not dağılımı sayfaları. Resmî kayıt kararları için OBS esas alınmalıdır.</p>`,
		gradesHubScript,
	))
	return b.writePage(filepath.Join(b.outRoot, gradesHubSlug, "index.html"),
		title, description, canonical, fmtDate(b.index.ScrapedAt), content,
		hubSchema(canonical, title, description, h1, dateOf(b.index.ScrapedAt)), false)
}

const gradesHubStyle = `<style>
.hub-branches{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}
.hub-br-chip{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--fg);text-decoration:none;font-size:12px;font-weight:600}
.hub-br-chip:hover,.hub-br-chip.is-on{border-color:var(--line-hot);color:var(--cyan)}
.hub-br-chip span{font-weight:400;color:var(--dim);font-size:11px}
</style>`

const gradesHubScript = `<script>(function(){
var w=document.querySelector('.hub-filter'),q=document.getElementById('hub-q'),ul=document.getElementById('hub-list'),empty=document.getElementById('hub-empty'),st=document.getElementById('hub-status');
if(!w||!q||!ul)return;
w.hidden=false;
var initialHTML=ul.innerHTML,initialStatus=st?st.textContent:'',all=null,loading=false,activeBranch='';
function norm(s){return String(s||'').toLocaleLowerCase('tr').replace(/ı/g,'i').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'')}
function esc(s){return String(s||'').replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function render(){
  var v=norm(q.value),br=activeBranch;
  if(!v&&!br){ul.innerHTML=initialHTML;if(empty)empty.hidden=true;if(st)st.textContent=initialStatus;return;}
  if(!all){if(st)st.textContent='Tüm ders listesi yükleniyor…';return;}
  var hits=[];
  for(var i=0;i<all.length;i++){
    var r=all[i];
    if(br&&r.br!==br)continue;
    if(v&&r.k.indexOf(v)<0)continue;
    hits.push(r);
    if(hits.length>=120)break;
  }
  if(empty)empty.hidden=hits.length>0;
  var html='';
  for(var j=0;j<hits.length;j++){
    var h=hits[j];
    html+='<li data-hub-item><a href="/ders/'+esc(h.slug)+'/"><span class="code">'+esc(h.code)+'</span> '+esc(h.name)+'</a> <span class="hub-meta">AA/BA %'+h.top+' · FF/VF %'+h.fail+'</span></li>';
  }
  ul.innerHTML=html;
  if(st)st.textContent=hits.length>=120?'İlk 120 ders gösteriliyor — daraltmak için kodu tam yaz.':hits.length+' ders listeleniyor.';
}
function load(){
  if(all||loading)return;
  loading=true;
  fetch('/data/grades-hub.json').then(function(r){return r.json()}).then(function(rows){
    all=(rows||[]).map(function(r){
      var code=String(r[0]||''),name=String(r[1]||''),sp=code.indexOf(' ');
      return {code:code,name:name,slug:String(r[2]||''),top:Number(r[3]||0),fail:Number(r[4]||0),br:sp>0?code.slice(0,sp):code,k:norm(code+' '+name)};
    });
    loading=false;render();
  }).catch(function(){loading=false;});
}
q.addEventListener('focus',load,{once:true});
q.addEventListener('input',function(){if(!all)load();render();});
var chips=document.querySelectorAll('[data-hub-branch]');
for(var c=0;c<chips.length;c++){
  chips[c].addEventListener('click',function(ev){
    ev.preventDefault();
    var br=this.getAttribute('data-hub-branch');
    activeBranch=(activeBranch===br)?'':br;
    for(var k=0;k<chips.length;k++)chips[k].classList.toggle('is-on',chips[k].getAttribute('data-hub-branch')===activeBranch);
    if(!all)load();
    render();
  });
}
})();</script>`
