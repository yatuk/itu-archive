import { createRoot, type Root } from 'react-dom/client';

import { CurriculumPlan, type CurriculumPlanProps } from '@/components/ui/curriculum-plan';
import { PrereqDetail, type PrereqDetailProps } from '@/components/ui/prereq-detail';
// `?inline` ile CSS, ayrı bir .css dosyası yerine bu JS bundle'ının içine
// string olarak gömülür — ayrı bir <link> eklemeye gerek kalmaz ve önbellek
// kırma (?v=) JS import'unun kendi sürümlemesiyle otomatik gelir
// (bkz. cmd/site/main.go patchRuntimeAssetImports).
import cssText from './index.css?inline';

let curriculumRoot: Root | null = null;
let prereqDetailRoot: Root | null = null;
let styleTag: HTMLStyleElement | null = null;

function ensureStyles(): void {
  if (styleTag) return;
  styleTag = document.createElement('style');
  styleTag.textContent = cssText;
  document.head.appendChild(styleTag);
}

export function mountCurriculum(container: HTMLElement, props: CurriculumPlanProps): void {
  ensureStyles();
  curriculumRoot = createRoot(container);
  curriculumRoot.render(<CurriculumPlan {...props} />);
}

export function updateCurriculum(props: CurriculumPlanProps): void {
  curriculumRoot?.render(<CurriculumPlan {...props} />);
}

export function unmountCurriculum(): void {
  curriculumRoot?.unmount();
  curriculumRoot = null;
}

// Havuz taraması ilerledikçe (branş başına) veya not/"aldım" değişince
// prereq.js aynı container için bu fonksiyonu tekrar tekrar çağırır — kök
// yalnızca ilk çağrıda kurulur, sonrakiler normal React render'ı.
export function mountPrereqDetail(container: HTMLElement, props: PrereqDetailProps): void {
  ensureStyles();
  if (!prereqDetailRoot) prereqDetailRoot = createRoot(container);
  prereqDetailRoot.render(<PrereqDetail {...props} />);
}

export function unmountPrereqDetail(): void {
  prereqDetailRoot?.unmount();
  prereqDetailRoot = null;
}

export type { CurriculumPlanProps } from '@/components/ui/curriculum-plan';
export type {
  PrereqDetailProps,
  PrereqDetailData,
  PrereqCourseDetailData,
  PrereqPoolDetailData,
  PrereqPoolOption,
  PrereqPoolStatus,
  PrereqDetailLabels,
} from '@/components/ui/prereq-detail';
