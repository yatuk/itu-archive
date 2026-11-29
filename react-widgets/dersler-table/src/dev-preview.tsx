// Yalnızca `npm run dev` için: aktif React adalarını (CurriculumPlan) tek başına
// önizler. Üretim build'ine dahil değildir (vite.config.ts'in lib.entry'si
// src/mount.tsx'tir, bu dosya değil).
import { createRoot } from 'react-dom/client';

import { CurriculumPlan } from '@/components/ui/curriculum-plan';
import './index.css';

const sampleHtml = `
<details class="dp-sem" open>
  <summary class="dp-sem-head">
    <span>1. Yarıyıl</span>
    <span class="dp-load">15 Kredi · 30 AKTS</span>
  </summary>
  <div class="dp-course">
    <div class="dp-row">
      <span class="dp-credit">3</span>
      <span class="dp-title">
        <span class="dp-code">BLG 102E</span>
        <span class="dp-name">Intr. to Prog. Language (Python)</span>
      </span>
      <span class="dp-repeat-cell"></span>
      <span class="dp-grade-wrap">
        <select class="dp-grade" aria-label="BLG 102E notu">
          <option value="">—</option>
          <option value="AA" selected>AA</option>
          <option value="BA">BA</option>
          <option value="BB">BB</option>
        </select>
      </span>
      <span class="dp-sec-btn open">2 şube</span>
    </div>
  </div>
</details>
`;

function Preview() {
  return (
    <CurriculumPlan
      html={sampleHtml}
      empty={false}
      emptyMessage="Filtrelere uyan ders yok"
      ariaLabel="Yarıyıllara göre ders planı"
    />
  );
}

createRoot(document.getElementById('app')!).render(<Preview />);
