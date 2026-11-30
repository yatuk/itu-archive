// "Ders Planım" sekmesi: kullanıcı programını seçer, müfredat yarıyıl yarıyıl
// listelenir ve her satırın yanına "bu dönem açık mı, hangi şubeler, kontenjan
// ne durumda" bilgisi konur. Önşart Haritası yapıyı/sırayı anlatır; bu sekme
// bu döneme dönük eyleme odaklanır.
//
// Veri kaynakları:
//   - program listesi: data/curriculum/index.json
//   - müfredat:         data/curriculum/<PROG>.json
//   - bu dönem şubeler: data/terms/<term>/search.json (join core/plan.js'te)
//   - ders geçmişi:     data/history/courses/<BRANŞ>.json (son açılış için)
//
// Yeniden kullanım (Faz E — kopyalanmış üçüncü sürüm yazılmaz):
//   - ders detayı → core/course-detail.js
//   - seçmeli havuz → önşart sekmesindeki panel (?prog=X&pool=<slot>#onsart)
//   - şube satırı / kontenjan özeti → quotaDisplay (core/chart.js)
//   - programa ekle → itu:add-program-items olayı (views/program.js)

import { $, getJSON, esc, trNum, termLabel, debounce, isViewVisible, staggerReveal } from '../core/utils.js?v=dde1e9339338';
import { state } from '../core/store.js?v=dde1e9339338';
import { openCourseDetail } from '../core/course-detail.js?v=dde1e9339338';
import { quotaDisplay } from '../core/chart.js?v=dde1e9339338';
import { toast } from '../core/toast.js?v=dde1e9339338';
import { joinCourse, joinElective, semesterLoad, canonicalCode, groupSections, parseRange, creditBadge, sectionsForCode } from '../core/plan.js?v=dde1e9339338';
import { getTaken, saveTaken, notifyTakenChanged } from '../core/taken.js?v=dde1e9339338';
import { inActiveProgram } from '../core/program-store.js';
import { loadStored, saveStored, setGrade, setRepeat, setElective, buildEntries, gpaEntries, exportJSON, importJSON, typeBuckets, loadLastProgram, saveLastProgram, remainingPlan, estimateGraduation, nextRegularTerm, termSlugFromLabel, transcriptTerms, officialStanding, internshipSummary, mergeInternships, addInternship, removeInternship, setInternshipRequired, INTERNSHIP } from '../core/planstore.js?v=dde1e9339338';
import { GRADE_POINTS, EXEMPT, calcGPA, latestOnly, progress, targetNeeded, fmtTr2, isPassingGrade, academicStanding, retakeCandidates, fmtGain, STANDING, RETAKE_GRADES } from '../core/grades.js?v=dde1e9339338';
import { gradePickerHTML, gradeTone, bindGradePickers } from '../core/grade-picker.js';
import { confirmDialog } from '../core/dialog.js?v=dde1e9339338';
import { formatProgramLabel, normalizeProgramLevel } from '../core/programs.js?v=dde1e9339338';
import { parseOBSTranscript, matchTranscriptToPlan, mergeTranscriptMatch, transcriptProgramCandidates, itbSntSlotOptions } from '../core/transcript.js?v=dde1e9339338';
import { extractPdfText } from '../core/pdf-extract.js?v=dde1e9339338';
import { I18N } from '../i18n.js?v=dde1e9339338';
import { createBackup, parseBackup, backupSummary, restoreBackup } from '../core/backup.js?v=dde1e9339338';
import { buildBalancedPlan } from '../core/planner.js?v=dde1e9339338';
import { planVersions, pickPlanVersion, firstTranscriptTerm, versionFile, versionLabel, termText } from '../core/planversions.js';
import { mountCurriculum, updateCurriculum, unmountCurriculum as unmountCurriculumView } from '../core/curriculum-plan.js';

