package fetch

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"
)

// retryAfter, saniye biçimini, HTTP tarihini ve 60 sn üst sınırını çözer (Faz 2, K3).
func TestRetryAfter(t *testing.T) {
	if d := retryAfter("30"); d != 30*time.Second {
		t.Errorf("saniye: %v", d)
	}
	if d := retryAfter("500"); d != maxRetryAfter {
		t.Errorf("üst sınır: %v", d)
	}
	if d := retryAfter(""); d != 0 {
		t.Errorf("boş: %v", d)
	}
	if d := retryAfter("çözülemez"); d != 0 {
		t.Errorf("bozuk: %v", d)
	}
	// HTTP tarihi: geçmiş bir tarih → 0 (bekleme süresi geçmiş).
	if d := retryAfter("Wed, 01 Jan 2020 00:00:00 GMT"); d != 0 {
		t.Errorf("geçmiş tarih: %v", d)
	}
}

// DecodeMixed, aynı belgede UTF-8 ve ISO-8859-9 baytlarını karışık kullanan
// takvim.sis.itu.edu.tr gibi sayfaları çözmeli.
func TestDecodeMixed(t *testing.T) {
	// Latin-5 baytları: ı=0xFD, İ=0xDD, ş=0xFE, ğ=0xF0.
	latin := []byte{'A', 0xFD, 0xDD, 0xFE, 0xF0, 'B'}          // "AıİşğB"
	utf8 := []byte("Eğitim")                                     // saf UTF-8
	got := DecodeMixed(append(append([]byte{}, latin...), utf8...))
	want := "AıİşğBEğitim"
	if got != want {
		t.Errorf("DecodeMixed = %q, want %q", got, want)
	}
}

func TestDecodeMixedPureUTF8(t *testing.T) {
	in := "Üniversite öğrencileri şş ıı"
	if got := DecodeMixed([]byte(in)); got != in {
		t.Errorf("saf UTF-8 bozuldu: %q != %q", got, in)
	}
}

func TestDecodeMixedRejectsC1Control(t *testing.T) {
	// 0xC2 0x9F, UTF-8'de U+009F (C1 kontrol) üretir; plausible() bunu gerçek
	// metin saymamalı, iki bayt ayrı ayrı Latin-1 olarak yazılmalı (Â + kontrol).
	got := DecodeMixed([]byte{0xC2, 0x9F})
	if utf8.RuneCountInString(got) != 2 {
		t.Errorf("C1 kontrol tek rune olarak tüketilmemeli: %q", got)
	}
	if []rune(got)[0] != 'Â' {
		t.Errorf("ilk bayt Latin-1 olarak Â okunmalı: %q", got)
	}
}

func TestOKResetsConsecutive429(t *testing.T) {
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&calls, 1)
		// İlk denemede 429, ikinci denemede 200 OK döndür.
		if n == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	}))
	defer srv.Close()

	c := New(100, 10)
	c.Retries = 2
	// Eşiğin bir altında (adaptThreshold-2) ardışık 429 birikmiş olsun.
	for i := 0; i < adaptThreshold-2; i++ {
		c.note429()
	}
	// Bu çağrı önce 1 adet 429 (toplam adaptThreshold-1), ardından 200 OK alır.
	// 200 OK sayacı sıfırlamalı.
	body, err := c.Bytes(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("Bytes başarısız: %v", err)
	}
	if string(body) != "ok" {
		t.Fatalf("gövde = %q, beklenen %q", body, "ok")
	}
	c.mu.Lock()
	got429, halved := c.consecutive429, c.rateHalved
	c.mu.Unlock()
	if got429 != 0 {
		t.Errorf("200 OK sonrası consecutive429 = %d, 0 beklenir", got429)
	}
	if halved {
		t.Errorf("ardışık olmayan 429'lar hızı yarılamamalı")
	}

	// Sayaç sıfırlandığı için adaptThreshold-1 yeni 429 yine eşiği aşmamalı.
	for i := 0; i < adaptThreshold-1; i++ {
		c.note429()
	}
	c.mu.Lock()
	halved = c.rateHalved
	c.mu.Unlock()
	if halved {
		t.Errorf("200 OK sıfırlamasından sonra %d adet 429 hızı yarılamamalı", adaptThreshold-1)
	}
}

func Test503HonorsRetryAfter(t *testing.T) {
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if atomic.AddInt32(&calls, 1) == 1 {
			w.Header().Set("Retry-After", "1")
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("recovered"))
	}))
	defer srv.Close()

	c := New(100, 10)
	c.Retries = 2
	// Önceki 429 sayacının 503 tarafından sıfırlandığını da doğrula.
	c.note429()

	start := time.Now()
	body, err := c.Bytes(context.Background(), srv.URL)
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("Bytes başarısız: %v", err)
	}
	if string(body) != "recovered" {
		t.Fatalf("gövde = %q, beklenen %q", body, "recovered")
	}
	// Varsayılan 1. deneme backoff'u 500-750ms; Retry-After: 1 en az ~950ms bekletmeli.
	if elapsed < 900*time.Millisecond {
		t.Errorf("503 Retry-After: 1 dikkate alınmadı (süre %v)", elapsed)
	}
	c.mu.Lock()
	got429, halved := c.consecutive429, c.rateHalved
	c.mu.Unlock()
	if got429 != 0 || halved {
		t.Errorf("503 sonrası 429 durumu temiz olmalı: consecutive429=%d rateHalved=%v", got429, halved)
	}
}

func TestNewClonesDefaultTransport(t *testing.T) {
	c := New(6, 8)
	tr, ok := c.http.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("Transport *http.Transport değil: %T", c.http.Transport)
	}
	if !tr.ForceAttemptHTTP2 {
		t.Error("ForceAttemptHTTP2 varsayılan transport'tan korunmalı")
	}
	if tr.Proxy == nil {
		t.Error("Proxy (ProxyFromEnvironment) varsayılan transport'tan korunmalı")
	}
	if tr.MaxIdleConnsPerHost != 16 {
		t.Errorf("MaxIdleConnsPerHost = %d, beklenen 16", tr.MaxIdleConnsPerHost)
	}
	if tr.IdleConnTimeout != 30*time.Second {
		t.Errorf("IdleConnTimeout = %v, beklenen 30s", tr.IdleConnTimeout)
	}
}
