package validate

import (
	"testing"

	"itu-scraper/internal/model"
)

func TestCheckPartialRequiresConsistentDeterministicProvenance(t *testing.T) {
	tests := []struct {
		name    string
		partial bool
		failed  []string
		wantErr int
	}{
		{"tam", false, nil, 0},
		{"kısmi ve sıralı", true, []string{"BLG: timeout", "MAT: 500"}, 0},
		{"hata kaydı gizlenmiş", false, []string{"BLG: timeout"}, 1},
		{"partial sebepsiz", true, nil, 1},
		{"sırasız", true, []string{"MAT: 500", "BLG: timeout"}, 1},
		{"yinelenen", true, []string{"BLG: timeout", "BLG: timeout"}, 1},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			r := &Result{}
			r.checkPartial("test", tc.partial, tc.failed)
			if len(r.Errors) != tc.wantErr {
				t.Fatalf("%d hata bekleniyordu, %d geldi: %v", tc.wantErr, len(r.Errors), r.Errors)
			}
		})
	}
}

func TestCheckPrereqGraphSlimAndLegacy(t *testing.T) {
	baseNodes := []model.PrereqNode{
		{Code: "MAT 101", Branch: "MAT"},
		{Code: "BLG 201", Branch: "BLG", Requirement: "MAT 101 MIN. DD"},
	}
	validProv := model.Provenance{
		Provider:         "İstanbul Teknik Üniversitesi OBS",
		Endpoint:         "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra",
		LastSuccessfulAt: "2026-10-12T09:19:25Z",
	}

	t.Run("slim geçerli", func(t *testing.T) {
		g := &model.PrereqGraph{
			SchemaVersion: model.DataSchemaVersion,
			Provenance:    validProv,
			GeneratedAt:   "2026-10-12T09:19:25Z",
			BranchSources: map[string]string{
				"BLG": "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=38",
			},
			Nodes: baseNodes,
			Edges: []model.PrereqEdge{{From: "MAT 101", To: "BLG 201"}},
		}
		r := &Result{}
		r.checkPrereqGraph(g)
		if len(r.Errors) != 0 {
			t.Fatalf("hata beklenmiyordu: %v", r.Errors)
		}
	})

	t.Run("slim eksik branchSource kenar yedekli", func(t *testing.T) {
		g := &model.PrereqGraph{
			SchemaVersion: model.DataSchemaVersion,
			Provenance:    validProv,
			GeneratedAt:   "2026-10-12T09:19:25Z",
			BranchSources: map[string]string{
				"MAT": "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=1",
			},
			Nodes: baseNodes,
			Edges: []model.PrereqEdge{{
				From: "MAT 101", To: "BLG 201",
				SourceURL: "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=38",
			}},
		}
		r := &Result{}
		r.checkPrereqGraph(g)
		if len(r.Errors) != 0 {
			t.Fatalf("kenar yedeği kabul edilmeliydi: %v", r.Errors)
		}
	})

	t.Run("slim eksik branchSource yedeği yok", func(t *testing.T) {
		g := &model.PrereqGraph{
			SchemaVersion: model.DataSchemaVersion,
			Provenance:    validProv,
			GeneratedAt:   "2026-10-12T09:19:25Z",
			BranchSources: map[string]string{
				"MAT": "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=1",
			},
			Nodes: baseNodes,
			Edges: []model.PrereqEdge{{From: "MAT 101", To: "BLG 201"}},
		}
		r := &Result{}
		r.checkPrereqGraph(g)
		if len(r.Errors) == 0 {
			t.Fatal("kaynaksız kenar hata vermeli")
		}
	})

	t.Run("eski per-edge biçim geriye uyumlu", func(t *testing.T) {
		g := &model.PrereqGraph{
			SchemaVersion: model.DataSchemaVersion,
			Provenance:    validProv,
			GeneratedAt:   "2026-10-12T09:19:25Z",
			Nodes:         baseNodes,
			Edges: []model.PrereqEdge{{
				From:        "MAT 101",
				To:          "BLG 201",
				Requirement: "MAT 101 MIN. DD",
				SourceURL:   "https://obs.itu.edu.tr/public/GenelTanimlamalar/OnsartAra?DersBransKoduId=38",
				SourceTitle: "İTÜ OBS önşart kaydı",
				Status:      "verified",
				VerifiedAt:  "2026-10-12T09:19:25Z",
			}},
		}
		r := &Result{}
		r.checkPrereqGraph(g)
		if len(r.Errors) != 0 {
			t.Fatalf("eski biçim geçerli kalmalı: %v", r.Errors)
		}
	})

	t.Run("geçersiz provenance zamanı", func(t *testing.T) {
		g := &model.PrereqGraph{
			SchemaVersion: model.DataSchemaVersion,
			Provenance: model.Provenance{
				Provider:         "OBS",
				Endpoint:         "https://obs.itu.edu.tr/",
				LastSuccessfulAt: "not-a-date",
			},
			Nodes: baseNodes,
			Edges: []model.PrereqEdge{{From: "MAT 101", To: "BLG 201"}},
		}
		r := &Result{}
		r.checkPrereqGraph(g)
		if len(r.Errors) == 0 {
			t.Fatal("geçersiz provenance zamanı hata vermeli")
		}
	})
}