// Basit {placeholder} yer değiştirmeli çeviri: I18N sözlüğü placeholder desteklemez.
function tf(key, vars) {
  let s = I18N.t(key);
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

let inited = false;
let progIndex = [];     // curriculum/index.json (fakülte → program listesi)
let plan = null;        // seçili programın müfredatı
let progCode = '';      // seçili program kodu
let termSlug = '';      // eşleştirme yapılan dönem
let rows = [];          // o dönemin search.json satırları
const histCache = new Map(); // branş → history nesnesi
let stored = {};        // program bazlı not verisi (localStorage)
const catalogMap = new Map(); // seçilen seçmeli ders kodu → { local, ects }
let initialParams = null; // onShow'da senkron yakalanan URL parametreleri
// Plan sürümü (core/planversions.js): latestPlan <PROG>.json'dur ve sürüm
// listesini taşır; `plan` gösterilen sürümdür. planVersionId 0 = güncel sürüm.
let latestPlan = null;
let planVersionId = 0;
const planFiles = new Map(); // dosya → yüklenmiş plan (transkript önizlemesi için senkron erişim)

// Filtre durumu (URL'den okunur, DOM'dan yazılır).
const filters = { open: false, cap: false, semesters: new Set(), types: new Set() };
// Kullanıcının kapattığı yarıyıllar (indeks); program değişince sıfırlanır.
const closedSems = new Set();
// "Hangi dersi tekrar alsam": varsayılan hedef not (kullanıcı değiştirebilir).
const RETAKE_TARGETS = ['AA', 'BA+', 'BA', 'BB+', 'BB', 'CB+', 'CB', 'CC+', 'CC'];
let retakeTarget = 'BB';
let curriculumMounted = false;
// GANO kartı (#dp-grades) düz DOM'dur: büyük canlı GANO + resmî değere göre
// fark; değerler renderGPA'da doğrudan yazılır.

// Arayüz metni: TR/EN (i18n sözlüğünde karşılığı olmayan kısa etiketler).
const L = (tr, en) => (I18N.lang === 'en' ? en : tr);

function unmountCurriculum() {
  if (curriculumMounted) unmountCurriculumView();
  curriculumMounted = false;
  $('#dp-semesters')?.classList.remove('dp-react');
}

function renderCurriculum(root, fragment, empty = false) {
  closeGradePop(false);
  root.classList.add('dp-react');
  const staging = document.createElement('div');
  staging.appendChild(fragment.cloneNode(true));
  const props = {
    html: staging.innerHTML,
    empty,
    emptyMessage: I18N.t('planNoMatchFilters'),
    ariaLabel: I18N.lang === 'en' ? 'Curriculum by semester' : 'Yarıyıllara göre ders planı',
  };
  if (curriculumMounted) updateCurriculum(props);
  else {
    mountCurriculum(root, props);
    curriculumMounted = true;
  }
}

export async function onShow() {
  // URL parametrelerini SENKRON yakala: app.js writeViewUrl, await sırasında
  // sekme URL'sini yeniden yazıp prog'u düşürebilir (DOM henüz boşken) —
  // doğrudan ?prog=X#dersplanim bağlantısı bu yüzden programı kaybetmemeli.
  const urlParams = new URLSearchParams(location.search);
  if (urlParams.has('prog') || !initialParams) initialParams = urlParams;
  ensureHost();
  if (!inited) {
    init();
    inited = true;
  }
  if (!progIndex.length) {
    // Veri gelmeden sessiz boş <main> görünmesin: seçiciler ve durum satırı yükleniyor gösterir.
    if ($('#dp-empty')) $('#dp-empty').hidden = true;
    const loadingOpt = `<option value="">${esc(I18N.t('statLoading'))}</option>`;
    if ($('#dp-fac') && !$('#dp-fac').options.length) $('#dp-fac').innerHTML = loadingOpt;
    if ($('#dp-prog') && !$('#dp-prog').options.length) $('#dp-prog').innerHTML = loadingOpt;
    setDPResult(I18N.t('statLoading'), { busy: true });
    if ($('#dp-semesters') && !$('#dp-semesters').children.length) {
      $('#dp-semesters').innerHTML = `<p class="empty dp-loading" role="status">${esc(I18N.t('statLoading'))}</p>`;
    }
    progIndex = (await getJSON('data/curriculum/index.json').catch(() => []));
  }
  const levelSel = $('#dp-level');
  const fac = $('#dp-fac');
  const sel = $('#dp-prog');
  // URL'de program yoksa son seçilene düş (sayfa yenilenince not verisi
  // localStorage'da dururken program seçimi kaybolmasın — bkz. saveLastProgram).
  const want = urlParams.get('prog') || initialParams?.get('prog') || loadLastProgram() || '';
  applyParams(urlParams);
  // URL programı varsa ilgili seviye/fakülteyi aç; aksi halde Lisans seçili
  // fakat fakülte ve program boş başlar. İlk katalog kaydı artık gizlice seçilmez.
  const secili = progIndex.find((p) => p.code === want) || null;
  levelSel.value = secili ? normalizeProgramLevel(secili.level, secili.code) : 'LS';
  fac.innerHTML = renderFacultyOptions(levelSel.value);
  fac.value = secili ? facultyOf(secili) : '';
  sel.innerHTML = renderProgramOptions(fac.value, levelSel.value);
  sel.value = secili?.code || '';
  // Yatay geçiş hedef seçici — yalnızca Lisans, seviye seçimi yok.
  const yfac = $('#dp-yatay-fac');
  if (yfac && !yfac.options.length) {
    yfac.innerHTML = renderFacultyOptions('LS');
    $('#dp-yatay-prog').innerHTML = renderProgramOptions('', 'LS');
  }
  if (secili) await selectProgram(secili.code);
  else showProgramEmpty();
}

function ensureHost() {
  // #dp-root HTML'de hazır durur; içerik doldurulmuş mu onu kontrol et.
  if ($('#dp-prog')) return;
  const root = document.querySelector('#view-dersplanim');
  const en = I18N.lang === 'en';
  const t = (tr, english) => en ? english : tr;
  root.innerHTML = `
    <header class="dp-phead">
      <h2>${esc(I18N.t('tabDersplanim'))}</h2>
      <p class="dp-intro">${t('Programını ve dönemi seç; müfredatı, açık şubeleri ve not planını birlikte gör.', 'Choose your program and term to see the curriculum, open sections, and grade plan together.')}</p>
    </header>
    <div class="dp-pickcard">
      <div class="dp-program-pick" role="group" aria-label="${t('Program seçimi', 'Program selection')}">
        <label class="dp-field"><span class="dp-field-label">${t('seviye', 'level')}</span>
        <select id="dp-level" class="dp-level-select" aria-label="${t('Program seviyesi seç', 'Choose program level')}">
          <option value="OL">${t('Önlisans', 'Associate')}</option><option value="LS" selected>${t('Lisans', 'Bachelor')}</option>
          <option value="YL">${t('Yüksek Lisans', 'Master')}</option><option value="DR">${t('Doktora', 'Doctorate')}</option>
        </select>
        </label>
        <label class="dp-field dp-field-wide"><span class="dp-field-label">${t('fakülte', 'faculty')}</span>
        <select id="dp-fac" class="dp-fac-select" aria-label="${t('Fakülte seç', 'Choose faculty')}"></select>
        </label>
        <label class="dp-field dp-field-wide"><span class="dp-field-label">${t('program', 'program')}</span>
        <select id="dp-prog" class="dp-prog-select" aria-label="${t('Bölüm seç', 'Choose department')}"></select>
        </label>
        <label class="dp-field dp-term-pick"><span class="dp-field-label">${t('dönem', 'term')}</span><select id="dp-term" aria-label="${t('Dönem seç', 'Choose term')}"></select></label>
        <label class="dp-field dp-field-wide dp-ver-pick" hidden><span class="dp-field-label">${esc(I18N.t('planVerField'))}</span><select id="dp-ver" aria-label="${esc(I18N.t('planVerAria'))}"></select></label>
      </div>
      <div id="dp-summary" class="dp-summary"></div>
    </div>
    <section id="dp-grad" class="dp-grad dp-card" aria-labelledby="dp-grad-h" hidden></section>
    <div id="dp-empty" class="dp-empty">
      <h2>${t('Ders planını görmek için programını seç', 'Choose your program to view its course plan')}</h2>
      <p>${t('Önce seviyeyi, ardından fakülte ve programı seç. GANO ve dönem dersleri seçiminin ardından burada açılır.', 'Choose a level, faculty, and program. GPA tools and term courses will appear after your selection.')}</p>
      <button type="button" class="btn-ghost dp-transcript-open">${t('OBS transkriptinden aktar', 'Import from OBS transcript')}</button>
    </div>
    <div class="dp-lay">
    <details class="dp-grades dp-card" id="dp-grades">
      <summary><span>${I18N.t('planGpaProgress')}</span><b id="dp-grade-preview">${I18N.t('planGpaPreviewEmpty')}</b></summary>
      <div class="dp-grades-body">
        <div class="dp-gano-hero" aria-live="polite">
          <em>${I18N.t('planGanoLabel')}</em>
          <b id="dp-gano" class="dp-gano-big">${I18N.t('planNone')}</b><small>${I18N.t('planBasedOnGrades')}</small>
          <span id="dp-gano-delta" class="dp-gano-delta" hidden></span>
        </div>
        <div id="dp-standing" class="dp-standing" aria-live="polite" hidden></div>
        <div class="dp-grades-grid">
          <div class="dp-metric"><em>${I18N.t('planProgressLabel')}</em><b id="dp-progress">0/0 ${I18N.t('planCreditUnit')}</b><small id="dp-progress-sub"></small></div>
          <div class="dp-metric"><em>${I18N.t('planTargetLabel')}</em><b id="dp-target">${I18N.t('planNone')}</b><small id="dp-target-sub"></small></div>
        </div>
        <details id="dp-retake" class="dp-retake" hidden>
          <summary><span>${esc(I18N.t('dpRetakeTitle'))}</span><small id="dp-retake-count"></small></summary>
          <div class="dp-retake-body">
            <label class="dp-retake-target">${esc(I18N.t('dpRetakeTarget'))}
              <select id="dp-retake-target">${RETAKE_TARGETS.map((g) => `<option value="${g}"${g === retakeTarget ? ' selected' : ''}>${g}</option>`).join('')}</select>
            </label>
            <ol id="dp-retake-list" class="dp-retake-list"></ol>
            <p class="dp-hint dp-retake-note">${esc(I18N.t('dpRetakeNote'))}</p>
          </div>
        </details>
        <p class="dp-grades-empty" id="dp-grades-empty">${I18N.t('planGpaEmptyHint')} ${esc(I18N.t('dpGradesLocalOnly'))}</p>
        <div class="dp-transfer">
          <label>${I18N.t('planCreditsSoFar')} <input id="dp-tcredits" type="number" min="0" step="0.5" inputmode="decimal" placeholder="0–250"></label>
          <label>${I18N.t('planCurrentGpa')} <input id="dp-tgpa" type="number" min="0" max="4" step="0.01" inputmode="decimal" placeholder="0–4"></label>
          <label class="dp-target-gpa">${I18N.t('planTargetGpa')} <input id="dp-targetgpa" type="number" min="0" max="4" step="0.01" value="3.00" placeholder="0–4"> <span class="dp-target-hint" id="dp-target-hint"></span></label>
        </div>
      </div>
      <div class="dp-transcript-callout">
        <div>
          <strong>${t('OBS transkriptinden notları aktar', 'Import grades from an OBS transcript')}</strong>
          <span>${t('Belgeler → Transkript Önizleme ekranındaki metni kopyala. Ham belge saklanmaz veya sunucuya gönderilmez.', 'Copy the text from Documents → Transcript Preview. The raw document is neither stored nor sent to a server.')}</span>
        </div>
        <button type="button" class="btn-ghost dp-transcript-open">${t('Transkript yapıştır', 'Paste transcript')}</button>
      </div>
      <p id="dp-transcript-result" class="dp-transcript-result" hidden aria-live="polite"></p>
      <div class="dp-typecard">
        <span class="dp-k">${esc(I18N.t('dpCreditsByType'))}</span>
        <div class="dp-types-progress" id="dp-types-progress"></div>
        <p class="dp-hint" id="dp-types-note"></p>
      </div>
    </details>
    <div class="dp-main">
    <div class="dp-filterbar" role="group" aria-label="${esc(I18N.t('planFilterbarAria'))}">
      <div class="dp-filter-primary">
        <label class="check"><input type="checkbox" id="dp-open"> ${I18N.t('planOnlyOpen')}</label>
        <label class="check"><input type="checkbox" id="dp-cap"> ${I18N.t('planWithCapacity')}</label>
        <button type="button" id="dp-filter-toggle" class="btn-ghost" aria-expanded="false" aria-controls="dp-filter-more">${I18N.t('planSemType')}</button>
      </div>
      <div class="dp-filter-more" id="dp-filter-more" hidden>
        <span class="dp-sems" id="dp-sems" role="group" aria-label="${esc(I18N.t('planSemSelectAria'))}"></span>
        <span class="dp-type-filter" id="dp-types" role="group" aria-label="${esc(I18N.t('planTypeFilterAria'))}"></span>
      </div>
    </div>
    <div class="dp-resultbar">
      <p class="resultline" id="dp-result" aria-live="polite">${I18N.t('planSelectingProgram')}</p>
    </div>
    <div id="dp-semesters" class="dp-semesters"></div>
    <section id="dp-unused" class="dp-unused" hidden aria-labelledby="dp-unused-title"></section>
    </div>
    <details class="dp-tools dp-card" id="dp-tools">
      <summary><span>${t('Planlama araçları', 'Planning tools')}</span><small>${esc(I18N.t('dpToolsHint'))}</small></summary>
      <div class="dp-tools-body">
    <details class="dp-recommend dp-tool" id="dp-recommend">
      <summary><span>${I18N.t('planSuggestTerm')}</span><small>${I18N.t('planSuggestTermHint')}</small></summary>
      <div class="dp-recommend-controls">
        <label>${I18N.t('planTargetSemester')} <select id="dp-recommend-sem"></select></label>
        <label>${I18N.t('planMaxCredit')} <input id="dp-recommend-credit" class="f-in dp-credit-input" type="number" min="1" max="40" value="18"></label>
        <button type="button" id="dp-recommend-run" class="btn-primary">${I18N.t('planGenerateSuggestion')}</button>
      </div>
      <p class="dp-recommend-note">${I18N.t('planSuggestNote')}</p>
      <div id="dp-recommend-result" aria-live="polite"></div>
    </details>
    <details class="dp-recommend dp-tool" id="dp-balanced">
      <summary><span>${I18N.t('planBalancedPlan')}</span><small>${I18N.t('planBalancedHint')}</small></summary>
      <div class="dp-recommend-controls">
        <button type="button" id="dp-balanced-run" class="btn-primary">${I18N.t('planBalancedPlan')}</button>
      </div>
      <p class="dp-recommend-note">${I18N.t('planBalancedNote')}</p>
      <div id="dp-balanced-result" aria-live="polite"></div>
    </details>
    <details class="dp-recommend dp-tool" id="dp-yatay">
      <summary><span>${I18N.t('planTransferChance')}</span><small id="dp-yatay-preview">${I18N.t('planTransferPreview')}</small></summary>
      <div class="dp-recommend-controls">
        <label>${I18N.t('planTargetFaculty')} <select id="dp-yatay-fac"></select></label>
        <label>${I18N.t('planTargetProgram')} <select id="dp-yatay-prog"></select></label>
      </div>
      <p class="dp-recommend-note">${I18N.t('planTransferNoteSource')} <a href="https://www.sis.itu.edu.tr/TR/mevzuat/yatay-cap-yandal-yonerge.php" target="_blank" rel="noopener">${I18N.t('planTransferNoteLink')}</a>, ${I18N.t('planTransferNoteBody')}</p>
      <div id="dp-yatay-result" aria-live="polite"></div>
    </details>
    <details class="dp-data-tools dp-tool">
      <summary><span>${I18N.t('planDataPrivacy')}</span><small>${esc(I18N.t('dpDataToolsHint'))}</small></summary>
      <div class="dp-grades-actions">
        <button type="button" id="dp-export" class="btn-ghost">${I18N.t('planExportJson')}</button>
        <button type="button" id="dp-import" class="btn-ghost">${I18N.t('planImportJson')}</button>
        <button type="button" id="dp-backup-all" class="btn-ghost">${I18N.t('planDownloadBackup')}</button>
        <button type="button" id="dp-restore-all" class="btn-ghost">${I18N.t('planRestoreBackup')}</button>
        <input id="dp-restore-file" type="file" accept="application/json,.json" hidden>
        <button type="button" id="dp-reset" class="btn-ghost">${I18N.t('planResetAll')}</button>
      </div>
      <p class="dp-privacy">${I18N.t('planPrivacyNote')}
      <a href="https://www.sis.itu.edu.tr/tr/duyurular/not-basari-duyurusu/" target="_blank" rel="noopener">${I18N.t('planPrivacyNoteLink')}</a>.</p>
    </details>
      </div>
    </details>
    </div>`;
  // DOM sırası (özet → GANO → yarıyıllar → araçlar) hiyerarşiyi korur; masaüstünde
  // GANO kartı ve araçlar sağ sütuna yüzdürülür (style.css · .dp-lay).
  const grades = $('#dp-grades');
  if (grades) grades.open = true;
}

// -- program seçici --

// Önce fakülte, sonra bölüm: 313 programlık tek liste yerine iki adım.
// 22 fakültenin arasından seçmek, uzun gruplu listede kaydırmaktan hızlı.

function facultyOf(p) {
  return p.faculty || I18N.t('planOtherFaculty');
}

function renderFacultyOptions(level = 'LS') {
  const facs = [...new Set(progIndex
    .filter((p) => normalizeProgramLevel(p.level, p.code) === level)
    .map(facultyOf))].sort((a, b) => a.localeCompare(b, 'tr'));
  return `<option value="">${I18N.lang === 'en' ? 'Choose faculty…' : 'Fakülte seçiniz…'}</option>` +
    facs.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join('');
}

// Verilen fakültenin bölümleri. Aynı bölümün farklı planları (KKTC/İngilizce vb.)
// kod + ad ile ayrışsın — kullanıcı yanlış planı seçmesin (Faz F).
function renderProgramOptions(faculty, level = $('#dp-level')?.value || 'LS') {
  if (!faculty) return `<option value="">${I18N.lang === 'en' ? 'Choose a faculty first…' : 'Önce fakülte seçiniz…'}</option>`;
  const ps = progIndex
    .filter((p) => facultyOf(p) === faculty && normalizeProgramLevel(p.level, p.code) === level)
    .sort((a, b) => a.name.localeCompare(b.name, 'tr') || a.code.localeCompare(b.code));
  return `<option value="">${I18N.lang === 'en' ? 'Choose program…' : 'Program seçiniz…'}</option>` +
    ps.map((p) => `<option value="${esc(p.code)}">${esc(formatProgramLabel(p.code, p, I18N.lang))}</option>`).join('');
}

function showProgramEmpty() {
  progCode = '';
  plan = null;
  latestPlan = null;
  planVersionId = 0;
  gradOpen = true;
  renderVersionOptions();
  const view = $('#view-dersplanim');
  view?.classList.add('dp-no-program');
  view?.classList.remove('dp-has-program');
  if ($('#dp-empty')) $('#dp-empty').hidden = false;
  if ($('#dp-result')) $('#dp-result').textContent = I18N.lang === 'en' ? 'No program selected' : 'Program seçilmedi';
  if ($('#dp-summary')) $('#dp-summary').innerHTML = '';
  unmountCurriculum();
  if ($('#dp-semesters')) $('#dp-semesters').innerHTML = '';
}

async function selectProgram(code) {
  if (!code) { showProgramEmpty(); return; }
  if (code === progCode && plan) return;
  const view = $('#view-dersplanim');
  view?.classList.remove('dp-no-program');
  view?.classList.add('dp-has-program');
  if ($('#dp-empty')) $('#dp-empty').hidden = true;
  progCode = code;
  gradOpen = true;
  closedSems.clear();
  unmountCurriculum();
  plan = null;
  stored = loadStored(code);
  if ($('#dp-unused')) $('#dp-unused').hidden = true;
  saveLastProgram(code);
  const savedTarget = Number(stored.targetGpa);
  $('#dp-targetgpa').value = Number.isFinite(savedTarget) && savedTarget >= 0 && savedTarget <= 4
    ? String(savedTarget) : '3.00';
  catalogMap.clear();
  setDPResult(I18N.t('statLoading'), { busy: true });
  if ($('#dp-semesters')) {
    $('#dp-semesters').innerHTML = `<p class="empty dp-loading" role="status">${esc(I18N.t('statLoading'))}</p>`;
  }
  try {
    latestPlan = await loadPlanFile(`data/curriculum/${code}.json`);
  } catch {
    setDPResult(`${I18N.t('planCurriculumLoadFailed')} (${esc(code)})`, { error: true });
    if ($('#dp-semesters')) {
      $('#dp-semesters').innerHTML = `<p class="empty error">${esc(I18N.t('planCurriculumLoadFailed'))} (${esc(code)})</p>`;
    }
    plan = null;
    latestPlan = null;
    renderVersionOptions();
    return;
  }
  if (code !== progCode) return;
  plan = await resolveVersionPlan(code, latestPlan, wantedPlanVersion(code));
  if (code !== progCode) return;
  renderVersionOptions();
  // Programın planı yoksa (kapanmış program, eksik plan) açık mesaj — boş liste değil.
  if (!plan || !plan.semesters || !plan.semesters.length) {
    $('#dp-semesters').innerHTML = `<p class="empty">${I18N.t('planNoCurriculum')} (${esc(code)}).</p>`;
    $('#dp-summary').innerHTML = '';
    setDPResult('');
    return;
  }
  await ensureTerm();
  await reloadRows();
  renderAll();
  saveState();
  // Seçili seçmeli derslerin kredilerini katalogdan doldur (GANO hesabı için).
  ensureCatalogForPicks();
}

function setDPResult(msg, opts) {
  const el = $('#dp-result');
  if (!el) return;
  el.textContent = msg;
  el.className = 'resultline' + (opts?.error ? ' err' : opts?.busy ? ' busy' : '');
}

// -- plan sürümü --
// Öğrenci kaydolduğu dönemin plan sürümüne tabidir. Seçilen sürüm programın
// not kaydında (planstore: stored.planVersion) saklanır; yoksa güncel sürüm.

function loadPlanFile(file) {
  return getJSON(file).then((p) => { planFiles.set(file, p); return p; });
}

function latestVersionId() {
  return planVersions(latestPlan).find((v) => v.latest)?.planId || 0;
}

// URL'deki ?pv= (paylaşılan bağlantı, yalnız aynı program için bir kez) >
// saklanan seçim.
function wantedPlanVersion(code) {
  const params = initialParams;
  if (params?.get('pv') && params.get('prog') === code) {
    const id = Number(params.get('pv'));
    params.delete('pv');
    if (id) return id;
  }
  return Number(stored?.planVersion) || 0;
}

// İstenen sürümün planını döndürür ve planVersionId'yi ayarlar; sürüm yoksa
// ya da yüklenemezse güncel plan.
async function resolveVersionPlan(code, latest, wantId) {
  planVersionId = 0;
  const v = planVersions(latest).find((x) => x.planId === Number(wantId));
  if (!v || v.latest) return latest;
  try {
    const p = await loadPlanFile(versionFile(code, v));
    planVersionId = v.planId;
    return p;
  } catch {
    toast(I18N.t('planVerLoadFailed'), { kind: 'warn' });
    return latest;
  }
}

function versionText(v) {
  return versionLabel(v, (k, vars) => I18N.t(k, vars), I18N.lang);
}

function renderVersionOptions() {
  const sel = $('#dp-ver');
  if (!sel) return;
  const vs = planVersions(latestPlan);
  sel.innerHTML = vs.map((v) => `<option value="${v.planId}" title="${esc(v.label || '')}">${esc(versionText(v))}</option>`).join('');
  sel.value = String(planVersionId || latestVersionId() || '');
  const wrap = sel.closest('.dp-ver-pick');
  if (wrap) wrap.hidden = vs.length < 2;
}

// Gösterilen plan sürümünü değiştirir ve programın kaydına yazar. Notlar ders
// koduyla tutulduğu için sürümler arasında korunur.
async function setPlanVersion(id) {
  if (!latestPlan || !progCode) return false;
  const want = Number(id) || latestVersionId();
  if (want === (planVersionId || latestVersionId())) return true;
  const code = progCode;
  const target = planVersions(latestPlan).find((v) => v.planId === want);
  if (!target) return false;
  setDPResult(I18N.t('statLoading'), { busy: true });
  const next = await resolveVersionPlan(code, latestPlan, want);
  if (code !== progCode) return false;
  const ok = (planVersionId || latestVersionId()) === want;
  plan = next;
  if (ok) {
    const { planVersion: _old, ...rest } = stored;
    stored = planVersionId ? { ...rest, planVersion: planVersionId } : rest;
    saveStored(progCode, stored);
  }
  closedSems.clear();
  filters.semesters.clear();
  unmountCurriculum();
  catalogMap.clear();
  renderVersionOptions();
  renderAll();
  saveState();
  ensureCatalogForPicks();
  window.dispatchEvent(new CustomEvent('itu:plan-version-changed', { detail: { program: progCode, planId: planVersionId } }));
  return ok;
}

// Transkript önizlemesi için: ilk transkript dönemine göre sürüm. Planlar
// henüz yüklenmediyse yükleme başlatılır ve rerun ile önizleme yenilenir.
function transcriptVersionChoice(code, records, rerun) {
  const term = firstTranscriptTerm(records);
  if (!code || !term) return null;
  const file = `data/curriculum/${code}.json`;
  const latest = code === progCode && latestPlan ? latestPlan : planFiles.get(file);
  if (!latest) { loadPlanFile(file).then(rerun, () => {}); return null; }
  const vs = planVersions(latest);
  if (vs.length < 2) return null;
  const v = pickPlanVersion(vs, term) || vs.find((x) => x.latest);
  if (!v) return null;
  const vfile = versionFile(code, v);
  const vplan = v.latest ? latest : planFiles.get(vfile);
  if (!vplan) loadPlanFile(vfile).then(rerun, () => {});
  return { planId: v.planId, label: versionText(v), term: termText(term, I18N.lang), plan: vplan || null };
}

// -- dönem seçici --

async function ensureTerm() {
  const sel = $('#dp-term');
  if (!sel.options.length && state.index) {
    sel.innerHTML = state.index.terms
      .filter((t) => !t.missing)
      .map((t) => `<option value="${t.slug}">${t.label}</option>`).join('');
  }
  const want = (initialParams || new URLSearchParams(location.search)).get('term');
  termSlug = (want && state.index?.terms.some((t) => t.slug === want)) ? want : (state.index?.currentSlug || '');
  sel.value = termSlug;
}

async function reloadRows() {
  rows = [];
  try {
    rows = await getJSON(`data/terms/${termSlug}/search.json`);
  } catch { /* dönem verisi yok — boş geç */ }
}

// -- tarihçe yükleme (son açılış için) --

function branchOf(code) {
  return String(code || '').split(/\s+/)[0] || '';
}

async function ensureHistoryFor(codes) {
  const needed = [...new Set(codes.map(branchOf).filter((b) => b && !histCache.has(b)))];
  if (!needed.length) return;
  await Promise.all(needed.map(async (b) => {
    try {
      histCache.set(b, await getJSON(`data/history/courses/${b}.json`));
    } catch {
      histCache.set(b, {}); // bu branş için geçmiş yok
    }
  }));
  renderAll();
}

function historyFor(branch) {
  return histCache.get(branch) || null;
}

// -- not girişi (Faz: Ders Planım) --

// Seçilen seçmeli derslerin kredi/AKTS'sini katalogdan doldurur (GANO hesabı).
async function ensureCatalogForPicks() {
  const picks = stored.elective ? Object.values(stored.elective) : [];
  const needed = [...new Set(picks.map((p) => p?.code).filter((c) => c && !catalogMap.has(c) && !catalogPending.has(c)))];
  if (!needed.length) return;
  needed.forEach((c) => catalogPending.add(c));
  await Promise.all(needed.map(async (code) => {
    const branch = branchOf(code);
    try {
      const data = await getJSON(`data/catalog/${branch}.json`);
      const rec = data && data[code];
      if (rec && rec.credits) {
        catalogMap.set(code, { local: rec.credits.local, ects: rec.credits.ects });
      }
    } catch { /* katalogda yok — varsayılan kalır */ }
  }));
  renderGPA();
}

const catalogPending = new Set();

// Not seçenekleri: harf notları + muaf/geçti/kredisiz/eksik + "—" (alınmadı).
const GRADE_CHOICES = ['AA', 'BA+', 'BA', 'BB+', 'BB', 'CB+', 'CB', 'CC+', 'CC', 'DC+', 'DC', 'DD+', 'DD', 'FF', 'VF', 'M', 'G', 'P', 'BL', 'E'];

// Klavyeyle hızlı giriş: ilk harfe göre kademeli döngü (b → BA → BA+ → BB → …).
const GRADE_GROUPS = {
  a: ['AA'],
  b: ['BA', 'BA+', 'BB', 'BB+'],
  c: ['CB', 'CB+', 'CC', 'CC+'],
  d: ['DC', 'DC+', 'DD', 'DD+'],
  f: ['FF'],
  v: ['VF'],
  m: ['M'],
  g: ['G'],
  p: ['P'],
  l: ['BL'],
  e: ['E'],
};

// Not seçici (kompakt): seçili not renkli bir çip olarak durur; çip tıklanınca
// satırın altında renk rampalı harf hapları açılır (core/grade-picker.js, GANO
// hesaplayıcısıyla aynı seçici), biri seçilince kapanır. Değerin kaynağı
// çipin önündeki gizli <input class="dp-grade">'dir: commitGrade ve dışa
// aktarım/test yolları onun value ve data-* alanlarını okur. İşaretleme
// öznitelik olarak yazılır, çünkü React adası müfredatı HTML anı olarak taşır
// (canlı DOM özellikleri serialize edilmez).
const GRADE_CHIP_EMPTY = () => I18N.t('planGradeEnter');

function gradeChipLabel(code, grade) {
  return `${code} ${I18N.t('planColGrade')}: ${grade || L('girilmedi', 'not entered')}`;
}

// Çipin renk ve metin öznitelikleri (HTML ve canlı DOM için ortak).
function gradeChipAttrs(code, grade) {
  const tone = gradeTone(grade);
  return {
    'data-grade': grade || '',
    'data-empty': grade ? null : '',
    'data-kind': grade && tone == null ? 'x' : null,
    style: tone == null ? null : `--gp-w:${tone}%`,
    'aria-label': gradeChipLabel(code, grade),
  };
}

// Gizli değer + çip, HTML dizesi olarak (seçmeli satırlar da bunu kullanır).
function gradeControlHTML(selected, code, kind = 'course', slotKey = '') {
  const slot = kind === 'elective' ? ` data-gslot="${esc(slotKey)}"` : '';
  const a = gradeChipAttrs(code, selected);
  const extra = Object.entries(a)
    .filter(([, v]) => v !== null)
    .map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return `<input type="hidden" class="dp-grade${kind === 'elective' ? ' dp-egrade' : ''}${selected ? ' filled' : ''}" data-gkind="${kind}" data-gcode="${esc(code)}"${slot} value="${esc(selected)}">`
    + `<button type="button" class="dp-gp-chip" data-act="dp-gpick" aria-expanded="false"${extra}>${esc(selected || GRADE_CHIP_EMPTY())}</button>`;
}

// Not değişince çipi günceller (liste yeniden çizilmez).
function syncGradeChip(input) {
  const chip = input.nextElementSibling;
  if (!chip || !chip.classList.contains('dp-gp-chip')) return;
  const grade = input.value;
  for (const [k, v] of Object.entries(gradeChipAttrs(input.dataset.gcode, grade))) {
    if (v === null) chip.removeAttribute(k); else chip.setAttribute(k, v);
  }
  chip.textContent = grade || GRADE_CHIP_EMPTY();
}

// Açık not paneli (aynı anda tek bir tane).
let gradePop = null;

function closeGradePop(focusChip = false) {
  if (!gradePop) return;
  const { chip, pop } = gradePop;
  gradePop = null;
  pop.remove();
  chip.setAttribute('aria-expanded', 'false');
  document.removeEventListener('pointerdown', onGradePopOutside, true);
  if (focusChip && chip.isConnected) chip.focus();
}

function onGradePopOutside(ev) {
  if (!gradePop) return;
  if (gradePop.pop.contains(ev.target) || gradePop.chip.contains(ev.target)) return;
  closeGradePop(false);
}

let gradePopSeq = 0;
function openGradePop(chip) {
  const input = chip.previousElementSibling;
  if (!input || !input.classList.contains('dp-grade')) return;
  if (gradePop && gradePop.chip === chip) { closeGradePop(true); return; }
  closeGradePop(false);
  const row = chip.closest('.dp-row');
  if (!row) return;
  const pop = document.createElement('div');
  pop.className = 'dp-gp-pop';
  pop.id = `dp-gp-pop-${++gradePopSeq}`;
  pop.innerHTML = gradePickerHTML({
    cls: 'dp-gp', value: input.value, grades: GRADE_CHOICES,
    label: `${input.dataset.gcode} ${I18N.t('planColGrade')}`,
  });
  row.after(pop);
  chip.setAttribute('aria-expanded', 'true');
  chip.setAttribute('aria-controls', pop.id);
  gradePop = { chip, input, pop };
  document.addEventListener('pointerdown', onGradePopOutside, true);
  const focus = pop.querySelector('[role="radio"][tabindex="0"]');
  if (focus) focus.focus({ preventScroll: true });
  pop.scrollIntoView({ block: 'nearest' });
}

function makeClearBtn() {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'dp-grade-clear';
  b.dataset.act = 'dp-clear';
  b.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  b.title = I18N.t('planClearGradeTitle');
  return b;
}

// Not seçiliyse yanına × ekler, boşsa kaldırır.
function syncGradeClear(select, hasGrade) {
  const wrap = select.closest('.dp-grade-wrap');
  if (!wrap) return;
  let clear = wrap.querySelector('.dp-grade-clear');
  if (hasGrade && !clear) wrap.appendChild(makeClearBtn());
  else if (!hasGrade && clear) clear.remove();
}

// Seçmeli slot için ders seçimi + not girişi. Option listeleri esc'li string (güvenli).
// ITB ve SNT seçmelileri birbirinin yerine sayılır: havuzu ITB_SNT olan
// slotların seçicisi bütün bu slotların seçeneklerinin birleşimini gösterir
// (transkript aktarımı da bu ortak havuzu kronolojik doldurur).
const itbUnionCache = new WeakMap();
function itbUnion() {
  if (!plan) return { slots: new Set(), options: [] };
  if (!itbUnionCache.has(plan)) itbUnionCache.set(plan, itbSntSlotOptions(plan));
  return itbUnionCache.get(plan);
}

function slotOptions(slotKey, e, pickCode) {
  const union = itbUnion();
  const list = union.slots.has(slotKey) ? union.options : (e.options || []);
  // Saklanan seçim listede yoksa (eski kayıt, listede olmayan ITB/SNT kodu)
  // yine de görünür kalsın — yoksa <select> boş görünür.
  if (pickCode && !list.some((o) => canonicalCode(o.code) === canonicalCode(pickCode))) {
    return [...list, { code: pickCode, name: '' }];
  }
  return list;
}

function electiveControls(slotKey, e, pick) {
  const pickCode = pick?.code ? canonicalCode(pick.code) : '';
  const opts = slotOptions(slotKey, e, pick?.code || '').map((o) =>
    `<option value="${esc(o.code)}" ${pickCode && canonicalCode(o.code) === pickCode ? 'selected' : ''}>${esc(o.code)}${o.name ? ` · ${esc(o.name)}` : ''}</option>`
  ).join('');
  const defaultOpt = `<option value="" ${!pick?.code ? 'selected' : ''}>${esc(I18N.t('planChooseCoursePlaceholder'))}</option>`;
  const pickSel = `<select class="dp-epick" data-slot="${slotKey}" aria-label="${esc(I18N.lang === 'en' ? 'Choose elective course' : 'Seçmeli ders seç')}">${defaultOpt}${opts}</select>`;
  // Ders seçilmeden not alanı gösterilmez (ipucu metni de yok).
  const grade = pick?.code
    ? `<span class="dp-grade-wrap">${gradeControlHTML(pick.grade || '', pick.code, 'elective', slotKey)}${pick.grade ? makeClearBtn().outerHTML : ''}</span>`
    : '';
  return `<div class="dp-elective-inputs">${pickSel}${grade}</div>`;
}

// -- filtreler --

function applyParams(params) {
  filters.open = params.get('fopen') === '1';
  filters.cap = params.get('fcap') === '1';
  filters.semesters = new Set((params.get('fsems') || '').split(',').filter(Boolean));
  filters.types = new Set((params.get('ftypes') || '').split(',').filter(Boolean));
  $('#dp-open').checked = filters.open;
  $('#dp-cap').checked = filters.cap;
  renderSemesterFilter();
  renderTypeFilter();
  updateFilterDisclosure();
}

function updateFilterDisclosure() {
  const toggle = $('#dp-filter-toggle');
  if (!toggle) return;
  const count = filters.semesters.size + filters.types.size;
  toggle.textContent = `${I18N.t('planSemType')}${count ? ` (${count})` : ''}`;
}

function renderSemesterFilter() {
  const wrap = document.querySelector('#dp-sems');
  if (!wrap || !plan) return;
  wrap.innerHTML = plan.semesters.map((s, i) => {
    const v = String(i);
    return `<label class="check"><input type="checkbox" value="${v}" ${filters.semesters.has(v) ? 'checked' : ''}> ${esc(s.title)}</label>`;
  }).join('');
  wrap.querySelectorAll('input').forEach((cb) =>
    cb.addEventListener('change', () => {
      if (cb.checked) filters.semesters.add(cb.value);
      else filters.semesters.delete(cb.value);
      updateFilterDisclosure();
      saveState();
      renderAll();
    }));
}

function renderTypeFilter() {
  const wrap = $('#dp-types');
  if (!wrap) return;
  const types = ['ITB', 'TB', 'TM', 'MT', 'EC'];
  wrap.innerHTML = `<span class="dp-type-label">${I18N.t('planTypeLabel')}</span>` + types.map((t) =>
    `<button type="button" class="dp-type ${filters.types.has(t) ? 'on' : ''}" data-type="${t}" aria-pressed="${filters.types.has(t)}">${t}</button>`
  ).join('');
  wrap.querySelectorAll('.dp-type').forEach((b) =>
    b.addEventListener('click', () => {
      const t = b.dataset.type;
      if (filters.types.has(t)) filters.types.delete(t);
      else filters.types.add(t);
      b.classList.toggle('on');
      b.setAttribute('aria-pressed', String(filters.types.has(t)));
      updateFilterDisclosure();
      saveState();
      renderAll();
    }));
}

// URL'ye yazar; sekme değişince app.js görünüme ait olmayanları düşürür.
// Yaşanmış hata (courses.js/exams.js/history.js'te bulunan aynı sınıf): bu
// fonksiyon plan/müfredat gibi asenkron yüklemelerden sonra da çağrılıyor —
// kullanıcı veri gelmeden başka sekmeye geçmişse geç gelen çağrı URL'i
// (hash dahil) #dersplanim'e geri yazabiliyordu.
function saveState() {
  if (!isViewVisible('dersplanim')) return;
  const p = new URLSearchParams();
  if (progCode) p.set('prog', progCode);
  if (progCode && planVersionId) p.set('pv', String(planVersionId));
  if (termSlug && termSlug !== state.index?.currentSlug) p.set('term', termSlug);
  if (filters.open) p.set('fopen', '1');
  if (filters.cap) p.set('fcap', '1');
  const sems = [...filters.semesters];
  if (sems.length) p.set('fsems', sems.join(','));
  const types = [...filters.types];
  if (types.length) p.set('ftypes', types.join(','));
  const qs = p.toString();
  history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + '#dersplanim');
}

