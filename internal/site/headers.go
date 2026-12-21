package site

// docs/_headers (Cloudflare Pages biçimi). Kurallar:
//
//   - Her yol: güvenlik başlıkları (HSTS, çerçeveleme yasağı, COOP, nosniff,
//     referrer, Permissions-Policy ve CSP).
//   - /data/*: ham JSON/CSV dosyaları arama sonucunda görünmemeli
//     (X-Robots-Tag: noindex). Cache-Control burada değil, birbirine değmeyen
//     alt yollarda verilir: yavaş değişen arşiv/katalog/müfredat yolları uzun
//     önbellek (1 gün + 1 hafta stale-while-revalidate), sık güncellenen yollar
//     kısa önbellek (5 dk).
//   - /assets/ altında ?v=<hash> ile sürümlenen CSS/JS (kök dosyalar, core/,
//     css/, views/, react/): bir yıl, immutable. vendor/ (yazı tipleri, pdf.js)
//     sürüm sorgusu taşımaz; dosya adı aynı kalıp içerik değişebileceği için
//     bir hafta.
//
// Cloudflare Pages aynı isteğe uyan birden çok kuralın başlıklarını birleştirir
// (aynı ad virgülle eklenir). Bu yüzden Cache-Control yalnızca birbirine
// değmeyen yollara yazılır ve HTML için hiç yazılmaz (Pages varsayılanı:
// her istekte yeniden doğrula).

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

var securityHeaders = [][2]string{
	{"Strict-Transport-Security", "max-age=31536000; includeSubDomains"},
	{"X-Frame-Options", "DENY"},
	{"Cross-Origin-Opener-Policy", "same-origin"},
	{"X-Content-Type-Options", "nosniff"},
	{"Referrer-Policy", "strict-origin-when-cross-origin"},
	{"Permissions-Policy", "camera=(), microphone=(), geolocation=()"},
	{"Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://stats.itu-ders.com https://cloudflareinsights.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"},
}

const (
	immutableCache = "public, max-age=31536000, immutable"
	vendorCache    = "public, max-age=604800"
	dataSlowCache  = "public, max-age=86400, stale-while-revalidate=604800"
	dataCache      = "public, max-age=300"
)

// Birbirine değmeyen /data/* önbellek yolları (alfabetik, deterministik).
// /data/* kuralı yalnız X-Robots-Tag taşır; böylece alt yollardaki
// Cache-Control başlıkları Cloudflare Pages'te çiftlenmez.
var (
	dataSlowCachePaths = []string{
		"/data/buildings.json",
		"/data/catalog/*",
		"/data/curriculum/*",
		"/data/grades/*",
		"/data/hocametre.json",
		"/data/prereq/*",
		"/data/yatay/*",
	}
	dataMutableCachePaths = []string{
		"/data/calendar/*",
		"/data/exams/*",
		"/data/history/*",
		"/data/index.json",
		"/data/programs.json",
		"/data/quota/*",
		"/data/status.json",
		"/data/terms/*",
	}
)

// assetCachePaths, docs/assets altındaki sürümlenen yolları (kök dosyalar ve
// vendor dışındaki alt dizinler, "/*" ile) döner.
func assetCachePaths(assetsDir string) ([]string, error) {
	ents, err := os.ReadDir(assetsDir)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, e := range ents {
		name := e.Name()
		switch {
		case e.IsDir() && name == "vendor":
			continue
		case e.IsDir():
			out = append(out, "/assets/"+name+"/*")
		case strings.HasSuffix(name, ".js") || strings.HasSuffix(name, ".css"):
			out = append(out, "/assets/"+name)
		}
	}
	sort.Strings(out)
	return out, nil
}

// renderHeaders, _headers içeriğini üretir.
func renderHeaders(assetPaths []string) string {
	var sb strings.Builder
	sb.WriteString("# cmd/site tarafından üretilir; elle düzenleme. Bkz. internal/site/headers.go.\n")
	sb.WriteString("/*\n")
	for _, h := range securityHeaders {
		fmt.Fprintf(&sb, "  %s: %s\n", h[0], h[1])
	}
	// Ajanlara açık verinin tanımını gösteren bağlantılar (RFC 8288, RFC 9727).
	sb.WriteString("  Link: </llms.txt>; rel=\"describedby\"; type=\"text/plain\", </.well-known/api-catalog>; rel=\"api-catalog\", </.well-known/ai-catalog.json>; rel=\"ai-catalog\", </openapi.json>; rel=\"service-desc\"; type=\"application/json\"\n")
	// Ana sayfa Accept: text/markdown isteyene Markdown döner (docs/_worker.js).
	sb.WriteString("\n/\n  Vary: Accept\n")
	sb.WriteString("\n/.well-known/ai-catalog.json\n  Content-Type: application/ai-catalog+json; charset=utf-8\n  Access-Control-Allow-Origin: *\n")
	sb.WriteString("\n/.well-known/agent-skills/*\n  Access-Control-Allow-Origin: *\n")
	sb.WriteString("\n/.well-known/api-catalog\n  Content-Type: application/linkset+json; charset=utf-8\n  Access-Control-Allow-Origin: *\n")
	sb.WriteString("\n/llms.txt\n  Content-Type: text/plain; charset=utf-8\n")
	sb.WriteString("\n/data/*\n  X-Robots-Tag: noindex\n")
	for _, p := range dataSlowCachePaths {
		fmt.Fprintf(&sb, "\n%s\n  Cache-Control: %s\n", p, dataSlowCache)
	}
	for _, p := range dataMutableCachePaths {
		fmt.Fprintf(&sb, "\n%s\n  Cache-Control: %s\n", p, dataCache)
	}
	for _, p := range assetPaths {
		fmt.Fprintf(&sb, "\n%s\n  Cache-Control: %s\n", p, immutableCache)
	}
	sb.WriteString("\n/assets/vendor/*\n  Cache-Control: " + vendorCache + "\n")
	return sb.String()
}

// writeHeadersFile, docs/_headers dosyasını yazar.
func (b *Builder) writeHeadersFile() error {
	paths, err := assetCachePaths(filepath.Join(b.root, "assets"))
	if err != nil {
		return err
	}
	return writeFileIfChanged(filepath.Join(b.root, "_headers"), []byte(renderHeaders(paths)))
}
