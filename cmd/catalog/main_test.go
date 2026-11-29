package main

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"itu-scraper/internal/catalog"
)

func TestMergeCatalogDataPreservesFailedGroups(t *testing.T) {
	oldBLG := &catalog.Entry{Code: "BLG 102E", Name: "eski ama geçerli"}
	oldMAT := &catalog.Entry{Code: "MAT 101", Name: "korunacak"}
	previous := map[string]map[string]*catalog.Entry{
		"BLG": {"BLG 102E": oldBLG},
		"MAT": {"MAT 101": oldMAT},
	}
	freshBLG := &catalog.Entry{Code: "BLG 102E", Name: "yeni"}
	fresh := map[string]map[string]*catalog.Entry{
		"BLG": {"BLG 102E": freshBLG},
	}

	merged, retained := mergeCatalogData(previous, fresh)
	if got := merged["BLG"]["BLG 102E"].Name; got != "yeni" {
		t.Fatalf("taze kayıt eski kaydın üzerine yazılmadı: %q", got)
	}
	if got := merged["MAT"]["MAT 101"].Name; got != "korunacak" {
		t.Fatalf("çekilemeyen eski kayıt kayboldu: %q", got)
	}
	if retained != 1 {
		t.Fatalf("korunan kayıt sayısı 1 olmalı, %d", retained)
	}
	groups := []catalog.Group{
		{Branch: "BLG", DersNo: "102", Codes: []string{"BLG 102", "BLG 102E"}},
		{Branch: "MAT", DersNo: "101", Codes: []string{"MAT 101"}},
	}
	if got := countCatalogGroups(groups, merged); got != 2 {
		t.Fatalf("ders kodu değil katalog grubu sayılmalı; beklenen 2, gelen %d", got)
	}
}

func TestApplyEquivalentsParallelAndBounded(t *testing.T) {
	groups := []catalog.Group{
		{Branch: "BLG", DersNo: "101", Codes: []string{"BLG 101", "BLG 101E"}},
		{Branch: "BLG", DersNo: "102", Codes: []string{"BLG 102E"}},
		{Branch: "MAT", DersNo: "103", Codes: []string{"MAT 103", "MAT 103E"}},
		{Branch: "FIZ", DersNo: "101", Codes: []string{"FIZ 101"}},
	}
	byCode := map[string]*catalog.Entry{
		"BLG 101":  {Code: "BLG 101"},
		"BLG 101E": {Code: "BLG 101E"},
		"BLG 102E": {Code: "BLG 102E"},
		"MAT 103":  {Code: "MAT 103"},
		"MAT 103E": {Code: "MAT 103E"},
		"FIZ 101":  {Code: "FIZ 101"},
	}
	const maxWorkers = 2
	var inflight, peak int32
	fetchFn := func(ctx context.Context, branch, dersNo string) ([]string, error) {
		cur := atomic.AddInt32(&inflight, 1)
		for {
			old := atomic.LoadInt32(&peak)
			if cur <= old || atomic.CompareAndSwapInt32(&peak, old, cur) {
				break
			}
		}
		time.Sleep(15 * time.Millisecond)
		atomic.AddInt32(&inflight, -1)
		if branch == "FIZ" {
			return nil, errors.New("geçici hata")
		}
		return []string{branch + " " + dersNo + "X"}, nil
	}

	updated, err := applyEquivalents(context.Background(), groups, byCode, maxWorkers, fetchFn, nil)
	if err != nil {
		t.Fatalf("applyEquivalents hata: %v", err)
	}
	if updated != 5 {
		t.Fatalf("updated = %d, beklenen 5", updated)
	}
	if peak > maxWorkers {
		t.Errorf("eşzamanlılık sınırı aşıldı: peak=%d, workers=%d", peak, maxWorkers)
	}
	if got := byCode["BLG 101E"].Equivalents; len(got) != 1 || got[0] != "BLG 101X" {
		t.Errorf("BLG 101E equivalents = %v", got)
	}
	if len(byCode["FIZ 101"].Equivalents) != 0 {
		t.Errorf("hatalı grup güncellenmemeli: %v", byCode["FIZ 101"].Equivalents)
	}
}

func TestApplyEquivalentsRespectsContextCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	groups := []catalog.Group{{Branch: "BLG", DersNo: "101", Codes: []string{"BLG 101"}}}
	byCode := map[string]*catalog.Entry{"BLG 101": {Code: "BLG 101"}}
	called := int32(0)
	_, err := applyEquivalents(ctx, groups, byCode, 4, func(ctx context.Context, b, n string) ([]string, error) {
		atomic.AddInt32(&called, 1)
		return []string{"X 101"}, nil
	}, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("context.Canceled beklenir, gelen: %v", err)
	}
	if called != 0 {
		t.Errorf("iptal edilmiş bağlamda fetch çağrılmamalı: %d", called)
	}
}