// -- çizim --

function renderAll() {
  if (!plan) return;
  const sems = plan.semesters
    .map((s, i) => ({ s, i }))
    .filter(({ i }) => !filters.semesters.size || filters.semesters.has(String(i)));

  renderSummary(sems.map((x) => x.s));
  renderSemesterFilter();
  renderRecommendSemesterOptions();

  let openCount = 0, closedCount = 0, slotOpen = 0, slotCount = 0, shown = 0;

  const root = $('#dp-semesters');
  const historyCodes = [];
  const semAvgs = semesterAverages();
  const frag = document.createDocumentFragment();
  let any = false;

  for (const { s, i } of sems) {
    const load = semesterLoad(s);
    const avg = semAvgs[i];
    const sem = document.createElement('details');
    sem.className = 'dp-sem';
    sem.dataset.si = i;
    // Kullanıcının kapattığı yarıyıllar yeniden çizimde kapalı kalır.
    sem.open = !closedSems.has(String(i));
    const head = document.createElement('summary');
    head.className = 'dp-sem-head';
    head.insertAdjacentHTML('beforeend', '<svg class="dp-sem-chev" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m9 6 6 6-6 6"/></svg>');
    const t = document.createElement('span');
    t.className = 'dp-sem-title';
    t.textContent = s.title;
    head.appendChild(t);
    const loadEl = document.createElement('span');
    loadEl.className = 'dp-load';
    head.appendChild(loadEl);
    if (avg != null) {
      const avgEl = document.createElement('span');
      avgEl.className = 'dp-sem-avg';
      avgEl.title = I18N.t('planSemAvgTitle');
      avgEl.textContent = `${I18N.t('planAvgPrefix')} ${fmtTr2(avg)}`;
      head.appendChild(avgEl);
    }
    sem.appendChild(head);
    const semBefore = { open: openCount, slots: slotCount, shown };

    let hasRows = false;
    s.items.forEach((item, ii) => {
      const slotKey = `s${i}i${ii}`;
      if (item.course) {
        const c = item.course;
        const code = resolvedCourseCode(c, slotKey);
        if (filters.types.size && (!c.type || !filters.types.has(c.type))) return;
        const st = joinCourse(code, rows, historyFor(branchOf(code)));
        if (st.state === 'closed' && !histCache.has(branchOf(code))) historyCodes.push(code);
        if (filters.open && st.state !== 'open') return;
        if (filters.cap && !(st.state === 'open' && st.sections.some((sec) => sec.cap > sec.enr))) return;
        if (st.state === 'open') openCount++; else if (st.state === 'closed') closedCount++;
        shown++;
        sem.appendChild(courseRow(c, st, slotKey));
        hasRows = true;
      } else if (item.elective) {
        const e = item.elective;
        if (filters.types.size && !matchesElectiveType(e, filters.types)) return;
        const joined = joinElective(e, rows, historyFor(''));
        const open = joined.openCount;
        if (filters.open && !open) return;
        if (filters.cap && !(joined.options.some((o) => o.status.state === 'open' && o.status.sections.some((sec) => sec.cap > sec.enr)))) return;
        slotCount++;
        if (open) slotOpen++;
        shown++;
        sem.appendChild(electiveRow(joined, open, slotKey));
        hasRows = true;
      }
    });
    if (!hasRows) continue;
    const semSlots = slotCount - semBefore.slots;
    const semCourses = shown - semBefore.shown - semSlots;
    const semOpen = openCount - semBefore.open;
    loadEl.textContent = [
      tf('dpSemCourses', { n: semCourses }),
      fmtSemLoad(load),
      tf('dpSemOpen', { n: semOpen }),
      ...(semSlots ? [tf('dpSemElectives', { n: semSlots })] : []),
    ].join(' · ');
    any = true;
    frag.appendChild(sem);
  }

  if (any) renderCurriculum(root, frag);
  else {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = I18N.t('planNoMatchFilters');
    const emptyFrag = document.createDocumentFragment();
    emptyFrag.appendChild(p);
    renderCurriculum(root, emptyFrag, true);
  }

  // "Bu dönem planından N ders açık · M zorunlu · K seçmeli slot"
  $('#dp-result').innerHTML = planSummaryLine(openCount, closedCount, slotOpen, slotCount, shown);

  renderUnused();
  renderGPA();
  if (historyCodes.length) ensureHistoryFor(historyCodes);
}

// "Plana yerleşmeyen dersler": transkriptte olup hiçbir zorunlu derse ya da
// seçmeli yuvaya eşleşmeyenler (stored.transcript.unmatched — yalnız kod, ad,
// kredi, not, dönem). Kullanıcı sonradan bir yuvaya elle seçtiyse listeden düşer.
// Liste boşsa bölüm gizlenir. Tam DOM (textContent) — içe aktarılan JSON da güvenli.
function renderUnused() {
  const host = $('#dp-unused');
  if (!host) return;
  const list = Array.isArray(stored.transcript?.unmatched) ? stored.transcript.unmatched : [];
  const used = new Set();
  for (const pick of Object.values(stored.elective || {})) if (pick?.code) used.add(canonicalCode(pick.code));
  for (const [code, rec] of Object.entries(stored.grades || {})) if (rec?.grade) used.add(canonicalCode(code));
  const rows = list.filter((r) => r && typeof r.code === 'string' && r.code && !used.has(canonicalCode(r.code)));
  host.replaceChildren();
  host.hidden = !rows.length;
  if (!rows.length) return;
  const head = document.createElement('div');
  head.className = 'dp-unused-head';
  const h = document.createElement('h3');
  h.id = 'dp-unused-title';
  h.textContent = I18N.t('planUnusedTitle');
  const count = document.createElement('span');
  count.className = 'dp-unused-count';
  count.textContent = tf('planUnusedCount', { n: rows.length });
  head.append(h, count);
  const hint = document.createElement('p');
  hint.className = 'dp-unused-hint';
  hint.textContent = I18N.t('planUnusedHint');
  const ul = document.createElement('ul');
  ul.className = 'dp-unused-list';
  for (const r of rows) {
    const li = document.createElement('li');
    li.className = 'dp-unused-row';
    const code = document.createElement('span');
    code.className = 'dp-unused-code';
    code.setAttribute('translate', 'no');
    code.textContent = r.code;
    const name = document.createElement('span');
    name.className = 'dp-unused-name';
    name.textContent = typeof r.name === 'string' ? r.name : '';
    const credit = document.createElement('span');
    credit.className = 'dp-unused-credit';
    credit.textContent = `${trNum(Number(r.credits) || 0)} ${I18N.t('planCreditAbbr')}`;
    const grade = document.createElement('span');
    grade.className = 'dp-unused-grade';
    const g = typeof r.grade === 'string' ? r.grade : '';
    grade.textContent = g || '—';
    if (g) grade.dataset.grade = g;
    const tone = gradeTone(g);
    if (tone == null) grade.dataset.kind = 'x'; else grade.style.setProperty('--gp-w', `${tone}%`);
    const term = document.createElement('span');
    term.className = 'dp-unused-term';
    term.textContent = typeof r.term === 'string' ? r.term : '';
    li.append(code, name, credit, grade, term);
    ul.appendChild(li);
  }
  host.append(head, hint, ul);
}

function matchesElectiveType(e, types) {
  // Slot adındaki tür etiketini dene ("(ITB)", "ITB Elective"); bilinmiyorsa geç.
  const title = e.title || '';
  for (const t of types) {
    if (new RegExp(`\\b${t}\\b`, 'i').test(title)) return true;
  }
  return false;
}

// "2026-2027 Güz: 39 dersten 28'i açık · 8 seçmeli slotun 8'inde açık seçenek var"
function planSummaryLine(open, closed, slotOpen, slotCount, shown) {
  const term = state.index?.terms?.find((x) => x.slug === termSlug);
  const b = (n) => `<b class="num">${n}</b>`;
  const parts = [tf('dpSumCourses', { total: b(shown - slotCount), open: b(open) })];
  if (slotCount) parts.push(tf('dpSumSlots', { total: b(slotCount), open: b(slotOpen) }));
  if (closed) parts.push(`${closed} ${I18N.t('planSummaryClosedSuffix')}`);
  return `${term ? `${esc(term.label)}: ` : ''}${parts.join(' · ')}`;
}

// Bazı eski OBS müfredatlarında laboratuvar/yazım dersinin kodu boş. Transkript
// aktarımı bu slot için doğrulanmış kaynak kodunu saklar; diğer bütün derslerde
// müfredat kodu değişmeden kullanılır.
function resolvedCourseCode(course, slotKey) {
  return canonicalCode(course?.code) || canonicalCode((stored.requiredSlots || {})[slotKey]);
}

// Kodsuz plan kalemi için gösterim kodu: (1) bu dönemin şubelerinde adı
// birebir tutan tek kod, (2) "X Laboratory" ve hemen önceki kalem "X" ise
// önceki kodun L sonekli hali (FIZ 101E → FIZ 101EL). Bulunamazsa ''.
function guessCodeForSlot(slotKey, name) {
  const norm = (v) => String(v || '').toLocaleLowerCase('tr-TR').replace(/[^a-z0-9çğıöşü]+/g, ' ').trim();
  const key = norm(name);
  if (!key) return '';
  const byName = new Set();
  for (const r of rows || []) if (r && norm(r[2]) === key && r[1]) byName.add(canonicalCode(r[1]));
  if (byName.size === 1) return [...byName][0];
  const m = /^s(\d+)i(\d+)$/.exec(slotKey || '');
  if (!m || !plan) return '';
  const prev = plan.semesters?.[Number(m[1])]?.items?.[Number(m[2]) - 1]?.course;
  const prevCode = canonicalCode(prev?.code);
  const prevName = norm(prev?.name);
  if (prevCode && prevName && /(^| )lab(oratory)?( |$)/.test(key) && key.startsWith(prevName + ' ')) return prevCode + 'L';
  return '';
}

function resolvedPlan() {
  if (!plan || !Object.keys(stored.requiredSlots || {}).length) return plan;
  return {
    ...plan,
    semesters: plan.semesters.map((semester, si) => ({
      ...semester,
      items: semester.items.map((item, ii) => {
        if (!item.course || canonicalCode(item.course.code)) return item;
        const code = resolvedCourseCode(item.course, `s${si}i${ii}`);
        return code ? { ...item, course: { ...item.course, code } } : item;
      }),
    })),
  };
}

