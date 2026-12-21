package site

// Hub sayfaları: /hoca/ (bütün hoca sayfalarının dizini) ve /not-dagilimi/
// (not dağılımı verisi olan bütün ders sayfalarının dizini). İkisi de
// JavaScript olmadan düz bağlantı listesi olarak çalışır; JS varsa liste
// üstünde istemci taraflı bir süzgeç belirir. Yalnızca TR üretilir: hoca ve
// ders sayfalarının İngilizce karşılığı yok.

import (
	"html/template"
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