// Ders satırı (maket: DersPlanim.dc.html · .crow): kod | ad | tür | kredi·AKTS |
// bu dönem durumu | not (+ tekrar işareti). Açık derste durum metni şube
// listesini satırın altında açan düğmedir. Tam DOM (createElement + textContent).
function courseRow(c, st, slotKey) {
  const code = resolvedCourseCode(c, slotKey);
  const rec = (stored.grades || {})[code] || {};

  const card = document.createElement('div');
  card.className = 'dp-course';
  // Planda göster (mezuniyet kartı / tekrar listesi) hedefi.
  card.dataset.slotKey = slotKey;
  if (code) card.dataset.planCode = code;

  const row = document.createElement('div');
  row.className = 'dp-row';

  // 1) kod: detay düğmesi (kodu olmayan laboratuvar kalemlerinde nokta)
  // OBS planı bazı laboratuvar/dil kalemlerini kodsuz verir; yalnız gösterim
  // için koddan tahmin edilir (not anahtarı değişmez).
  const shownCode = code || guessCodeForSlot(slotKey, c?.name);
  let codeEl;
  if (shownCode) {
    codeEl = document.createElement('button');
    codeEl.type = 'button';
    codeEl.dataset.act = 'detail';
    codeEl.dataset.code = shownCode;
    codeEl.title = code ? I18N.t('prgMenuDetail') : `${I18N.t('dpNoCodeInPlan')} · ${I18N.t('prgMenuDetail')}`;
  } else {
    codeEl = document.createElement('span');
    codeEl.title = I18N.t('dpNoCodeInPlan');
  }
  codeEl.className = 'dp-code';
  codeEl.setAttribute('translate', 'no');
  codeEl.textContent = shownCode || '·';
  row.appendChild(codeEl);

  // 2) ad
  const title = document.createElement('span');
  title.className = 'dp-title';
  const name = document.createElement('span');
  name.className = 'dp-name';
  name.textContent = c.name;
  title.appendChild(name);
  row.appendChild(title);

  // 3) tür etiketi
  const ty = document.createElement('span');
  ty.className = 'dp-ty';
  ty.textContent = c.type || '';
  if (c.type) ty.title = I18N.t('dpCourseType');
  row.appendChild(ty);

  // 4) kredi · AKTS
  const credit = document.createElement('span');
  credit.className = 'dp-credit';
  const cr = Number(c.credits) || 0;
  credit.textContent = `${cr ? `${creditBadge(c)} ${I18N.t('planCreditAbbr')}` : I18N.t('dpNoCredit')} · ${trNum(c.ects ?? 0)} ${I18N.t('planEctsAbbr')}`;
  credit.title = `${trNum(c.credits ?? 0)} ${I18N.t('planCreditUnit')} · ${trNum(c.ects ?? 0)} ${I18N.t('planEctsAbbr')}`;
  row.appendChild(credit);

  // 5) bu dönem durumu
  if (st.state === 'open') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dp-sec-btn open';
    btn.dataset.act = 'dp-sec';
    btn.setAttribute('aria-expanded', 'false');
    const free = st.sections.reduce((s, x) => s + Math.max(0, (x.cap || 0) - (x.enr || 0)), 0);
    const full = st.sections.filter((x) => (x.cap || 0) > 0 && (x.enr || 0) >= x.cap).length;
    const totalCap = st.sections.reduce((s, x) => s + (x.cap || 0), 0);
    btn.title = `${st.sections.length} ${I18N.t('prgSube')} · ${I18N.t('planTotalCapacity')} ${trNum(totalCap)}`;
    btn.append(`${st.sections.length} ${I18N.t('prgSube')} · ${trNum(free)} ${I18N.t('dpSeatsWord')}`);
    if (full) {
      btn.append(' · ');
      const f = document.createElement('span');
      f.className = 'dp-full-count';
      f.textContent = `${full} ${I18N.t('planFullBadge')}`;
      btn.appendChild(f);
    }
    row.appendChild(btn);
  } else {
    const span = document.createElement('span');
    span.className = 'dp-sec-btn closed';
    span.textContent = st.state === 'closed'
      ? `${I18N.t('planNotOpenThisTerm')} · ${I18N.t('planLastOffered')} ${termLabel(st.lastTerm)}`
      : (code ? I18N.t('planNoData') : I18N.t('dpNoCodeInPlan'));
    row.appendChild(span);
  }

  // 6) not + tekrar işareti (GANO'ya etkisiz)
  const gradeCell = document.createElement('span');
  gradeCell.className = 'dp-grade-cell';
  const rep = document.createElement('button');
  rep.type = 'button';
  rep.className = 'dp-repeat-btn' + (rec.repeat ? ' on' : '');
  rep.dataset.act = 'dp-repeat';
  rep.dataset.gcode = code;
  rep.setAttribute('aria-pressed', rec.repeat ? 'true' : 'false');
  rep.setAttribute('aria-label', `${code || c.name} ${I18N.t('planColRepeat')}`);
  rep.title = rec.prev
    ? `${I18N.t('planMarkedRepeatPrev')} ${rec.prev}`
    : I18N.t('planMarkRepeat');
  rep.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 1 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 23-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';
  const wrap = document.createElement('span');
  wrap.className = 'dp-grade-wrap';
  wrap.innerHTML = gradeControlHTML(rec.grade || '', code);
  if (rec.grade) wrap.appendChild(makeClearBtn());
  gradeCell.append(rep, wrap);
  row.appendChild(gradeCell);

  card.appendChild(row);

  // şube bölümü — satırın altında, varsayılan kapalı
  const secWrap = document.createElement('div');
  secWrap.className = 'dp-secslot';
  secWrap.hidden = true;
  if (st.state === 'open') secWrap.appendChild(renderSections(st.sections));
  card.appendChild(secWrap);

  return card;
}

// Varsayılan görünür şube grubu sayısı; fazlası "N şube daha göster" arkasında.
const SECTION_SHOW = 3;

// Şubeleri çizer: aynı zaman/kontenjanlıları gruplar, varsayılan 3 grup + "daha
// göster". DOM node döndürür — HTML string yolu tamamen bırakıldı (CRN hücresi
// textContent ile kurulur; ham "<span>" ekranda metin olarak görünmez).
function renderSections(sections) {
  const groups = groupSections(sections);
  const hasInstr = groups.some((g) => g.instructor);
  const shown = groups.slice(0, SECTION_SHOW);
  const rest = groups.slice(SECTION_SHOW);
  const restCount = rest.reduce((s, g) => s + g.count, 0);
  const wrap = document.createElement('div');
  wrap.className = `dp-sections ${hasInstr ? 'has-instr' : 'no-instr'}`;
  for (const g of shown) wrap.appendChild(sectionGroupRow(g, hasInstr));
  if (restCount > 0) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'dp-more';
    more.dataset.act = 'dp-more';
    more.setAttribute('aria-expanded', 'false');
    more.dataset.count = String(restCount);
    more.textContent = `${restCount} ${I18N.t('prgSube')} ${I18N.t('planShowMore')}`;
    wrap.appendChild(more);
    const moreWrap = document.createElement('div');
    moreWrap.className = 'dp-more-wrap';
    moreWrap.hidden = true;
    for (const g of rest) moreWrap.appendChild(sectionGroupRow(g, hasInstr));
    wrap.appendChild(moreWrap);
  }
  return wrap;
}

// Tek şube grubu satırı: CRN aralığı · (hoca) · gün/saat · şube başına doluluk.
// Toplu kontenjan tek sayı olarak basılmaz; her satır kendi kontenjanını gösterir.
function sectionGroupRow(g, hasInstr) {
  const row = document.createElement('div');
  row.className = 'dp-section';
  // CRN hücresi: aralık etiketi + (varsa) şube sayısı rozeti. title tooltip'te
  // ilk 8 CRN + fazlası; hepsi textContent — esc/innerHTML gerekmez.
  const crn = document.createElement('span');
  crn.className = 'dp-crn';
  crn.title = g.crns.slice(0, 8).join(', ') + (g.crns.length > 8 ? ` … +${g.crns.length - 8}` : '');
  const range = document.createElement('span');
  range.textContent = g.label;
  crn.appendChild(range);
  if (g.count > 1) {
    crn.append(' ');
    const badge = document.createElement('span');
    badge.className = 'dp-crn-count';
    badge.textContent = `${g.count} ${I18N.t('prgSube')}`;
    crn.appendChild(badge);
  }
  row.appendChild(crn);
  // hasInstr (bu derste hoca kolonu çiziliyorsa) grubun hocası yoksa boş hücre
  // konur — aksi halde ızgaradaki kolonlar satırlar arasında kayar.
  if (hasInstr) {
    const instr = document.createElement('span');
    instr.className = 'dp-instr';
    if (g.instructor) instr.textContent = g.instructor;
    row.appendChild(instr);
  }
  const when = document.createElement('span');
  when.className = 'dp-when';
  when.textContent = g.when || I18N.t('planNoTimeInfo');
  row.appendChild(when);
  const fill = document.createElement('span');
  fill.className = 'dp-fill';
  if (g.cap > 0) {
    fill.innerHTML = quotaDisplay(g.cap, g.enr);
    if (g.enr >= g.cap) {
      fill.append(' ');
      const full = document.createElement('span');
      full.className = 'dp-full quota-fosfor-only';
      full.textContent = I18N.t('planFullBadge');
      fill.appendChild(full);
    }
  } else {
    fill.textContent = I18N.t('planNoCapacityInfo');
  }
  row.appendChild(fill);
  const actions = document.createElement('span');
  actions.className = 'dp-actions';
  const det = document.createElement('button');
  det.type = 'button';
  det.dataset.act = 'detail';
  det.dataset.code = g.code;
  det.textContent = I18N.t('prgMenuDetail');
  actions.appendChild(det);
  const add = document.createElement('button');
  add.type = 'button';
  add.dataset.act = 'add';
  add.dataset.branch = g.branch;
  add.dataset.crn = g.crns[0];
  add.title = `${g.crns[0]} ${I18N.t('planAddSectionTitle')}`;
  add.textContent = I18N.t('detailAddProg');
  actions.appendChild(add);
  row.appendChild(actions);
  return row;
}

// Seçmeli slot (maket: .elec): elmas | slot adı + "3 kredi · 9 seçenek, 6 tanesi
// bu dönem açık" | ders seç → not | "Havuzu aç". DOM node.
function electiveRow(e, open, slotKey) {
  const total = e.options ? e.options.length : 0;
  const pick = (stored.elective || {})[slotKey] || null;
  const el = document.createElement('div');
  el.className = `dp-elective dp-course${total > 6 ? ' dp-elective-large' : ''}`;
  el.dataset.slotKey = slotKey;
  if (pick?.code) el.dataset.planCode = pick.code;
  const row = document.createElement('div');
  row.className = 'dp-row';

  const dia = document.createElement('span');
  dia.className = 'dp-dia';
  dia.setAttribute('aria-hidden', 'true');
  row.appendChild(dia);

  const title = document.createElement('span');
  title.className = 'dp-title dp-elective-title';
  const name = document.createElement('b');
  name.className = 'dp-elective-name';
  name.textContent = e.title || I18N.t('planElectiveDefaultTitle');
  const meta = document.createElement('small');
  meta.className = 'dp-elective-meta';
  const credits = parseRange(e.credits, [0])[0];
  meta.textContent = tf('dpElectiveMeta', { credits: trNum(credits), total, open });
  title.append(name, meta);
  row.appendChild(title);

  const notCell = document.createElement('div');
  notCell.className = 'dp-elective-inputs';
  notCell.innerHTML = electiveControls(slotKey, e, pick);
  row.appendChild(notCell);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dp-pool-btn btn-ghost';
  btn.dataset.act = 'pool';
  if (e.title) btn.dataset.title = e.title;
  btn.textContent = I18N.t('dpOpenPool');
  btn.title = open
    ? (I18N.lang === 'en' ? `${open} of ${total} alternatives open · ${I18N.t('planOpenPool')}` : `${total} alternatiften ${open} tanesi açık · ${I18N.t('planOpenPool')}`)
    : `${I18N.t('planNotOpenThisTerm')} · ${I18N.t('planOpenPool')}`;
  row.appendChild(btn);

  el.appendChild(row);
  return el;
}

function fmtSemLoad(load) {
  const k = typeof load.credits === 'object' ? `${trNum(load.credits.min)}–${trNum(load.credits.max)}` : trNum(load.credits);
  const e = typeof load.ects === 'object' ? `${trNum(load.ects.min)}–${trNum(load.ects.max)}` : trNum(load.ects);
  return `${k} ${I18N.t('planCreditAbbr')} · ${e} ${I18N.t('planEctsAbbr')}`;
}

// -- özet şeridi --

// Plan toplamları. Sayfa altı değeri 0/çözülemezse (önlisans AKTS gibi) kalemlerden
// toplanır ve "hesaplandı" işareti konur — sıfır göstermek veri yokluğunu "sıfır AKTS"
// iddiasına çevirir. Kaynak kazıyıcı totalEctsComputed da yazabilir; eski dosyalarda
// toplam 0 ise burada yine hesaplanır.
function planTotal() {
  let cSum = 0, eSum = 0;
  for (const sem of (plan?.semesters || [])) {
    for (const it of sem.items) {
      if (it.course) { cSum += it.course.credits || 0; eSum += it.course.ects || 0; }
      else if (it.elective) {
        cSum += parseRange(it.elective.credits, [0])[0] || 0;
        eSum += (it.elective.ects && it.elective.ects[0]) || 0;
      }
    }
  }
  const c = num(plan?.totalCredits);
  const e = num(plan?.totalEcts);
  return {
    credits: c > 0 ? c : cSum,
    ects: e > 0 ? e : eSum,
    creditsComputed: plan?.totalCreditsComputed === true || !(c > 0),
    ectsComputed: plan?.totalEctsComputed === true || !(e > 0),
  };
}

function renderSummary(sems) {
  const el = $('#dp-summary');
  if (!el) return;
  const tot = planTotal();
  const total = `${trNum(tot.credits)} ${I18N.t('planCreditsFull')} · ${trNum(tot.ects)} ${I18N.t('planEctsAbbr')}`;
  const computed = (tot.creditsComputed || tot.ectsComputed) ? I18N.t('planComputedSuffix') : '';
  const load = sems.length === 1
    ? `${I18N.t('planSelectedSemesterLoad')} ${fmtSemLoad(semesterLoad(sems[0]))}`
    : sems.length > 1 ? `${sems.length} ${I18N.t('planSemesterUnit')}` : I18N.t('planWholePlan');
  const label = plan.planLabel || plan.programName || progCode;
  const remain = remainingRequired();
  const sep = '<span class="dp-dot" aria-hidden="true"> · </span>';
  const parts = [
    `<b class="dp-plan-name">${esc(label)}</b>`,
    `<span class="num">${esc(total)}</span>${computed ? ` <small>${esc(computed.trim())}</small>` : ''}`,
  ];
  if (sems.length === 1) parts.push(`<span>${esc(load)}</span>`);
  if (remain > 0 && !hasAnyGrade()) parts.push(`<span>${esc(I18N.t('planRemainingLabel'))} <span class="num">${remain}</span> ${esc(I18N.t('planRequiredCoursesUnit'))}</span>`);
  if (plan.sourceUrl && /^https:\/\/obs\.itu\.edu\.tr\//.test(plan.sourceUrl)) {
    parts.push(`<a href="${esc(plan.sourceUrl)}" target="_blank" rel="noopener">${esc(I18N.t('dpOpenObsPlan'))}</a>`);
  }
  el.innerHTML = `<p class="dp-planline-text"><span class="sr-only">${esc(plan.programName || progCode)}: </span>${parts.join(sep)}</p>
    <button type="button" class="btn-ghost dp-transcript-open dp-btn-sm">${esc(I18N.t('dpImportTranscript'))}</button>`;
}

function num(s) {
  const n = parseFloat(String(s || '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

// Notu girilmemiş (henüz alınmamış) zorunlu ders sayısı — "kalan zorunlu dersler".
function remainingRequired() {
  if (!plan) return 0;
  const graded = new Set(allEntries().filter((e) => e.grade).map((e) => e.code));
  let n = 0;
  for (const [si, sem] of plan.semesters.entries()) {
    for (const [ii, item] of sem.items.entries()) {
      const code = item.course ? resolvedCourseCode(item.course, `s${si}i${ii}`) : '';
      if (item.course && item.course.required === 'Z' && !graded.has(code)) n++;
    }
  }
  return n;
}

// -- GANO hesapları (Faz: Ders Planım not girişi) --

function allEntries() {
  return buildEntries(resolvedPlan(), stored, catalogMap);
}

// Yarıyıl ortalamaları: her yarıyılın kendi Σ(katsayı×kredi)/Σ(kredi).
function semesterAverages() {
  if (!plan) return [];
  const entries = allEntries();
  let idx = 0;
  return plan.semesters.map((sem) => {
    const slice = entries.slice(idx, idx + sem.items.length);
    idx += sem.items.length;
    return calcGPA(slice);
  });
}

// Mevcut GANO + kredi. transfer (yatay geçiş) varsa başlangıç ağırlığı olarak
// katılır; boş bırakılırsa yok sayılır. Transkript aktarıldıysa girdiler
// OBS'nin saydığı denemelerdir (plana eşleşmeyenler dahil, bkz. gpaEntries).
// Aktarılan hali hiç değişmediyse belgede yazan OBS GANO'su gösterilir.
// source: 'plan' · 'transcript' · 'edited' (etiket seçimi için).
function currentState() {
  const { entries, source, officialGpa } = gpaEntries(resolvedPlan(), stored, catalogMap);
  const base = stored.transfer;
  const baseCredits = Number(base?.credits) || 0;
  const baseGpa = Number(base?.gpa);
  const hasBase = baseCredits > 0 && !isNaN(baseGpa);
  let num = hasBase ? baseCredits * baseGpa : 0;
  let den = hasBase ? baseCredits : 0;
  for (const e of entries) {
    const pts = (e.grade == null || e.grade === '') ? undefined : GRADE_POINTS[e.grade];
    if (pts === undefined) continue;
    const cr = Number(e.credits) || 0;
    num += pts * cr;
    den += cr;
  }
  const computed = den === 0 ? null : num / den;
  if (source === 'transcript' && !hasBase && officialGpa != null && computed != null) {
    return { gpa: officialGpa, credits: den, computed, source, ref: null };
  }
  // Karşılaştırma tabanı (GANO kartındaki fark satırı): transkriptteki resmî
  // OBS GANO'su; o yoksa elle girilen "şu anki GANO" (devir).
  const ref = officialGpa != null ? { gpa: officialGpa, kind: 'obs' }
    : hasBase ? { gpa: baseGpa, kind: 'current' } : null;
  return { gpa: computed, credits: den, computed, source: hasBase && source !== 'plan' ? 'edited' : source, ref };
}

function hasAnyGrade() {
  return allEntries().some((e) => e.grade) || Boolean(stored.transcript?.entries?.length);
}

// GANO değerinin altındaki kısa açıklama: neye göre hesaplandığını söyler.
function setGanoHint(source) {
  const hint = $('#dp-gano')?.nextElementSibling;
  if (!hint) return;
  hint.textContent = I18N.t(source === 'transcript' ? 'planBasedOnTranscript'
    : source === 'edited' ? 'planBasedOnTranscriptEdited' : 'planBasedOnGrades');
}

// Büyük GANO'nun altındaki fark satırı: "+0,12 OBS'e göre" / "−0,05 şu ana
// göre". Taban bilinmiyorsa (ya da gösterilen değer zaten resmî GANO ise)
// gizlenir. İşaret ve ok, rengin yanında ikinci göstergedir. Fark ekrandaki
// iki ondalıklı değerler üzerinden hesaplanır.
function renderGanoDelta(st) {
  const el = $('#dp-gano-delta');
  if (!el) return;
  if (!st || st.gpa == null || !st.ref || !Number.isFinite(st.ref.gpa)) { el.hidden = true; return; }
  const r2 = (v) => Math.round(v * 100) / 100;
  const d = r2(st.gpa) - r2(st.ref.gpa);
  const dir = d > 0.0001 ? 'up' : d < -0.0001 ? 'down' : 'flat';
  const sign = dir === 'up' ? '+' : dir === 'down' ? '−' : '±';
  const arrow = dir === 'up' ? '▲ ' : dir === 'down' ? '▼ ' : '';
  const tail = st.ref.kind === 'obs' ? L("OBS GANO'suna göre", 'vs OBS CGPA') : L('şu ana göre', 'vs current');
  el.className = `dp-gano-delta is-${dir}`;
  el.innerHTML = `${arrow ? `<span aria-hidden="true">${arrow}</span>` : ''}<b>${sign}${fmtTr2(Math.abs(d))}</b> ${esc(tail)}`;
  el.title = `${L('Taban', 'Baseline')}: ${fmtTr2(st.ref.gpa)}`;
  el.hidden = false;
}

// GANO paneli: üç sabit hizalı kutu (etiket üstte, değer altta). Hiç not ve
// transfer yokken tek satır yeter; boş metrikler sıralanmaz.
function renderGPA() {
  const panel = $('#dp-grades');
  if (!panel) return;
  const hasGrades = hasAnyGrade();
  const hasTransfer = Boolean(stored.transfer && Number(stored.transfer.credits) > 0);
  const empty = !hasGrades && !hasTransfer;
  const emptyEl = $('#dp-grades-empty');
  const body = panel.querySelector('.dp-grades-body');
  const preview = $('#dp-grade-preview');
  if (emptyEl) emptyEl.hidden = !empty;
  // Metrikler ve devir alanları boşken de görünür (maket): değerler "yok" kalır.
  if (body) body.classList.remove('hidden');
  const t = stored.transfer || {};
  $('#dp-tcredits').value = t.credits ?? '';
  $('#dp-tgpa').value = t.gpa ?? '';
  renderTypeBars();
  if (empty) {
    const tot0 = planTotal();
    if ($('#dp-gano')) $('#dp-gano').textContent = I18N.t('planNone');
    setGanoHint('plan');
    renderGanoDelta(null);
    if ($('#dp-progress')) $('#dp-progress').textContent = `0/${trNum(tot0.credits)} ${I18N.t('planCreditsFull')}`;
    if ($('#dp-progress-sub')) $('#dp-progress-sub').textContent = '';
    if ($('#dp-target')) $('#dp-target').textContent = I18N.t('planEnterGradeFirstShort');
    if (preview) preview.textContent = I18N.t('planGpaPreviewEmpty');
    setTargetState(true);
    renderGrad(null);
    renderStanding(null);
    renderRetake(null);
    renderYatay();
    return;
  }

  const st = currentState();
  $('#dp-gano').textContent = st.gpa == null ? I18N.t('planNone') : fmtTr2(st.gpa);
  setGanoHint(st.source);
  renderGanoDelta(st);
  if (preview) preview.textContent = st.gpa == null
    ? `${trNum(st.credits)} ${I18N.t('planCreditsEnteredSuffix')}`
    : `${fmtTr2(st.gpa)} ${I18N.t('planGanoLabel')} · ${trNum(st.credits)} ${I18N.t('planCreditsFull')}`;
  const tot = planTotal();
  const p = progress(gpaEntries(resolvedPlan(), stored, catalogMap).entries, { credits: tot.credits, ects: tot.ects }, stored.transfer);
  $('#dp-progress').textContent = `${p.credits.done}/${p.credits.total} ${I18N.t('planCreditsFull')}`;
  const sub = $('#dp-progress-sub');
  if (sub) sub.textContent = tot.ects > 0 ? `${p.ects.done}/${p.ects.total} ${I18N.t('planEctsAbbr')}` : '';
  $('#dp-target').textContent = targetText(st, tot);
  setTargetState(st.gpa == null || st.credits === 0);
  const standing = isRegularUndergrad()
    ? academicStanding({ gpa: st.gpa, completedCredits: p.credits.done, lastTerm: lastTranscriptTerm() })
    : null;
  renderStanding(st.gpa == null ? null : { standing, credits: p.credits.done });
  renderGrad({ st, p, tot, standing });
  renderRetake(st);
  renderYatay();
}

// -- Mezuniyete ne kaldı · akademik durum · tekrar önerisi --
// Hepsi girilen/aktarılan notlardan, tarayıcıda hesaplanır. Saf mantık
// grades.js (academicStanding, retakeCandidates) ve planstore.js
// (remainingPlan, estimateGraduation) içindedir; burada yalnızca çizim var.

// Akademik durum kuralları yalnızca İTÜ Lisans Eğitim ve Öğretim
// Yönetmeliği'ne tabi programlar için hesaplanır. Denizcilik Fakültesi ve
// önlisans ayrı yönetmeliktedir (kuralları burada doğrulanmadı) → yalnız not;
// lisansüstü programlarda gözetim/onur yoktur → gizli.
function standingScope() {
  const level = normalizeProgramLevel(plan?.level, progCode);
  if (level === 'YL' || level === 'DR') return 'none';
  if (level !== 'LS' || /denizcilik/i.test(plan?.faculty || '')) return 'other';
  return 'ls';
}

function isRegularUndergrad() {
  return standingScope() === 'ls';
}

// Transkriptin son normal yarıyıl özeti (onur değerlendirmesi). Eski
// aktarımlarda dönem özeti yoksa null — o zaman yalnız GANO uzaklığı gösterilir.
function lastTranscriptTerm() {
  const last = transcriptTerms(stored)?.last;
  if (!last || last.gpa == null) return null;
  return { term: termName(termSlugFromLabel(last.term)) || last.term, gpa: last.gpa, passedCredits: last.passedCredits, hasFail: last.hasFail };
}

// "2027-2028-bahar" → "2027-2028 Bahar" / "2027-2028 Spring".
function termName(slug) {
  const m = /^(\d{4})-(\d{4})-(guz|bahar|yaz)$/.exec(String(slug || ''));
  if (!m) return '';
  const season = { guz: L('Güz', 'Fall'), bahar: L('Bahar', 'Spring'), yaz: L('Yaz', 'Summer') }[m[3]];
  return `${m[1]}-${m[2]} ${season}`;
}

// Kalan derslerin alınabileceği ilk dönem: sürmekte olan dönem. Transkriptin
// son dönemi zaten bu dönemse (notları çıkmış) bir sonraki normal dönem.
function gradStartSlug() {
  const cur = state.index?.currentSlug || termSlug || '';
  const lastAny = transcriptTerms(stored)?.lastAny;
  if (lastAny && termSlugFromLabel(lastAny.term) === cur) return nextRegularTerm(cur);
  return cur;
}

function jumpAttrs(code, slot) {
  return `data-jump="1"${code ? ` data-jump-code="${esc(code)}"` : ''}${slot ? ` data-jump-slot="${esc(slot)}"` : ''} title="${esc(I18N.t('dpJumpTitle'))}"`;
}

function renderGrad(ctx) {
  const box = $('#dp-grad');
  if (!box) return;
  if (!ctx || !plan) { box.hidden = true; box.innerHTML = ''; return; }
  const { p, tot, standing } = ctx;
  const rplan = resolvedPlan();
  const counted = gpaEntries(rplan, stored, catalogMap).entries;
  const passed = new Set(counted.filter((e) => isPassingGrade(e.grade)).map((e) => e.code));
  const rem = remainingPlan(rplan, allEntries(), passed);
  const remCredits = Math.max(0, tot.credits - p.credits.done);
  const remEcts = tot.ects > 0 ? Math.max(0, tot.ects - p.ects.done) : null;
  const semCount = plan.semesters.length || 1;
  let load = tot.credits / semCount;
  const official = officialStanding(stored);
  const onWatch = official && isRegularUndergrad() ? official.status === 'Gözetim Listesi' : Boolean(standing?.watch?.on);
  if (onWatch) load = Math.min(load, STANDING.watchMaxCredits);
  const est = estimateGraduation({ remainingCredits: remCredits, normalLoad: load, startSlug: gradStartSlug() });
  const slotCount = rem.electives.reduce((n, g) => n + g.slots.length, 0);
  const slotCredits = rem.electives.reduce((n, g) => n + g.credits, 0);
  const done = remCredits <= 0 && !rem.required.length && !slotCount;
  // Lisansüstü programlarda zorunlu staj yoktur: staj satırı gizli.
  const staj = standingScope() === 'none' ? null : internshipSummary(stored);

  const stat = (label, value, sub = '') => `<div class="dp-grad-stat"><dt>${esc(label)}</dt><dd><b class="num">${value}</b>${sub ? `<small>${sub}</small>` : ''}</dd></div>`;
  const stats = [
    stat(I18N.t('dpGradCredits'), esc(trNum(remCredits)), esc(tf('dpGradOf', { total: trNum(tot.credits) }))),
  ];
  if (remEcts != null) stats.push(stat(I18N.t('dpGradEcts'), esc(trNum(remEcts)), esc(tf('dpGradOf', { total: trNum(tot.ects) }))));
  stats.push(stat(I18N.t('dpGradRequired'), String(rem.required.length)));
  if (staj) {
    const sub = `${I18N.t('dpStajUnit')} · ${staj.complete ? I18N.t('dpStajDoneSub') : tf('dpStajLeftSub', { n: trNum(staj.remaining) })}`;
    stats.push(`<div class="dp-grad-stat dp-grad-staj${staj.complete ? ' is-done' : ''}"><dt>${esc(I18N.t('dpStajLabel'))}</dt><dd><b class="num">${esc(`${trNum(staj.done)} / ${trNum(staj.required)}`)}</b><small>${esc(sub)}</small></dd></div>`);
  }
  if (!done && est && est.semesters > 0) {
    const sub = [tf('dpGradEstimateSub', { n: est.semesters, load: trNum(Math.round(load * 10) / 10) })];
    if (onWatch) sub.push(I18N.t('dpGradEstimateWatch'));
    if (staj && !staj.complete) sub.push(tf('dpGradEstimateStaj', { n: trNum(staj.remaining) }));
    stats.push(`<div class="dp-grad-stat dp-grad-est"><dt>${esc(I18N.t('dpGradEstimate'))}</dt><dd><b>${esc(termName(est.slug) || '·')}</b><small>${esc(sub.join(' · '))}</small></dd></div>`);
  }

  const semShort = (si) => tf('dpGradSemShort', { n: si + 1 });
  const reqList = rem.required.length ? `<details class="dp-grad-more">
      <summary>${esc(tf('dpGradRequiredList', { n: rem.required.length }))}</summary>
      <ul class="dp-grad-list">${rem.required.map((r) => `<li><button type="button" class="dp-jump" ${jumpAttrs(r.code, r.slot)}>
        <span class="num dp-jump-code" translate="no">${esc(r.code || '·')}</span><span class="dp-jump-name">${esc(r.name)}</span>
        <span class="num dp-jump-meta">${esc(`${trNum(r.credits)} ${I18N.t('planCreditAbbr')} · ${semShort(r.semester)}`)}</span></button></li>`).join('')}</ul>
    </details>` : '';
  const elList = slotCount ? `<details class="dp-grad-more">
      <summary>${esc(tf('dpGradElectiveList', { n: slotCount, credits: trNum(slotCredits) }))}</summary>
      ${rem.electives.map((g) => `<div class="dp-grad-group">
        <h4>${esc(I18N.t(`dpGradGroup${g.group === 'other' ? 'Other' : g.group}`))} <span class="num">${g.slots.length} · ${esc(trNum(g.credits))} ${esc(I18N.t('planCreditAbbr'))}</span></h4>
        <ul class="dp-grad-list">${g.slots.map((s) => `<li><button type="button" class="dp-jump" ${jumpAttrs('', s.slot)}>
          <span class="dp-jump-name">${esc(s.title || I18N.t('planElectiveDefaultTitle'))}</span>
          <span class="num dp-jump-meta">${esc(`${trNum(s.credits)} ${I18N.t('planCreditAbbr')} · ${semShort(s.semester)}`)}</span></button></li>`).join('')}</ul>
      </div>`).join('')}
    </details>` : '';
  const gpaLow = ctx.st?.gpa != null && isRegularUndergrad() && ctx.st.gpa < STANDING.graduationGpa
    ? `<p class="dp-grad-warn">${esc(I18N.t('dpGradGpaLow'))}</p>` : '';

  const remSummary = done
    ? I18N.t('dpGradDone')
    : `${trNum(remCredits)} ${I18N.t('planCreditAbbr')} · ${rem.required.length} ${I18N.t('dpGradRequired').toLocaleLowerCase(I18N.lang === 'en' ? 'en' : 'tr')}`;

  box.innerHTML = `<details class="dp-rem-details"${gradOpen ? ' open' : ''}>
    <summary class="dp-rem-sum"><span class="dp-grad-head" style="margin:0"><h3 id="dp-grad-h">${esc(I18N.t('dpGradTitle'))}</h3><small>${esc(I18N.t('dpGradBasis'))}</small></span><span class="dp-rem-meta num">${esc(remSummary)}</span></summary>
    <div class="dp-rem-body">
      <dl class="dp-grad-stats">${stats.join('')}</dl>
      ${done && staj && !staj.complete ? `<p class="dp-grad-warn">${esc(tf('dpGradDoneStaj', { n: trNum(staj.remaining) }))}</p>`
      : done ? `<p class="dp-grad-done">${esc(I18N.t('dpGradDone'))}</p>` : ''}
      ${gpaLow}
      ${reqList || elList || staj ? `<div class="dp-grad-lists">${reqList}${elList}${staj ? stajDetailsHTML(staj) : ''}</div>` : ''}
      ${done ? '' : `<p class="dp-hint dp-grad-note">${esc(I18N.t('dpGradNote'))}</p>`}
    </div>
  </details>`;
  box.hidden = false;
}

// -- Staj (Mezuniyete ne kaldı kartının içinde) --
// Kurum adı hiç saklanmaz; yalnız süre, tarih ve muafiyet (planstore.js · INTERNSHIP).
let gradOpen = true;
let stajOpen = false;

function stajDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

function stajDetailsHTML(staj) {
  const n = staj.list.length;
  const items = staj.list.map((x, i) => {
    const dates = x.start || x.end ? `${stajDate(x.start) || '?'} - ${stajDate(x.end) || '?'}` : '';
    const days = tf('dpStajDays', { n: trNum(x.days) });
    const label = tf('dpStajRemoveAria', { days: trNum(x.days) });
    const tags = `${x.exempt ? `<span class="dp-staj-tag">${esc(I18N.t('dpStajExempt'))}</span>` : ''}<span class="dp-staj-src">${esc(I18N.t(x.source === 'transcript' ? 'dpStajFromTranscript' : 'dpStajManual'))}</span>`;
    return `<li class="dp-staj-item"><span class="dp-staj-main"><b class="num">${esc(days)}</b>${dates ? `<span class="num dp-staj-dates">${esc(dates)}</span>` : ''}${tags}</span>
      <button type="button" class="dp-staj-del" data-staj-del="${i}" aria-label="${esc(label)}" title="${esc(label)}"><span aria-hidden="true">×</span></button></li>`;
  }).join('');
  return `<details class="dp-grad-more dp-staj" id="dp-staj"${stajOpen ? ' open' : ''}>
    <summary>${esc(n ? tf('dpStajList', { n }) : I18N.t('dpStajListEmpty'))}</summary>
    ${n ? `<ul class="dp-staj-list">${items}</ul>` : `<p class="dp-staj-empty">${esc(I18N.t('dpStajEmpty'))}</p>`}
    <form class="dp-staj-add" id="dp-staj-add" novalidate>
      <fieldset><legend>${esc(I18N.t('dpStajAddTitle'))}</legend>
        <label class="dp-staj-f"><span>${esc(I18N.t('dpStajAddDays'))}</span><input type="number" id="dp-staj-days" name="days" min="1" max="365" step="1" inputmode="numeric" placeholder="20" autocomplete="off" aria-describedby="dp-staj-err"></label>
        <label class="dp-staj-f"><span>${esc(I18N.t('dpStajAddStart'))}</span><input type="date" id="dp-staj-start" name="start"></label>
        <label class="dp-staj-f"><span>${esc(I18N.t('dpStajAddEnd'))}</span><input type="date" id="dp-staj-end" name="end"></label>
        <label class="dp-staj-check"><input type="checkbox" id="dp-staj-exempt" name="exempt"><span>${esc(I18N.t('dpStajAddExempt'))}</span></label>
        <button type="submit" class="dp-staj-addbtn">${esc(I18N.t('dpStajAdd'))}</button>
      </fieldset>
      <p class="dp-staj-err" id="dp-staj-err" role="alert" hidden>${esc(I18N.t('dpStajInvalid'))}</p>
    </form>
    <label class="dp-staj-req"><span>${esc(I18N.t('dpStajRequired'))}</span><input type="number" id="dp-staj-req" min="1" max="200" step="1" inputmode="numeric" value="${esc(String(staj.required))}" placeholder="${INTERNSHIP.defaultDays}" autocomplete="off"></label>
    <p class="dp-st-note dp-staj-note">${esc(I18N.t('dpStajRule'))} <a href="${esc(INTERNSHIP.source)}" target="_blank" rel="noopener">${esc(I18N.t('dpStajSource'))}</a></p>
  </details>`;
}

function rerenderStaj(focusSel) {
  stajOpen = true;
  renderGPA();
  if (focusSel) $(focusSel)?.focus();
}

function bindStaj() {
  const box = $('#dp-grad');
  if (!box) return;
  // toggle kabarmaz: yakalama evresinde dinlenir. Kart her çizimde yeniden
  // kurulduğu için açık/kapalı durumu burada tutulur.
  box.addEventListener('toggle', (ev) => {
    if (ev.target.id === 'dp-staj') stajOpen = ev.target.open;
    else if (ev.target.classList?.contains('dp-rem-details')) gradOpen = ev.target.open;
  }, true);
  box.addEventListener('submit', (ev) => {
    if (ev.target.id !== 'dp-staj-add') return;
    ev.preventDefault();
    if (!progCode) return;
    const daysEl = $('#dp-staj-days');
    const days = Number(String(daysEl.value || '').trim());
    const ok = Number.isInteger(days) && days >= 1 && days <= 365;
    daysEl.setAttribute('aria-invalid', String(!ok));
    daysEl.classList.toggle('dp-invalid', !ok);
    $('#dp-staj-err').hidden = ok;
    if (!ok) { daysEl.focus(); return; }
    stored = addInternship(stored, { days, start: $('#dp-staj-start').value, end: $('#dp-staj-end').value, exempt: $('#dp-staj-exempt').checked });
    saveStored(progCode, stored);
    rerenderStaj('#dp-staj-days');
  });
  box.addEventListener('click', (ev) => {
    const del = ev.target.closest('[data-staj-del]');
    if (!del || !progCode) return;
    const before = stored;
    stored = removeInternship(stored, Number(del.dataset.stajDel));
    saveStored(progCode, stored);
    rerenderStaj('#dp-staj-days');
    toast(I18N.t('dpStajRemoved'), {
      action: { label: I18N.t('progUndo'), fn: () => { stored = before; saveStored(progCode, stored); rerenderStaj(); } },
    });
  });
  box.addEventListener('change', (ev) => {
    if (ev.target.id !== 'dp-staj-req' || !progCode) return;
    stored = setInternshipRequired(stored, String(ev.target.value || '').trim());
    saveStored(progCode, stored);
    rerenderStaj('#dp-staj-req');
  });
}

// GANO kartındaki akademik durum satırları. Kırmızı yalnız gerçek gözetim
// uyarısında; onur bilgisi nötr.
function renderStanding(data) {
  const box = $('#dp-standing');
  if (!box) return;
  const scope = plan ? standingScope() : 'none';
  if (!data || scope === 'none') { box.hidden = true; box.innerHTML = ''; return; }
  if (scope === 'other' || !data.standing) {
    box.innerHTML = `<p class="dp-st-note">${esc(I18N.t('dpStOtherReg'))}</p>`;
    box.hidden = false;
    return;
  }
  const s = data.standing;
  const out = [`<p class="dp-st-class" title="${esc(I18N.t('dpStClassRule'))}">${esc(tf('dpStClass', { year: s.year, credits: trNum(data.credits) }))}</p>`];
  // Transkriptte OBS'nin yazdığı resmî durum varsa doğru kaynak odur; eşik
  // hesabı yalnız açıklama olarak gösterilir.
  const official = officialStanding(stored);
  const officialTerm = official ? (termName(termSlugFromLabel(official.term)) || official.term) : '';
  const officialWatch = official?.status === 'Gözetim Listesi';
  if (official && !officialWatch) {
    out.push(`<p class="dp-st-official">${esc(tf('dpStOfficial', { term: officialTerm, status: standingLabel(official.status) }))}</p>`);
  }
  if (officialWatch) {
    out.push(`<div class="dp-st-watch is-on"><b><span aria-hidden="true">! </span>${esc(tf('dpStWatchOfficial', { term: officialTerm }))}</b>
      <span>${esc(tf('dpStWatchOfficialSub', { gpa: fmtTr2(s.gpa), year: s.year, threshold: fmtTr2(s.watch.threshold) }))}</span></div>`);
  } else if (s.watch.on && !official) {
    out.push(`<div class="dp-st-watch is-on"><b><span aria-hidden="true">! </span>${esc(tf('dpStWatchOn', { threshold: fmtTr2(s.watch.threshold) }))}</b>
      <span>${esc(tf('dpStWatchOnSub', { gap: fmtTr2(s.watch.gap) }))}</span></div>`);
  } else if (s.watch.on) {
    // Resmî durum "İyi Durum" ama sonradan girilen notlarla eşik altı: uyarı amber.
    out.push(`<p class="dp-st-watch is-diverge">${esc(tf('dpStWatchDiverge', { threshold: fmtTr2(s.watch.threshold) }))}</p>`);
  } else {
    out.push(`<p class="dp-st-watch">${esc(tf('dpStWatchOk', { threshold: fmtTr2(s.watch.threshold), gap: fmtTr2(Math.abs(s.watch.gap)) }))}</p>`);
  }
  const honorItem = (label, at, away) => `<li class="${away <= 0 ? 'is-reached' : ''}"><span>${esc(label)} <span class="num">${fmtTr2(at)}</span></span>
    <b class="num">${esc(away <= 0 ? I18N.t('dpStAbove') : tf('dpStAway', { d: fmtTr2(away) }))}</b></li>`;
  out.push(`<ul class="dp-st-honor">${honorItem(I18N.t('dpStHonorLabel'), STANDING.honor, s.honor.toHonor)}${honorItem(I18N.t('dpStHighLabel'), STANDING.highHonor, s.honor.toHigh)}</ul>`);
  const t = s.honor.term;
  if (t) {
    const result = t.level === 'high' ? I18N.t('dpStTermHigh') : t.level === 'honor' ? I18N.t('dpStTermHonor')
      : t.reason === 'fail' ? I18N.t('dpStTermFail') : t.reason === 'credits' ? I18N.t('dpStTermCredits')
        : t.reason === 'gano' ? I18N.t('dpStTermGano') : I18N.t('dpStTermNone');
    out.push(`<p class="dp-st-term${t.level !== 'none' ? ' is-reached' : ''}">${esc(tf('dpStTermLine', { term: t.label, gpa: fmtTr2(t.gpa) }))} · <b>${esc(result)}</b></p>`);
  }
  out.push(`<p class="dp-st-note">${esc(I18N.t('dpStHonorRule'))} <a href="${esc(STANDING.source)}" target="_blank" rel="noopener">${esc(I18N.t('dpStSource'))}</a></p>`);
  box.innerHTML = out.join('');
  box.hidden = false;
}

// OBS durum adının arayüz karşılığı (TR olduğu gibi).
function standingLabel(status) {
  if (I18N.lang !== 'en') return status;
  return { 'İyi Durum': 'Good standing', 'Gözetim Listesi': 'Watch list', Onur: 'Honor', 'Yüksek Onur': 'High honor' }[status] || status;
}

// "Hangi dersi tekrar alsam": son notu düşük dersler, GANO kazancına göre.
function renderRetake(st) {
  const box = $('#dp-retake');
  if (!box) return;
  if (!st || !plan) { box.hidden = true; return; }
  const { entries } = gpaEntries(resolvedPlan(), stored, catalogMap);
  const low = entries.filter((e) => RETAKE_GRADES.includes(e.grade) && (Number(e.credits) || 0) > 0);
  if (!low.length) { box.hidden = true; return; }
  const list = retakeCandidates(entries, { target: retakeTarget, base: stored.transfer });
  const planCodes = new Set(allEntries().map((e) => e.code).filter(Boolean));
  const count = $('#dp-retake-count');
  if (count) count.textContent = tf('dpRetakeCount', { n: new Set(low.map((e) => e.code)).size });
  const sel = $('#dp-retake-target');
  if (sel && sel.value !== retakeTarget) sel.value = retakeTarget;
  const ol = $('#dp-retake-list');
  if (!list.length) {
    ol.innerHTML = `<li class="dp-retake-empty">${esc(I18N.t('dpRetakeNone'))}</li>`;
  } else {
    ol.innerHTML = list.map((c) => {
      const slot = c.key.startsWith('e:') ? c.key.slice(2) : c.slot;
      const code = c.key.startsWith('g:') ? c.key.slice(2) : c.code;
      const inPlan = Boolean(slot) || planCodes.has(code);
      const tone = gradeTone(c.grade);
      const aria = tf('dpRetakeRowAria', { code: c.code, grade: c.grade, target: retakeTarget, gain: fmtGain(c.gain) });
      const inner = `<span class="num dp-jump-code" translate="no">${esc(c.code)}</span>
        <span class="dp-retake-grades"><span class="dp-retake-chip num" data-grade="${esc(c.grade)}" style="--gp-w:${tone ?? 0}%">${esc(c.grade)}</span><span aria-hidden="true">→</span><span class="num">${esc(retakeTarget)}</span></span>
        <span class="num dp-jump-meta">${esc(`${trNum(c.credits)} ${I18N.t('planCreditAbbr')}`)}${inPlan ? '' : ` · ${esc(I18N.t('dpNotInPlan'))}`}</span>
        <b class="num dp-retake-gain">${esc(fmtGain(c.gain))}</b>`;
      return inPlan
        ? `<li><button type="button" class="dp-jump dp-retake-row" ${jumpAttrs(slot ? '' : code, slot)} aria-label="${esc(aria)}">${inner}</button></li>`
        : `<li><div class="dp-retake-row is-static" role="group" aria-label="${esc(aria)}">${inner}</div></li>`;
    }).join('');
  }
  box.hidden = false;
}

function findPlanRow(code, slot) {
  const root = $('#dp-semesters');
  if (!root) return null;
  if (slot) {
    const el = root.querySelector(`.dp-course[data-slot-key="${CSS.escape(slot)}"]`);
    if (el) return el;
  }
  if (!code) return null;
  return [...root.querySelectorAll('.dp-course[data-plan-code]')].find((el) => el.dataset.planCode === code) || null;
}

// Satırı planda gösterir: filtre gizliyorsa filtreler temizlenir, yarıyıl
// kapalıysa açılır, satır ortalanır ve kısa süre vurgulanır.
async function jumpToPlanItem(code, slot) {
  let el = findPlanRow(code, slot);
  if (!el && (filters.open || filters.cap || filters.semesters.size || filters.types.size)) {
    filters.open = false; filters.cap = false;
    filters.semesters.clear(); filters.types.clear();
    $('#dp-open').checked = false; $('#dp-cap').checked = false;
    renderTypeFilter(); updateFilterDisclosure();
    saveState();
    renderAll();
  }
  // Müfredat React adasında çizilir; güncelleme bir sonraki karede DOM'a düşer.
  for (let i = 0; i < 12 && !el; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    el = findPlanRow(code, slot);
  }
  if (!el) { toast(I18N.t('dpNotInPlan')); return; }
  const sem = el.closest('details.dp-sem');
  if (sem && !sem.open) sem.open = true;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  el.classList.remove('dp-flash');
  void el.offsetWidth;
  el.classList.add('dp-flash');
  setTimeout(() => el.classList.remove('dp-flash'), 2400);
  el.querySelector('.dp-gp-chip, .dp-epick, .dp-code')?.focus({ preventScroll: true });
}

// Hedef GANO alanı, mevcut GANO yokken sonuç üretemez — pasifleştir ve nedenini yaz.
function setTargetState(off) {
  const input = $('#dp-targetgpa');
  const hint = $('#dp-target-hint');
  if (!input) return;
  input.disabled = off;
  if (hint) hint.textContent = off ? I18N.t('planNoCurrentGpaHint') : '';
}

// -- yatay geçiş --
// MADDE 8 şartları: 3. yy AGNO≥2,50 + 30–59,99 kredi; 5. yy AGNO≥2,60 +
// 60–94,99 kredi. Tam değerlendirme puanı (MADDE 30(4)) burada hesaplanmıyor
// — YKS'nin 100'lük karşılığının resmî çevrim formülü yayımlı değil; bunu
// uydurmak yanlış bir kesinlik izlenimi verir. Yalnızca AGNO katkısı ve
// geçmiş taban/tavan gösterilir (bkz. panel içindeki not).
function eligibleSemesters(gpa, credits) {
  const out = [];
  if (gpa != null && gpa >= 2.5 && credits >= 30 && credits < 60) out.push(3);
  if (gpa != null && gpa >= 2.6 && credits >= 60 && credits < 95) out.push(5);
  return out;
}

const yatayCache = new Map(); // programCode -> Promise|sonuç|null

async function loadYatayRollup(code) {
  if (yatayCache.has(code)) return yatayCache.get(code);
  const promise = getJSON(`data/yatay/by-program/${code}.json`).catch(() => null);
  yatayCache.set(code, promise);
  const result = await promise;
  yatayCache.set(code, result);
  return result;
}

function yatayRow(r) {
  const dp = r.metric === 'degerlendirme';
  const fmt = (v) => v == null ? '·' : dp ? v.toFixed(5) : fmtTr2(v);
  return `<tr><td>${esc(r.term)}</td><td>${r.semester}. ${esc(I18N.t('planSemesterAbbr'))}</td>
    <td class="num">${r.quota ?? '·'}</td><td class="num">${r.placed}</td>
    <td class="num">${fmt(r.floor)}</td><td class="num">${fmt(r.ceiling)}</td></tr>`;
}

async function renderYatay() {
  const box = $('#dp-yatay-result');
  if (!box) return;
  const targetCode = $('#dp-yatay-prog')?.value || '';
  const st = currentState();
  const elig = eligibleSemesters(st.gpa, st.credits);

  let head = '';
  if (st.gpa == null) {
    head = `<p class="dp-recommend-note">${I18N.t('planEnterGradesFirst')}</p>`;
  } else if (!elig.length) {
    head = `<p class="dp-recommend-note">${tf('planTransferNotEligible', { credits: trNum(st.credits) })}</p>`;
  } else {
    const semList = I18N.lang === 'en' ? elig.join(', ') : elig.map((s) => `${s}.`).join(' ve ');
    head = `<p class="dp-recommend-note">${tf('planTransferEligible', { gpa: fmtTr2(st.gpa), credits: trNum(st.credits), semesters: semList })}</p>`;
  }

  if (!targetCode) {
    box.innerHTML = head + `<p class="empty">${I18N.t('planChooseTargetProgram')}</p>`;
    return;
  }

  box.innerHTML = head + `<p class="empty">${I18N.t('statLoading')}</p>`;
  const rollup = await loadYatayRollup(targetCode);
  if ($('#dp-yatay-prog')?.value !== targetCode) return; // seçim değişti, yanıt eski
  if (!rollup) {
    box.innerHTML = head + `<p class="empty">${I18N.t('planNoTransferDataForProgram')}</p>`;
    return;
  }

  const rows = rollup.years.flatMap((y) => {
    const sems = elig.length ? y.results.filter((r) => elig.includes(r.semester)) : y.results;
    return sems.map((r) => ({ term: y.term, metric: y.metric, ...r }));
  });
  const scoreEra = rows.filter((r) => r.metric === 'degerlendirme').reverse();
  const agnoEra = rows.filter((r) => r.metric === 'agno').reverse();

  let body = `<p class="dp-recommend-note"><b>${esc(rollup.program)}</b> · ${esc(rollup.faculty)}</p>`;
  if (scoreEra.length) {
    body += `<div class="tablewrap"><table class="htable"><thead><tr><th>${I18N.t('planYatayColYear')}</th><th>${I18N.t('planYatayColSemester')}</th>
      <th class="num">${I18N.t('planYatayColQuota')}</th><th class="num">${I18N.t('planYatayColPlaced')}</th><th class="num">${I18N.t('planYatayColFloor')}</th><th class="num">${I18N.t('planYatayColCeiling')}</th></tr></thead>
      <tbody>${scoreEra.map(yatayRow).join('')}</tbody></table></div>`;
  }
  if (agnoEra.length) {
    body += `<details class="dp-yatay-old"><summary>${I18N.t('planOldMetricSummary')}</summary>
      <div class="tablewrap"><table class="htable"><thead><tr><th>${I18N.t('planYatayColYear')}</th><th>${I18N.t('planYatayColSemester')}</th>
      <th class="num">${I18N.t('planYatayColPlaced')}</th><th class="num">${I18N.t('planYatayColFloor')}</th><th class="num">${I18N.t('planYatayColCeiling')}</th></tr></thead>
      <tbody>${agnoEra.map((r) => `<tr><td>${esc(r.term)}</td><td>${r.semester}. ${esc(I18N.t('planSemesterAbbr'))}</td><td class="num">${r.placed}</td>
        <td class="num">${r.floor != null ? fmtTr2(r.floor) : '·'}</td><td class="num">${r.ceiling != null ? fmtTr2(r.ceiling) : '·'}</td></tr>`).join('')}</tbody></table></div>
    </details>`;
  }
  if (!scoreEra.length && !agnoEra.length) body += `<p class="empty">${I18N.t('planNoYearlyPlacement')}</p>`;
  box.innerHTML = head + body;
}

// Tür bazlı eksik: "EC 0/5 kredi" — yalnızca gerçek türler kova olur; türü olmayan
// dersler sayılmaz, Z/S kovalara sızmaz. Kova hesabı saf planstore.typeBuckets'te.
// Maket: tür kodu | ilerleme çubuğu | "done / total". Çubuk dekoratif değil,
// role="img" + aria-label ile aynı bilgiyi metin olarak da taşır.
function renderTypeBars() {
  const box = $('#dp-types-progress');
  const card = box?.closest('.dp-typecard');
  if (!box) return;
  const buckets = plan ? typeBuckets(resolvedPlan(), allEntries()) : new Map();
  if (card) card.hidden = !buckets.size;
  if (!buckets.size) { box.innerHTML = ''; return; }
  const order = ['MT', 'TM', 'TB', 'ITB', 'EC'];
  box.innerHTML = [...buckets.entries()]
    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([t, b]) => {
      const pct = b.total > 0 ? Math.min(100, Math.round((b.done / b.total) * 100)) : 0;
      const aria = tf('dpTypeBarAria', { type: t, total: trNum(b.total), done: trNum(b.done) });
      return `<div class="dp-tp"><span class="num">${esc(t)}</span><span class="dp-tp-bar" role="img" aria-label="${esc(aria)}"><i style="width:${pct}%"></i></span><span class="dp-tp-v num">${trNum(b.done)} / ${trNum(b.total)}</span></div>`;
    }).join('');
  const note = $('#dp-types-note');
  if (note) note.textContent = tf('dpTypeNote', { total: trNum(planTotal().credits) });
}

function targetText(st, tot) {
  if (st.gpa === null) return I18N.t('planEnterGradeFirstShort');
  const target = parseFloat(String($('#dp-targetgpa').value || '3').replace(',', '.'));
  if (isNaN(target)) return '';
  const total = tot.credits;
  const remaining = Math.max(0, total - st.credits);
  if (remaining === 0) return I18N.t('planAllCreditsEntered');
  const r = targetNeeded({ gpa: st.gpa, credits: st.credits }, target, remaining);
  if (!r) return '';
  const rem = Math.round(remaining);
  if (r.needed > 4.0) {
    return tf('planTargetGoalNeedOver', { target: fmtTr2(target), rem, needed: fmtTr2(r.needed) });
  }
  return tf('planTargetGoalNeed', { target: fmtTr2(target), rem, needed: fmtTr2(r.needed) });
}

// Not değişince listeyi yeniden kurmadan yarıyıl ortalamaları + GANO tazelenir
// (seçici odağı korunur).
function refreshAverages() {
  const avgs = semesterAverages();
  for (const sec of document.querySelectorAll('.dp-sem')) {
    const si = Number(sec.dataset.si);
    const el = sec.querySelector('.dp-sem-avg');
    if (el) {
      const avg = Number.isInteger(si) ? avgs[si] : null;
      el.textContent = avg == null ? '' : `ort ${fmtTr2(avg)}`;
    }
  }
  renderGPA();
}

// Not değiştirme + kaydetme (klavye ve tıklama ortak yolu). Zorunlu ders notu
// stored.grades'a, seçmeli seçim notu stored.elective slotuna yazılır.
function commitGrade(select) {
  const gcode = select.dataset.gcode;
  const filled = select.value !== '';
  select.classList.toggle('filled', filled);
  syncGradeChip(select);
  syncGradeClear(select, filled);
  if (select.dataset.gkind === 'elective') {
    stored = setElective(stored, select.dataset.gslot, gcode, select.value);
    saveStored(progCode, stored);
    syncTakenFromGrades();
    refreshAverages();
    return;
  }
  stored = setGrade(stored, gcode, select.value);
  saveStored(progCode, stored);
  syncTakenFromGrades();
  refreshAverages();
  // Tekrar butonunun tooltip'i: önceki not varsa göster.
  const rec = stored.grades[gcode];
  const rep = select.closest('.dp-row')?.querySelector('.dp-repeat-btn');
  if (rep) rep.title = rec?.prev ? `${I18N.t('planMarkedRepeatPrev')} ${rec.prev}` : I18N.t('planMarkRepeat');
}

// Klavye (delege, not çipinde): harf → kademeli döngü (b → BA → BA+ → …);
// Tab → sıradaki not alanı; ↓ → hapları aç. #dp-semesters üzerinde tek keydown
// dinleyicisiyle (init'te) çalışır. Değer çipin önündeki gizli .dp-grade'dedir.
function handleGradeKey(chip, ev) {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const sel = chip.previousElementSibling;
  if (!sel || !sel.classList.contains('dp-grade')) return;
  if (ev.key === 'Escape') {
    if (gradePop && gradePop.chip === chip) { ev.preventDefault(); closeGradePop(true); }
    return;
  }
  if (ev.key === 'Tab') {
    if (ev.shiftKey) return;
    if (focusNextGrade(chip)) ev.preventDefault();
    return;
  }
  if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    if (!gradePop || gradePop.chip !== chip) openGradePop(chip);
    return;
  }
  const key = ev.key.toLowerCase();
  const group = GRADE_GROUPS[key];
  if (!group) return;
  ev.preventDefault();
  const i = group.indexOf(sel.value);
  const next = i >= 0 ? (i + 1 < group.length ? group[i + 1] : '') : group[0];
  sel.value = next;
  closeGradePop(false);
  commitGrade(sel);
}

// Girilen notlar tamamlanmış ders durumuna da işlenir; önşart ve seçmeli havuz
// görünümleri TAKEN_CHANGED ile tazelenir. Var olan kayıtları silmez, yalnızca ekler.
function syncTakenFromGrades() {
  const t = getTaken();
  const graded = new Set(t.codes);
  for (const e of allEntries()) {
    if (e.grade && e.code && e.code !== 'Seçmeli') graded.add(e.code);
  }
  saveTaken({ codes: [...graded], program: t.program || progCode });
  notifyTakenChanged();
}

function focusNextGrade(current) {
  const all = [...document.querySelectorAll('#dp-semesters .dp-gp-chip, #dp-semesters .dp-epick')];
  const idx = all.indexOf(current);
  const next = all[idx + 1];
  if (!next) return false;
  closeGradePop(false);
  next.focus();
  // Klavye açıkken seçili satır görünürde kalsın (scroll-margin + pay).
  next.scrollIntoView({ block: 'nearest' });
  return true;
}

function electiveBySlot(slotKey) {
  if (!plan) return null;
  for (const [si, sem] of plan.semesters.entries()) {
    for (const [ii, item] of sem.items.entries()) {
      if (`s${si}i${ii}` === slotKey && item.elective) {
        return { slotKey, elective: item.elective };
      }
    }
  }
  return null;
}

function setTranscriptResult(message, kind = '') {
  const result = $('#dp-transcript-result');
  if (!result) return;
  result.hidden = !message;
  result.textContent = message || '';
  result.className = `dp-transcript-result${kind ? ` ${kind}` : ''}`;
}

async function selectTranscriptProgram(code) {
  const program = progIndex.find((item) => item.code === code);
  if (!program) return false;
  const level = normalizeProgramLevel(program.level, program.code);
  $('#dp-level').value = level;
  $('#dp-fac').innerHTML = renderFacultyOptions(level);
  $('#dp-fac').value = facultyOf(program);
  $('#dp-prog').innerHTML = renderProgramOptions(facultyOf(program), level);
  $('#dp-prog').value = program.code;
  await selectProgram(program.code);
  return Boolean(plan);
}

// Ham metin yalnız bu diyaloğun textarea'sında yaşar. Kapanırken değer temizlenir
// ve düğüm DOM'dan kaldırılır; localStorage'a yalnız eşleşen kod/not çiftleri yazılır.
function openTranscriptDialog() {
  const en = I18N.lang === 'en';
  const host = document.createElement('div');
  host.className = 'dlg transcript-dlg';
  host.innerHTML = `<div class="dlg-box transcript-dlg-box" role="dialog" aria-modal="true" aria-labelledby="transcript-title" aria-describedby="transcript-help">
    <button type="button" class="dlg-close" aria-label="${en ? 'Close' : 'Kapat'}">✕</button>
    <h3 id="transcript-title">${en ? 'Import grades from OBS' : 'OBS transkriptinden notları aktar'}</h3>
    <ol class="transcript-steps" id="transcript-help">
      <li>${en ? 'Open Documents → Transcript Preview in OBS.' : 'OBS’de Belgeler → Transkript Önizleme’ye gir.'}</li>
      <li>${en ? 'Open the Turkish preview and click inside the document. Use Select All and Copy.' : 'Türkçe önizlemeyi aç ve belgenin içine tıkla. Bilgisayarda Ctrl+A / Ctrl+C; telefonda Tümünü seç / Kopyala yap.'}</li>
      <li>${en ? 'Paste below and review the summary before importing.' : 'Aşağıya yapıştır; aktarmadan önce bulunan ders özetini kontrol et.'}</li>
    </ol>
    <p class="transcript-privacy"><strong>${en ? 'Privacy:' : 'Gizlilik:'}</strong> ${en ? 'Parsing happens only in this browser. The raw transcript is not uploaded or saved; after confirmation, only course codes and grades remain in this browser.' : 'Ayrıştırma yalnız bu tarayıcıda yapılır. Ham transkript yüklenmez ve kaydedilmez; onaydan sonra yalnız ders kodları ve notlar bu tarayıcıda kalır.'}</p>
    <label class="transcript-label" for="transcript-input">${en ? 'Transcript text' : 'Transkript metni'}</label>
    <textarea id="transcript-input" class="transcript-input" rows="9" spellcheck="false" autocomplete="off" placeholder="${en ? 'Paste the copied transcript here…' : 'Kopyaladığın transkripti buraya yapıştır…'}"></textarea>
    <div class="transcript-file-row">
      <span class="transcript-file-sep">${en ? 'or' : 'ya da'}</span>
      <button type="button" class="btn-ghost transcript-file-btn" id="transcript-file-btn">${en ? 'Upload transcript PDF' : 'Transkript PDF yükle'}</button>
      <input type="file" id="transcript-file" accept="application/pdf" hidden>
      <span id="transcript-file-status" class="transcript-file-status"></span>
    </div>
    <div class="transcript-preview" id="transcript-preview" aria-live="polite">${en ? 'No text pasted yet.' : 'Henüz metin yapıştırılmadı.'}</div>
    <div class="dlg-actions">
      <button type="button" class="dlg-cancel btn-ghost">${en ? 'Cancel' : 'Vazgeç'}</button>
      <button type="button" class="dlg-ok btn-primary" disabled>${en ? 'Import grades' : 'Notları aktar'}</button>
    </div>
  </div>`;
  document.body.appendChild(host);
  document.body.classList.add('modal-open');
  const opener = document.activeElement;
  const input = host.querySelector('#transcript-input');
  const preview = host.querySelector('#transcript-preview');
  const ok = host.querySelector('.dlg-ok');
  const fileInput = host.querySelector('#transcript-file');
  const fileBtn = host.querySelector('#transcript-file-btn');
  const fileStatus = host.querySelector('#transcript-file-status');
  let parsed = null;
  let inferredCode = '';
  let versionChoice = null; // ilk transkript dönemine göre plan sürümü
  let settled = false;

  return new Promise((resolve) => {
    const close = (value) => {
      if (settled) return;
      settled = true;
      input.value = '';
      host.remove();
      document.body.classList.remove('modal-open');
      opener?.focus?.();
      resolve(value);
    };
    const refresh = () => {
      if (input.value.length > 2_000_000) {
        parsed = null;
        ok.disabled = true;
        preview.textContent = en ? 'This text is too large to process.' : 'Bu metin işlenemeyecek kadar büyük.';
        preview.className = 'transcript-preview error';
        return;
      }
      parsed = parseOBSTranscript(input.value);
      const candidates = transcriptProgramCandidates(progIndex, parsed.programs);
      // Transkriptteki bölüm tek bir programa denk geliyorsa o kazanır; üstte
      // başka bir program seçili olsa bile (ör. KKTC programı) ona geçilir.
      inferredCode = candidates.length === 1 && candidates[0].code !== progCode ? candidates[0].code : '';
      const canChooseProgram = Boolean(progCode || inferredCode);
      ok.disabled = parsed.records.length === 0 || !canChooseProgram;
      preview.className = `transcript-preview${parsed.records.length ? ' ready' : ''}`;
      if (!parsed.records.length) {
        preview.textContent = input.value.trim()
          ? (en ? 'No course rows were found. Copy the Turkish transcript preview as text.' : 'Ders satırı bulunamadı. Türkçe transkript önizlemesini metin olarak kopyaladığından emin ol.')
          : (en ? 'No text pasted yet.' : 'Henüz metin yapıştırılmadı.');
        return;
      }
      const distinct = new Set(parsed.records.map((r) => r.code)).size;
      const repeats = parsed.records.length - distinct;
      const targetCode = inferredCode || progCode;
      const target = progIndex.find((item) => item.code === targetCode);
      const parts = [en ? `${parsed.records.length} rows, ${distinct} courses` : `${parsed.records.length} kayıt · ${distinct} farklı ders`];
      if (repeats) parts.push(en ? `${repeats} repeat attempts` : `${repeats} tekrar kaydı`);
      if (parsed.internships?.length) parts.push(tf('dpTranscriptStaj', { n: parsed.internships.length }));
      if (parsed.officialGpa != null) parts.push(en ? `OBS total GPA ${String(parsed.officialGpa).replace('.', ',')}` : `OBS toplam GANO ${String(parsed.officialGpa).replace('.', ',')}`);
      if (target) parts.push(`${en ? 'Program' : 'Program'}: ${formatProgramLabel(target.code, target, I18N.lang)}`);
      else parts.push(en ? 'Choose your program above before importing.' : 'Aktarmadan önce yukarıdan programını seç.');
      if (inferredCode && progCode) parts.push(en ? "the transcript's program will be selected" : 'transkriptteki programa geçilecek');
      versionChoice = transcriptVersionChoice(targetCode, parsed.records, () => { if (!settled) refresh(); });
      if (versionChoice) parts.push(I18N.t('planVerAuto', { label: versionChoice.label, term: versionChoice.term }));
      const matchPlan = versionChoice ? versionChoice.plan : (inferredCode ? null : plan);
      if (matchPlan && targetCode) {
        const match = matchTranscriptToPlan(matchPlan, parsed.records);
        const count = match.courseAssignments.length + match.electiveAssignments.length;
        parts.push(en ? `${count} courses match this plan` : `${count} ders seçili planla eşleşiyor`);
        if (match.unmatched.length) parts.push(en ? `${match.unmatched.length} unmatched` : `${match.unmatched.length} eşleşmeyen`);
      }
      preview.textContent = parts.join(' · ');
    };

    input.addEventListener('input', refresh);
    fileBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      fileStatus.textContent = en ? 'Reading…' : 'Okunuyor…';
      fileStatus.className = 'transcript-file-status';
      try {
        input.value = await extractPdfText(file);
        refresh();
        fileStatus.textContent = en ? `Read from ${file.name}.` : `${file.name} dosyasından okundu.`;
      } catch {
        fileStatus.textContent = en
          ? 'Could not read this PDF — paste the text instead.'
          : 'Bu PDF okunamadı — bunun yerine metni yapıştır.';
        fileStatus.className = 'transcript-file-status error';
      } finally {
        fileInput.value = '';
      }
    });
    host.querySelector('.dlg-close').addEventListener('click', () => close(null));
    host.querySelector('.dlg-cancel').addEventListener('click', () => close(null));
    ok.addEventListener('click', () => {
      if (!ok.disabled && parsed) close({ parsed, inferredCode, versionId: versionChoice?.planId || 0 });
    });
    host.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); close(null); return; }
      if (event.key !== 'Tab') return;
      const focusable = [...host.querySelectorAll('button:not([disabled]), textarea')];
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    input.focus();
  });
}

// Transkriptin ilk dönemine göre seçilen plan sürümüne geçer. Sürüm değiştiyse
// eski sürümün slot anahtarlı seçmeli seçimleri yeni plana uymaz; aktarım onları
// transkriptten yeniden kurar. Dönüş: sonuç satırına eklenecek not ('' = yok).
async function applyTranscriptVersion(versionId) {
  if (!versionId || !latestPlan || !progCode) return '';
  const v = planVersions(latestPlan).find((x) => x.planId === versionId);
  if (!v) return '';
  if (versionId !== (planVersionId || latestVersionId())) {
    if (!(await setPlanVersion(versionId))) return '';
    stored = { ...stored, elective: {}, requiredSlots: {} };
  }
  return `${I18N.t('planVerField')}: ${versionText(v)}`;
}

async function importTranscript() {
  const choice = await openTranscriptDialog();
  if (!choice) return;
  if (choice.inferredCode && choice.inferredCode !== progCode) await selectTranscriptProgram(choice.inferredCode);
  const versionNote = await applyTranscriptVersion(choice.versionId);
  if (!plan || !progCode) {
    toast(I18N.lang === 'en' ? 'Choose your program first' : 'Önce programını seç', { kind: 'warn' });
    return;
  }
  const match = matchTranscriptToPlan(plan, choice.parsed.records);
  const imported = match.courseAssignments.length + match.electiveAssignments.length;
  if (!imported) {
    setTranscriptResult(I18N.lang === 'en' ? 'No courses matched the selected plan.' : 'Seçili ders planıyla eşleşen ders bulunamadı.', 'error');
    return;
  }
  stored = mergeTranscriptMatch(stored, match, { officialGpa: choice.parsed.officialGpa, standing: choice.parsed.standing });
  stored = mergeInternships(stored, choice.parsed.internships);
  saveStored(progCode, stored);
  catalogMap.clear();
  ensureCatalogForPicks();
  renderAll();
  syncTakenFromGrades();
  const repeatCount = match.latest.filter((item) => item.repeat).length;
  const details = [I18N.lang === 'en' ? `${imported} grades imported` : `${imported} not aktarıldı`];
  if (repeatCount) details.push(I18N.lang === 'en' ? `${repeatCount} repeated courses` : `${repeatCount} tekrar dersi`);
  if (match.unmatched.length) details.push(I18N.lang === 'en' ? `${match.unmatched.length} courses need manual review` : `${match.unmatched.length} ders elle kontrol edilmeli`);
  if (choice.parsed.internships?.length) details.push(tf('dpTranscriptStaj', { n: choice.parsed.internships.length }));
  if (versionNote) details.push(versionNote);
  setTranscriptResult(`${details.join(' · ')}. ${I18N.lang === 'en' ? 'The raw transcript was not saved.' : 'Ham transkript kaydedilmedi.'}`, match.unmatched.length ? 'warn' : 'success');
  $('#dp-grades').open = true;
  toast(I18N.lang === 'en' ? 'Transcript grades imported' : 'Transkript notları aktarıldı');
}

function renderRecommendSemesterOptions() {
  const select = $('#dp-recommend-sem');
  if (!select || !plan) return;
  const current = select.value;
  select.innerHTML = plan.semesters.map((sem, index) => `<option value="${index}">${esc(sem.title)}</option>`).join('');
  select.value = current && Number(current) < plan.semesters.length ? current : String(Math.min(plan.semesters.length - 1, 0));
}

function passedCodes() {
  const done = new Set(getTaken().codes || []);
  for (const [code, rec] of Object.entries(stored.grades || {})) {
    if (EXEMPT.has(rec.grade) || Number(GRADE_POINTS[rec.grade]) > 0) done.add(canonicalCode(code));
  }
  for (const rec of Object.values(stored.elective || {})) {
    if (rec?.code && (EXEMPT.has(rec.grade) || Number(GRADE_POINTS[rec.grade]) > 0)) done.add(canonicalCode(rec.code));
  }
  return done;
}

async function buildRecommendations() {
  const box = $('#dp-recommend-result');
  if (!plan || !rows.length) { box.innerHTML = `<p class="empty">${I18N.t('planNoSectionData')}</p>`; return; }
  const target = Number($('#dp-recommend-sem').value || 0);
  const maxCredits = Math.max(1, Math.min(40, Number($('#dp-recommend-credit').value || 18)));
  const done = passedCodes();
  const graph = await getJSON('data/prereq/graph.json').catch(() => ({ edges: [] }));
  const incoming = new Map();
  for (const edge of (graph.edges || [])) {
    const list = incoming.get(edge.to) || [];
    list.push(edge.from); incoming.set(edge.to, list);
  }
  const candidates = [];
  plan.semesters.forEach((semester, semesterIndex) => (semester.items || []).forEach((item) => {
    if (!item.course) return;
    const code = canonicalCode(item.course.code);
    if (!code || done.has(code)) return;
    const sections = sectionsForCode(rows, code);
    if (!sections.length) return;
    const previous = (stored.grades || {})[code]?.grade;
    const missing = (incoming.get(code) || []).filter((required) => !done.has(required));
    const best = sections.slice().sort((a, b) => {
      const ar = Number(a.cap || 0) - Number(a.enr || 0), br = Number(b.cap || 0) - Number(b.enr || 0);
      return Number(br > 0) - Number(ar > 0) || br - ar;
    })[0];
    candidates.push({ code, name: item.course.name, credits: Number(item.course.credits || 0), semesterIndex, section: best,
      missing, failed: previous === 'FF' || previous === 'VF' });
  }));
  candidates.sort((a, b) => Number(b.failed) - Number(a.failed) || Math.abs(a.semesterIndex - target) - Math.abs(b.semesterIndex - target) || a.semesterIndex - b.semesterIndex);
  let used = 0;
  const chosen = candidates.filter((item) => {
    if (item.semesterIndex > target + 1 || used + item.credits > maxCredits) return false;
    used += item.credits; return true;
  });
  const semOrdinal = (n) => I18N.lang === 'en' ? `Semester ${n}` : `${n}. yarıyıl`;
  box.innerHTML = chosen.length ? `<div class="dp-recommend-list">${chosen.map((item, index) => `
    <label class="dp-recommend-item${item.missing.length ? ' needs-review' : ''}">
      <input type="checkbox" data-rec-index="${index}" ${item.missing.length ? '' : 'checked'}>
      <span><b>${esc(item.code)}</b> ${esc(item.name || '')}<small>${item.credits} ${I18N.t('planCreditAbbr')} · ${esc(item.section.when || I18N.t('planTimeUnannounced'))} · CRN ${esc(item.section.crn)}</small></span>
      <em>${item.failed ? I18N.t('planRepeatCourse') : semOrdinal(item.semesterIndex + 1)}${item.missing.length ? ` ${I18N.t('planCheckPrereq')} ${esc(item.missing.join(', '))}` : ''}</em>
    </label>`).join('')}</div>
    <div class="dp-recommend-footer"><b>${trNum(used)} ${I18N.t('planCreditsRecommendedSuffix')}</b><button type="button" id="dp-recommend-add" class="btn-primary">${I18N.t('planAddSelectedToSchedule')}</button></div>`
    : `<p class="empty">${I18N.t('planNoSemesterMatch')}</p>`;
  staggerReveal(box, '.dp-recommend-item');
  box._items = chosen;
  $('#dp-recommend-add')?.addEventListener('click', () => {
    const items = [...box.querySelectorAll('[data-rec-index]:checked')].map((input) => chosen[Number(input.dataset.recIndex)]?.section).filter(Boolean)
      .map((section) => ({ branch: section.branch, crn: String(section.crn) }));
    if (!items.length) { toast(I18N.t('planChooseAtLeastOne'), { kind: 'warn' }); return; }
    window.dispatchEvent(new CustomEvent('itu:goto-program'));
    setTimeout(() => window.dispatchEvent(new CustomEvent('itu:add-program-items', { detail: { term: termSlug, items } })), 0);
  });
}

// Kalan zorunlu derslerin geçmiş kalma oranını (FF+VF/toplam) branş bazlı
// not dağılımı arşivinden hesaplar (docs/data/grades/<BRANŞ>.json) — tüm
// dönemler toplanır. Veri yoksa (yeni/nadir açılan ders) o kod haritada
// olmaz; planlayıcı bunu "zor değil" (nötr) sayar, tahmin yapmaz.
async function loadDifficulty(codes) {
  const branches = new Set([...codes].map(branchOf).filter(Boolean));
  const perCode = new Map(); // code -> { ff_vf, total }
  await Promise.all([...branches].map(async (branch) => {
    const rows = await getJSON(`data/grades/${branch}.json`).catch(() => []);
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      const code = canonicalCode(row.code);
      if (!codes.has(code)) continue;
      const g = row.grades || {};
      const failCount = (g.FF || 0) + (g.VF || 0);
      const cur = perCode.get(code) || { failVf: 0, total: 0 };
      cur.failVf += failCount;
      cur.total += Number(row.total) || 0;
      perCode.set(code, cur);
    }
  }));
  const difficulty = new Map();
  for (const [code, { failVf, total }] of perCode) {
    if (total > 0) difficulty.set(code, { failRate: failVf / total });
  }
  return difficulty;
}

async function buildBalancedPlanUI() {
  const box = $('#dp-balanced-result');
  if (!plan || !plan.semesters) { box.innerHTML = `<p class="empty">${I18N.t('planChooseProgramFirst')}</p>`; return; }
  box.innerHTML = `<p class="empty">${I18N.t('planCalculating')}</p>`;

  const done = passedCodes();
  // Kalan zorunlu dersler: müfredattaki her .course girdisi, henüz geçilmemişse
  // (aynı kod tekrar ediyorsa — örn. iki farklı dönemde aynı slot — bir kez sayılır).
  const seen = new Set();
  const remaining = [];
  for (const sem of plan.semesters) {
    for (const item of sem.items || []) {
      if (!item.course) continue;
      const code = canonicalCode(item.course.code);
      if (!code || done.has(code) || seen.has(code)) continue;
      seen.add(code);
      remaining.push({ code, name: item.course.name || '', credits: item.course.credits || 0 });
    }
  }
  if (!remaining.length) {
    box.innerHTML = `<p class="empty">${I18N.t('planAllRequiredDone')}</p>`;
    return;
  }

  const failedCodes = new Set(
    remaining.map((r) => r.code).filter((code) => {
      const g = (stored.grades || {})[code]?.grade;
      return g === 'FF' || g === 'VF';
    })
  );

  const [graph, difficulty] = await Promise.all([
    getJSON('data/prereq/graph.json').catch(() => ({ edges: [] })),
    loadDifficulty(new Set(remaining.map((r) => r.code))),
  ]);

  const result = buildBalancedPlan({
    remaining, failedCodes, edges: graph.edges || [], difficulty,
  });

  if (!result.terms.length) {
    box.innerHTML = `<p class="empty">${I18N.t('planCouldNotBuildPlan')}</p>`;
    return;
  }

  const cyclicNote = result.cyclic.length
    ? `<p class="dp-recommend-note">${tf('planCyclicWarning', { codes: esc(result.cyclic.join(', ')) })}</p>`
    : '';

  // Yalnızca 1. dönem (bu dönem alınabilecek dersler) tıklanabilir: sonraki
  // dönemler henüz açılmamış, gerçek şube/CRN'i yok — salt metin kalır.
  // 1. dönemdeki bir ders bu dönem açık değilse de metin kalır (eklenecek
  // şube yok).
  const firstTerm = result.terms[0];
  const chosen = firstTerm
    ? firstTerm.courses
      .map((c) => ({ ...c, sections: sectionsForCode(rows, c.code) }))
      .filter((c) => c.sections.length)
      .map((c) => ({
        ...c,
        section: c.sections.slice().sort((a, b) => {
          const ar = Number(a.cap || 0) - Number(a.enr || 0), br = Number(b.cap || 0) - Number(b.enr || 0);
          return Number(br > 0) - Number(ar > 0) || br - ar;
        })[0],
      }))
    : [];
  const chosenByCode = new Map(chosen.map((c) => [c.code, c]));

  box.innerHTML = cyclicNote + `<div class="dp-balanced-terms">${result.terms.map((t) => `
    <div class="dp-balanced-term">
      <div class="dp-balanced-term-head"><b>${tf('planTermOrdinal', { n: t.index + 1 })}</b><span>${trNum(t.totalCredits)} ${I18N.t('planCreditsFull')}</span></div>
      <ul class="dp-balanced-list">${t.courses.map((c) => {
        const pick = t.index === 0 ? chosenByCode.get(c.code) : null;
        if (!pick) {
          return `<li><b>${esc(c.code)}</b> ${esc(c.name || '')}<small>${trNum(c.credits)} ${I18N.t('planCreditAbbr')} · ${esc(c.reason)}</small></li>`;
        }
        return `<li class="dp-balanced-pick">
          <label><input type="checkbox" data-balanced-code="${esc(c.code)}" checked>
          <span><b>${esc(c.code)}</b> ${esc(c.name || '')}<small>${trNum(c.credits)} ${I18N.t('planCreditAbbr')} · ${esc(pick.section.when || I18N.t('planTimeUnannounced'))} · CRN ${esc(pick.section.crn)}</small></span></label>
        </li>`;
      }).join('')}</ul>
    </div>`).join('')}</div>
    ${chosen.length ? `<div class="dp-recommend-footer"><b>${tf('planCanAddThisTerm', { n: chosen.length })}</b><button type="button" id="dp-balanced-add" class="btn-primary">${I18N.t('planAddSelectedToSchedule')}</button></div>` : ''}`;
  staggerReveal(box, '.dp-balanced-term');

  $('#dp-balanced-add')?.addEventListener('click', () => {
    const items = [...box.querySelectorAll('[data-balanced-code]:checked')]
      .map((input) => chosenByCode.get(input.dataset.balancedCode)?.section)
      .filter(Boolean)
      .map((section) => ({ branch: section.branch, crn: String(section.crn) }));
    if (!items.length) { toast(I18N.t('planChooseAtLeastOne'), { kind: 'warn' }); return; }
    window.dispatchEvent(new CustomEvent('itu:goto-program'));
    setTimeout(() => window.dispatchEvent(new CustomEvent('itu:add-program-items', { detail: { term: termSlug, items } })), 0);
  });
}

function downloadJSON(data, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = filename; a.click(); URL.revokeObjectURL(a.href);
}

// -- olaylar --

function init() {
  $('#dp-recommend-run').addEventListener('click', buildRecommendations);
  $('#dp-balanced-run').addEventListener('click', buildBalancedPlanUI);
  $('#dp-yatay-fac').addEventListener('change', () => {
    $('#dp-yatay-prog').innerHTML = renderProgramOptions($('#dp-yatay-fac').value, 'LS');
    renderYatay();
  });
  $('#dp-yatay-prog').addEventListener('change', renderYatay);
  const term = $('#dp-term');
  term.addEventListener('change', async () => {
    termSlug = term.value;
    await reloadRows();
    renderAll();
    saveState();
  });
  $('#dp-filter-toggle').addEventListener('click', () => {
    const toggle = $('#dp-filter-toggle');
    const more = $('#dp-filter-more');
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    more.hidden = !open;
  });
  $('#dp-level').addEventListener('change', () => {
    const fac = $('#dp-fac');
    fac.innerHTML = renderFacultyOptions($('#dp-level').value);
    fac.value = '';
    $('#dp-prog').innerHTML = renderProgramOptions('', $('#dp-level').value);
    showProgramEmpty();
    saveState();
  });
  // Fakülte değişince bölüm listesi yenilenir; program kullanıcı tarafından seçilir.
  $('#dp-fac').addEventListener('change', () => {
    const sel = $('#dp-prog');
    sel.innerHTML = renderProgramOptions($('#dp-fac').value, $('#dp-level').value);
    sel.value = '';
    showProgramEmpty();
  });
  $('#dp-prog').addEventListener('change', () => {
    selectProgram($('#dp-prog').value);
  });
  $('#dp-ver').addEventListener('change', () => setPlanVersion($('#dp-ver').value));
  // Özet satırındaki düğme her çizimde yeniden kurulur: delege dinleyici.
  $('#view-dersplanim').addEventListener('click', (ev) => {
    if (ev.target.closest('.dp-transcript-open')) importTranscript();
    const jump = ev.target.closest('[data-jump]');
    if (jump) jumpToPlanItem(jump.dataset.jumpCode || '', jump.dataset.jumpSlot || '');
  });
  bindStaj();
  $('#dp-retake-target').addEventListener('change', (ev) => {
    retakeTarget = ev.target.value;
    renderRetake(currentState());
  });
  // Yarıyıl açık/kapalı durumu yeniden çizimde korunur (toggle kabarcıklanmaz).
  $('#dp-semesters').addEventListener('toggle', (ev) => {
    const sem = ev.target;
    if (!sem.classList?.contains('dp-sem')) return;
    if (sem.open) closedSems.delete(sem.dataset.si);
    else closedSems.add(sem.dataset.si);
  }, true);
  ['#dp-open', '#dp-cap'].forEach((sel) => {
    $(sel).addEventListener('change', () => {
      filters.open = $('#dp-open').checked;
      filters.cap = $('#dp-cap').checked;
      saveState();
      renderAll();
    });
  });
  // Olay yetki devri: satır düğmeleri (detay / programa ekle / havuz).
  $('#dp-semesters').addEventListener('click', (ev) => {
    const act = ev.target.closest('[data-act]');
    if (!act) return;
    const a = act.dataset.act;
    if (a === 'detail') {
      openCourseDetail(act.dataset.code, { term: termSlug, source: 'dersplanim' });
    } else if (a === 'add') {
      // Haftalık Program 'itu-programs' içindeki aktif programı okur; eski
      // 'itu-schedule' kaydına (fav.addToSchedule) yazmak orada görünmüyordu.
      const ok = !inActiveProgram(termSlug, act.dataset.branch, act.dataset.crn);
      if (ok) {
        window.dispatchEvent(new CustomEvent('itu:add-program-items', {
          detail: { term: termSlug, items: [{ branch: act.dataset.branch, crn: String(act.dataset.crn) }] },
        }));
      } else {
        toast(I18N.t('prgDup'));
      }
      act.disabled = true;
      act.textContent = ok ? I18N.t('planCheckAdded') : I18N.t('planWasInList');
    } else if (a === 'dp-more') {
      // "N şube daha göster" — sonraki grup satırlarını aç/kapat.
      const wrap = act.nextElementSibling;
      const open = wrap ? !wrap.hidden : false;
      if (wrap) {
        wrap.hidden = open;
        act.textContent = open ? I18N.t('planShowLess') : `${act.dataset.count || ''} ${I18N.t('prgSube')} ${I18N.t('planShowMore')}`;
        act.setAttribute('aria-expanded', String(!open));
      }
    } else if (a === 'dp-sec') {
      // "● N" — satırın altındaki şube listesini aç/kapat.
      const card = act.closest('.dp-course');
      const secWrap = card && card.querySelector('.dp-secslot');
      if (secWrap) {
        secWrap.hidden = !secWrap.hidden;
        act.setAttribute('aria-expanded', String(!secWrap.hidden));
      }
    } else if (a === 'dp-clear') {
      // Notu temizle (×) — select'i boşalt, commitGrade filled/×'ı günceller.
      const wrap = act.closest('.dp-grade-wrap');
      const sel = wrap && wrap.querySelector('.dp-grade');
      if (sel) {
        closeGradePop(false);
        sel.value = '';
        commitGrade(sel);
        // × kendini kaldırır; odak not çipine geçer.
        wrap.querySelector('.dp-gp-chip')?.focus();
      }
    } else if (a === 'dp-gpick') {
      // Not çipi: satırın altında harf haplarını aç/kapat.
      openGradePop(act);
    } else if (a === 'dp-repeat') {
      // Tekrar işareti — saklanan bayrak, GANO'ya etkisiz (refreshAverages çağrılmaz).
      const code = act.dataset.gcode;
      const cur = (stored.grades || {})[code] || {};
      stored = setRepeat(stored, code, !cur.repeat);
      saveStored(progCode, stored);
      act.classList.toggle('on', !cur.repeat);
      act.setAttribute('aria-pressed', String(!cur.repeat));
      act.title = cur.prev
        ? `${I18N.t('planMarkedRepeatPrev')} ${cur.prev}`
        : I18N.t('planMarkRepeat');
    } else if (a === 'pool') {
      // Seçmeli havuz panelini mevcut akışla aç: URL'yi kur, önşart sekmesine git.
      // Sayfa, ?prog+&pool= URL mekanizmasını çalıştırır — ikinci bir liste yazılmaz.
      const p = new URLSearchParams();
      if (progCode) p.set('prog', progCode);
      if (act.dataset.title) p.set('pool', act.dataset.title);
      location.assign(location.pathname + '?' + p.toString() + '#onsart');
    }
  });

  // Not girişi: değişiklik ve klavye (delege — satırlar yeniden çizilir).
  $('#dp-semesters').addEventListener('change', (ev) => {
    const sel = ev.target;
    if (!sel.classList) return;
    if (sel.classList.contains('dp-grade')) { commitGrade(sel); return; }
    if (sel.classList.contains('dp-epick')) {
      const slot = sel.dataset.slot;
      stored = setElective(stored, slot, sel.value, '');
      saveStored(progCode, stored);
      if (sel.value) ensureCatalogForPicks();
      const found = electiveBySlot(slot);
      if (found) {
        closeGradePop(false);
        const inputs = sel.closest('.dp-elective-inputs');
        if (inputs) inputs.innerHTML = electiveControls(slot, found.elective, { code: sel.value, grade: '' });
      }
      renderUnused();
      refreshAverages();
    }
  });
  $('#dp-semesters').addEventListener('keydown', (ev) => {
    const chip = ev.target;
    if (chip.classList && chip.classList.contains('dp-gp-chip')) { handleGradeKey(chip, ev); return; }
    // Açık not panelinde Tab: panel kapanır, odak çipe döner (sonraki not alanı
    // için Tab bir kez daha basılır).
    if (ev.key === 'Tab' && gradePop && gradePop.pop.contains(chip)) {
      ev.preventDefault();
      closeGradePop(true);
    }
  });
  // Not hapları (core/grade-picker.js): seçim kaydedilir, panel kapanır, odak
  // çipe döner. Escape seçmeden kapatır.
  bindGradePickers($('#dp-semesters'), {
    onPick: (group, grade) => {
      if (!gradePop || !gradePop.pop.contains(group)) return;
      const { input } = gradePop;
      input.value = grade;
      closeGradePop(true);
      commitGrade(input);
    },
    onEscape: () => closeGradePop(true),
  });

  // Transfer (yatay geçiş) başlangıç ağırlığı.
  // Geçersiz değere kırmızı çerçeve (yalnızca gerçekten geçersizken; boş alan geçerli).
  const setInvalid = (sel, on) => {
    const el = $(sel);
    if (el) {
      el.classList.toggle('dp-invalid', on);
      el.setAttribute('aria-invalid', String(on));
    }
    return !on;
  };
  const wireTransfer = () => {
    const crRaw = String($('#dp-tcredits').value || '').trim();
    const gpRaw = String($('#dp-tgpa').value || '').trim();
    const credits = parseFloat(crRaw.replace(',', '.'));
    const gpa = parseFloat(gpRaw.replace(',', '.'));
    const crOk = setInvalid('#dp-tcredits', crRaw !== '' && (isNaN(credits) || credits < 0 || credits > 250));
    const gpOk = setInvalid('#dp-tgpa', gpRaw !== '' && (isNaN(gpa) || gpa < 0 || gpa > 4));
    if (!crOk || !gpOk) return; // geçersizse saklanmaz
    const t = {};
    if (!isNaN(credits) && credits > 0) t.credits = credits;
    if (!isNaN(gpa)) t.gpa = gpa;
    stored = { ...stored, transfer: Object.keys(t).length ? t : null };
    saveStored(progCode, stored);
    renderGPA();
  };
  $('#dp-tcredits').addEventListener('change', wireTransfer);
  $('#dp-tgpa').addEventListener('change', wireTransfer);
  $('#dp-targetgpa').addEventListener('input', () => {
    const value = Number(String($('#dp-targetgpa').value || '').replace(',', '.'));
    if (Number.isFinite(value) && value >= 0 && value <= 4 && progCode) {
      stored = { ...stored, targetGpa: value };
      saveStored(progCode, stored);
    }
    renderGPA();
  });

  // Dışa/içe aktar + sıfırla (veri yalnızca tarayıcıda, JSON ile taşınır).
  $('#dp-export').addEventListener('click', () => {
    const blob = new Blob([exportJSON(progCode, stored)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ders-planim-${progCode}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('#dp-import').addEventListener('click', () => {
    const val = window.prompt(I18N.t('planPromptImport'));
    if (!val) return;
    const parsed = importJSON(val);
    if (!parsed) { toast(I18N.t('planInvalidFile'), { kind: 'warn' }); return; }
    if (parsed.program !== progCode) { toast(I18N.t('planWrongProgramFile'), { kind: 'warn' }); return; }
    stored = parsed.data;
    saveStored(progCode, stored);
    const target = Number(stored.targetGpa);
    $('#dp-targetgpa').value = Number.isFinite(target) && target >= 0 && target <= 4 ? String(target) : '3.00';
    catalogMap.clear();
    ensureCatalogForPicks();
    renderAll();
    // Dosyadaki plan sürümüne geç (aynıysa işlem yapılmaz).
    setPlanVersion(Number(stored.planVersion) || latestVersionId());
    toast(I18N.t('planGradesImported'));
  });
  $('#dp-backup-all').addEventListener('click', () => {
    downloadJSON(createBackup(), `itu-ders-yedek-${new Date().toISOString().slice(0, 10)}.json`);
    toast(I18N.t('planBackupDownloaded'));
  });
  $('#dp-restore-all').addEventListener('click', () => $('#dp-restore-file').click());
  $('#dp-restore-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const parsed = parseBackup(await file.text());
    if (!parsed) { toast(I18N.t('planInvalidBackup'), { kind: 'warn' }); return; }
    const summary = backupSummary(parsed);
    const yes = await confirmDialog({ title: I18N.t('planRestoreAllTitle'), message: `${summary.programs} ${I18N.t('planColCourse')}, ${summary.sections} ${I18N.t('prgSube')} ${I18N.lang === 'en' ? 'and' : 've'} ${summary.gpaPrograms} ${I18N.t('planGanoLabel')} ${I18N.t('planRestoreConfirmMessage')}`, okLabel: I18N.t('planRestoreOk') });
    if (!yes) return;
    if (!restoreBackup(parsed)) { toast(I18N.t('planRestoreFailed'), { kind: 'warn' }); return; }
    toast(I18N.t('planBackupRestored'));
    location.reload();
  });
  $('#dp-reset').addEventListener('click', () => {
    confirmDialog({
      title: I18N.t('planResetAllTitle'),
      message: `${progCode} ${I18N.t('planResetConfirmMessage')}`,
      okLabel: I18N.t('planResetOk'),
      danger: true,
    }).then((yes) => {
      if (!yes) return;
      // Notlar silinir; seçili plan sürümü bir not değildir, korunur.
      stored = planVersionId ? { planVersion: planVersionId } : {};
      saveStored(progCode, stored);
      $('#dp-targetgpa').value = '3.00';
      renderAll();
      toast(I18N.t('planGradesReset'));
    });
  });
}

// i18n görünümüne uydur: boot'ta onShow dışı çağrılmaz.
export function initDersplanim() {
  // (app.js wireTabs onShow üzerinden çağırır)
}
