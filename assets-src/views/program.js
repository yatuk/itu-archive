// Program görünümü: seçilen şubelerden haftalık ders programı kurucu.
//
// Akış: DERSLER'de şubeler seçilip "programa gönder" ile eklenir, buradaki arama
// (combobox) ile şube eklenir, ya da "Ders Ekle" ile bölüm → ders → CRN zinciri
// kurulur. Birden fazla program (liste) tutulur, localStorage'da saklanır.
// Seçili liste + çakışma listesi solda, haftalık ızgara sağda.

import { $, getJSON, esc, fold, looseIncludes, debounce, downloadCSV, downloadICS, parseTurkishDate, trNum, copyText, formatFillDuration } from '../core/utils.js?v=dde1e9339338';
import { state, indexReady } from '../core/store.js?v=dde1e9339338';
import { quotaDisplay } from '../core/chart.js?v=dde1e9339338';
import { buildTimetable, buildingGapWarnings, parseWhen, openDetail, effectiveQuota } from './courses.js?v=dde1e9339338';
import * as fav from '../core/favorites.js?v=dde1e9339338';
import { toast } from '../core/toast.js?v=dde1e9339338';
import { confirmDialog, promptDialog } from '../core/dialog.js?v=dde1e9339338';
import { I18N } from '../i18n.js?v=dde1e9339338';
import { readLocalState, writeLocalState, isPlainObject } from '../core/persistence.js?v=dde1e9339338';
import { findAlternatives, presetPrefs, WEEKDAYS } from '../core/altfind.js?v=dde1e9339338';
import { specialSectionKind } from '../core/section-kind.js';
import { readPrograms, writePrograms, PROGRAMS_CHANGED } from '../core/program-store.js';

let term = null;
let rows = [];
let inited = false;
let hits = [];
let openMenuKey = null;
let dragFrom = null;
// Paylaşılan URL'deki crns listesi yalnızca bir kez uygulanır.
let crnsApplied = false;
// Izgara görünüm seçenekleri: boş hafta sonu sütunlarını açma ve tam gün aralığı.
let showWeekend = false;
let showFullDay = false;
// Takvim görünümü: 'grid' (haftalık ızgara) ya da 'agenda' (gün gün liste).
// null → otomatik: dar ekranda (≤640px) gün gün, geniş ekranda ızgara.
let viewPref = null;
const COMPACT_MQ = '(max-width: 640px)';
// Mobil tek-gün sekmesi: FULL dizisindeki gün indeksi (0=Pzt); null → ilk
// render'da bugüne (ya da dersi olan ilk güne) düşer, oturum boyunca kalıcı.
let mobileDay = null;
let gridContextMenu = null;
let gridContextReturnFocus = null;
// Hayalet şube önizlemesi: { code, sourceCrn } | null.
let ghostSwap = null;
let selfProgramWrite = false;

// --- çoklu program (liste) ---
const PROGRAM_PREF_KEY = 'itu-program-view';
const PASTELS = ['#5b8def', '#8a6fe8', '#2ecc9f', '#e8a04c', '#e86f8a', '#5bb8e8', '#a0c94c', '#c96fe8', '#e8c94c', '#4cc9c9'];

function loadPrograms() {
  const p = readPrograms();
  if (p) return p;
  return { programs: [{ id: 1, name: `${I18N.t('progNewProgramWord')} 1`, items: [] }], active: 1 };
}
function savePrograms(ps) {
  writePrograms(ps);
  if (typeof window !== 'undefined') {
    selfProgramWrite = true;
    try { window.dispatchEvent(new CustomEvent(PROGRAMS_CHANGED)); }
    finally { selfProgramWrite = false; }
  }
}

function saveProgramView() {
  writeLocalState(PROGRAM_PREF_KEY, {
    view: viewPref,
    weekend: showWeekend,
    fullDay: showFullDay,
    markFull: Boolean($('#p-full')?.checked),
  }, { validate: isPlainObject });
}
function progItems() {
  const ps = loadPrograms();
  const p = ps.programs.find((x) => x.id === ps.active);
  return p ? p.items.filter((f) => f.term === term) : [];
}
function setProgItems(items) {
  const ps = loadPrograms();
  const p = ps.programs.find((x) => x.id === ps.active);
  if (!p) return;
  p.items = [
    ...p.items.filter((f) => f.term !== term),
    ...items.map((i) => ({ ...i, term })),
  ];
  savePrograms(ps);
}
// Aktif programa kayıt ekler (varsa atlar). Dönen değer: eklendi mi.
function addToActive(branch, crn) {
  const ps = loadPrograms();
  const p = ps.programs.find((x) => x.id === ps.active);
  if (!p) return false;
  const key = fav.favKeyOf(branch, crn);
  if (p.items.some((f) => f.term === term && fav.favKeyOf(f.branch, f.crn) === key)) return false;
  p.items.push({ term, branch, crn });
  savePrograms(ps);
  // Mobil tek-gün görünümünde yeni eklenen şubenin ilk oturumunu aç.
  const addedRow = rows.find((r) => r[3] === branch && String(r[0]) === String(crn));
  const firstSession = addedRow ? parseWhen(addedRow[5])[0] : null;
  if (firstSession) {
    const dayIndex = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'].indexOf(firstSession.day);
    if (dayIndex >= 0) mobileDay = dayIndex;
  }
  return true;
}
function renderProgSelector() {
  const ps = loadPrograms();
  const sel = $('#p-prog');
  sel.innerHTML = ps.programs.map((p, i) =>
    `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  sel.value = String(ps.active);
  const p = ps.programs.find((x) => x.id === ps.active);
  $('#p-credits-val').textContent = p ? (p.credits != null ? p.credits : '·') : '·';
  const del = $('#p-prog-del');
  if (del) del.disabled = ps.programs.length <= 1;
  render();
}

export function initProgram() {
  if (inited) return;
  // Ders detay panelindeki "Programda" düğmesi kaydı değiştirince liste/ızgara tazelenir.
  window.addEventListener(PROGRAMS_CHANGED, () => {
    if (!selfProgramWrite) renderProgSelector();
  });
  const pref = readLocalState(PROGRAM_PREF_KEY, { fallback: {}, validate: isPlainObject });
  // Eski kayıt { grid: true } "ızgarayı zorla" demekti; yeni { view } ile eşlenir.
  viewPref = pref.view === 'grid' || pref.view === 'agenda' ? pref.view : (pref.grid === true ? 'grid' : null);
  showWeekend = pref.weekend === true;
  showFullDay = pref.fullDay === true;
  syncViewToggle();
  $('#p-weekend').checked = showWeekend;
  $('#p-fullday').checked = showFullDay;
  $('#p-full').checked = pref.markFull === true;
  $('#p-term').addEventListener('change', (e) => loadTerm(e.target.value));
  $('#p-q').addEventListener('input', debounce(search, 120));
  $('#p-q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (hits[0]) addRow(hits[0]); }
    else if (e.key === 'Escape') hideResults();
  });
  $('#p-results').addEventListener('click', (e) => {
    const b = e.target.closest('.p-result');
    if (b) { addRow(hits[Number(b.dataset.i)]); hideResults(); $('#p-q').value = ''; }
  });
  $('#p-addrow').addEventListener('click', addRowEntry);
  $('#p-dl').addEventListener('click', downloadPNG);
  $('#p-print').addEventListener('click', printSchedule);
  window.addEventListener('afterprint', () => document.body.classList.remove('print-program'));
  $('#p-prog').addEventListener('change', (e) => { ghostSwap = null; const ps = loadPrograms(); ps.active = Number(e.target.value); savePrograms(ps); renderProgSelector(); });
  $('#p-prog-new').addEventListener('click', progNew);
  $('#p-prog-copy').addEventListener('click', progCopy);
  $('#p-prog-del').addEventListener('click', progDel);
  $('#p-prog-rename').addEventListener('click', progRename);
  $('.p-progmenu')?.addEventListener('click', (e) => {
    if (e.target.closest('.p-progtools button')) e.currentTarget.open = false;
  });
  $('#p-clear').addEventListener('click', () => {
    // Tek tıkla program silinmesin — onay iste (Critique P2).
    const en = I18N.lang === 'en';
    confirmDialog({
      title: I18N.t('progClearConfirmTitle'),
      message: en ? `${progItems().length} sections will be deleted. This can't be undone.`
        : `${progItems().length} şube silinecek. Geri alınamaz.`,
      okLabel: I18N.t('progClearConfirmOk'),
      danger: true,
    }).then((yes) => {
      if (!yes) return;
      ghostSwap = null;
      setProgItems([]);
      renderProgSelector();
      toast(I18N.t('prgCleared'));
    });
  });
  $('#p-csv').addEventListener('click', exportCSV);
  $('#p-ics').addEventListener('click', exportScheduleICS);
  $('#p-share').addEventListener('click', share);
  $('#p-obs').addEventListener('click', (e) => { e.preventDefault(); showOBS(); });
  // #p-obs bir bookmarklet bağlantısıdır (sürüklenince javascript: href gerekir),
  // ama seçim yokken href taşımaz (taranabilir olmayan bağlantı olmasın) ve
  // role="button" ile sunulur: klavyeden Enter/Boşluk da çalışmalı.
  $('#p-obs').addEventListener('keydown', (e) => {
    if (e.key === ' ' || (e.key === 'Enter' && !e.currentTarget.hasAttribute('href'))) {
      e.preventDefault();
      showOBS();
    }
  });
  $('#p-favs').addEventListener('click', addFavorites);
  $('#p-altfind').addEventListener('click', openAltFind);
  $('#p-conflict')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-p-altfind]')) openAltFind();
  });
  $('#p-full').addEventListener('change', () => { saveProgramView(); render(); });
  // Görünüm (ızgara / gün gün) ve ızgara seçenekleri (hafta sonu / tam gün aralığı).
  for (const radio of document.querySelectorAll('input[name="p-view"]')) {
    radio.addEventListener('change', (e) => {
      if (!e.target.checked) return;
      viewPref = e.target.value === 'agenda' ? 'agenda' : 'grid';
      saveProgramView();
      render();
    });
  }
  // Otomatik görünümde ekran daralıp genişleyince ızgara ↔ gün gün geçişi.
  window.matchMedia(COMPACT_MQ).addEventListener('change', () => { if (!viewPref) render(); });
  $('#p-weekend').addEventListener('change', (e) => { showWeekend = e.target.checked; saveProgramView(); render(); });
  $('#p-fullday').addEventListener('change', (e) => { showFullDay = e.target.checked; saveProgramView(); render(); });
  document.addEventListener('click', (e) => {
    if (openMenuKey) closeMenus();
    if (!e.target.closest('.p-progmenu')) $('.p-progmenu').open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (gridContextMenu && !gridContextMenu.hidden) { closeGridContextMenu(true); return; }
    if (openMenuKey) {
      const trigger = document.querySelector(`[data-menu="${openMenuKey}"]`);
      closeMenus();
      trigger?.focus();
      return;
    }
    const menu = $('.p-progmenu');
    if (menu?.open) { menu.open = false; menu.querySelector('summary').focus(); return; }
    if (ghostSwap) clearGhostSwap();
  });
  inited = true;
}

// itu:add-program-items olayının işleyicisi. Olayı app.js dinler ve bu modül
// tembel yüklendiği için önce modülü yükleyip buraya iletir (olay, modül
// yüklenmeden gönderilse de kaybolmaz).
export async function addProgramItems(detail = {}) {
  initProgram();
  if (detail.term && detail.term !== term) {
    term = detail.term;
    $('#p-term').value = term;
    await loadTerm(term);
  }
  let added = 0;
  for (const item of (detail.items || [])) if (addToActive(item.branch, String(item.crn))) added++;
  renderProgSelector();
  toast(added ? `${added} ${I18N.t('progEventAddedSuffix')}` : I18N.t('progEventAlreadyIn'), { kind: added ? 'ok' : 'warn' });
  render();
}

// --- program yönetimi ---

function progNew() {
  ghostSwap = null;
  const ps = loadPrograms();
  const id = Math.max(0, ...ps.programs.map((p) => p.id)) + 1;
  const name = `${I18N.t('progNewProgramWord')} ${ps.programs.length + 1}`;
  ps.programs.push({ id, name, items: [] });
  ps.active = id;
  savePrograms(ps);
  renderProgSelector();
  toast(I18N.lang === 'en' ? `New schedule "${name}" created` : `Yeni program "${name}" oluşturuldu`);
}
function progCopy() {
  ghostSwap = null;
  const ps = loadPrograms();
  const p = ps.programs.find((x) => x.id === ps.active);
  if (!p) return;
  const id = Math.max(0, ...ps.programs.map((x) => x.id)) + 1;
  ps.programs.push({ id, name: p.name + I18N.t('progCopySuffix'), items: JSON.parse(JSON.stringify(p.items)) });
  ps.active = id;
  savePrograms(ps);
  renderProgSelector();
  toast(I18N.t('progCopiedProgramToast'));
}
function progDel() {
  const ps = loadPrograms();
  if (ps.programs.length <= 1) { toast(I18N.t('progMinOneProgram'), { kind: 'warn' }); return; }
  const i = ps.programs.findIndex((x) => x.id === ps.active);
  if (i < 0) return;
  // Native confirm yerine stillenmiş onay (Critique P2 — tema dışı diyalog yok).
  const en = I18N.lang === 'en';
  confirmDialog({
    title: I18N.t('progDeleteConfirmTitle'),
    message: en ? `Delete "${ps.programs[i].name}"?` : `"${ps.programs[i].name}" silinsin mi?`,
    okLabel: en ? 'Delete' : 'Sil',
    danger: true,
  }).then((yes) => {
    if (!yes) return;
    ghostSwap = null;
    ps.programs.splice(i, 1);
    ps.active = ps.programs[0].id;
    savePrograms(ps);
    renderProgSelector();
    toast(I18N.t('progDeleteToast'));
  });
}
function progRename() {
  const ps = loadPrograms();
  const p = ps.programs.find((x) => x.id === ps.active);
  if (!p) return;
  promptDialog({
    title: I18N.t('progRenameConfirmTitle'),
    message: I18N.t('progRenameConfirmMsg'),
    value: p.name,
    validate: (v) => v.trim().length > 0,
  }).then((name) => {
    if (name == null) return;
    p.name = name.trim();
    savePrograms(ps);
    renderProgSelector();
    toast(I18N.t('progRenamedToast'));
  });
}

// --- ders ekleme (bölüm → ders → CRN zinciri) ---

let rowIdx = 0;
function addRowEntry() {
  const wrap = $('#p-rows');
  const id = ++rowIdx;
  const div = document.createElement('div');
  div.className = 'p-row';
  div.dataset.id = id;
  div.innerHTML = `
    <select class="p-row-branch" data-id="${id}"><option value="">${esc(I18N.t('progSelectBranchOption'))}</option></select>
    <select class="p-row-course" data-id="${id}" disabled><option value="">${esc(I18N.t('progSelectCourseOption'))}</option></select>
    <select class="p-row-crn" data-id="${id}" disabled><option value="">${esc(I18N.t('progSelectCRNOption'))}</option></select>
    <button type="button" class="p-row-del p-danger" data-id="${id}">${esc(I18N.t('progDeleteCourseBtn'))}</button>`;
  wrap.appendChild(div);
  const branchSel = div.querySelector('.p-row-branch');
  const branches = [...new Set(rows.map((r) => r[3]))].sort();
  branchSel.innerHTML = `<option value="">${esc(I18N.t('progSelectBranchOption'))}</option>` +
    branches.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
  branchSel.addEventListener('change', () => fillCourseSelect(id, branchSel.value));
  div.querySelector('.p-row-del').addEventListener('click', () => div.remove());
  branchSel.focus();
}

function fillCourseSelect(id, branch) {
  const div = document.querySelector(`.p-row[data-id="${id}"]`);
  if (!div) return;
  const courseSel = div.querySelector('.p-row-course');
  const crnSel = div.querySelector('.p-row-crn');
  courseSel.innerHTML = `<option value="">${esc(I18N.t('progSelectCourseOption'))}</option>`;
  crnSel.innerHTML = `<option value="">${esc(I18N.t('progSelectCRNOption'))}</option>`;
  courseSel.disabled = !branch;
  crnSel.disabled = true;
  if (!branch) return;
  const codes = [...new Set(rows.filter((r) => r[3] === branch).map((r) => r[1]))].sort();
  courseSel.innerHTML = `<option value="">${esc(I18N.t('progSelectCourseOption'))}</option>` +
    codes.map((c) => {
      const name = rows.find((r) => r[1] === c)?.[2] || '';
      return `<option value="${esc(c)}">${esc(c)} - ${esc(name)}</option>`;
    }).join('');
  courseSel.addEventListener('change', () => fillCRNSelect(id, branch, courseSel.value));
}

function fillCRNSelect(id, branch, code) {
  const div = document.querySelector(`.p-row[data-id="${id}"]`);
  if (!div) return;
  const crnSel = div.querySelector('.p-row-crn');
  crnSel.innerHTML = `<option value="">${esc(I18N.t('progSelectCRNOption'))}</option>`;
  crnSel.disabled = !code;
  if (!code) return;
  const secs = rows.filter((r) => r[3] === branch && r[1] === code);
  crnSel.innerHTML = `<option value="">${esc(I18N.t('progSelectCRNOption'))}</option>` +
    secs.map((r) => { const [cap, enr] = effectiveQuota(r); return `<option value="${esc(r[0])}">${esc(r[0])}: ${esc(r[5] || '·')} · ${esc(r[4] || '·')} · ${cap ? `${enr}/${cap}` : '·'}</option>`; }).join('');
  // CRN seçilince ekle ve satırı kaldır.
  crnSel.addEventListener('change', () => {
    if (!crnSel.value) return;
    const r = rows.find((x) => x[0] === crnSel.value);
    if (r) {
      const added = addToActive(r[3], r[0]);
      toast(added ? `${r[1]} ${I18N.t('prgAdded')}` : `${r[1]} ${I18N.t('prgDup')}`, { kind: added ? 'ok' : 'warn' });
      render();
      renderProgSelector();
    }
    div.remove();
  });
}

export async function onShow() {
  initProgram();
  if (!state.index) await indexReady;
  if (!state.index) {
    toast(I18N.t('toastVeriYok'), { kind: 'err' });
    return;
  }
  const params = new URLSearchParams(location.search);
  if (!term) {
    const sel = $('#p-term');
    sel.innerHTML = state.index.terms
      .filter((t) => !t.missing)
      .map((t) => `<option value="${t.slug}">${t.label}${t.live ? ` · ${I18N.t('termBadgeLive')}` : ''}</option>`).join('');
    sel.value = state.index.currentSlug;
    if (params.has('term')) {
      const want = params.get('term');
      if ([...sel.options].some((o) => o.value === want)) sel.value = want;
    }
    term = sel.value;
  }
  await loadTerm(term);
  if (params.has('crns') && !crnsApplied) {
    crnsApplied = true;
    const list = params.get('crns').split(',').map((s) => s.trim()).filter(Boolean);
    let added = 0;
    for (const crn of list) {
      const r = rows.find((x) => x[0] === crn);
      if (r && addToActive(r[3], crn)) added++;
    }
    if (added) toast(`${added} ${I18N.t('prgLoaded')}`);
  }
  renderProgSelector();
  render();
}

async function loadTerm(slug) {
  term = slug;
  ghostSwap = null;
  try {
    rows = await getJSON(`data/terms/${slug}/search.json`);
  } catch (e) {
    rows = [];
    toast(`${I18N.t('toastTermFail')} (${e.message})`, { kind: 'err' });
  }
  render();
}

function shortInstructor(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '-' || s === '—') return '';
  const parts = s.split(/\s*[,/]\s*/).map((p) => p.trim()).filter((p) => p && p !== '-');
  if (!parts.length) return '';
  return parts.length > 1 ? `${parts[0]} +${parts.length - 1}` : parts[0];
}

function search() {
  const q = fold($('#p-q').value.trim());
  const box = $('#p-results');
  if (q.length < 2) { hideResults(); return; }
  const hay = rows.map((r) => fold(`${r[0]} ${r[1]} ${r[2]} ${r[4]}`));
  hits = [];
  for (let i = 0; i < rows.length && hits.length < 12; i++) {
    if (looseIncludes(hay[i], q)) hits.push(rows[i]);
  }
  box.hidden = false;
  box.innerHTML = hits.map((r, idx) => {
    const [cap, enr] = effectiveQuota(r);
    const instr = shortInstructor(r[4]);
    const quota = cap ? `${enr}/${cap}` : '·';
    return `
    <button type="button" class="p-result" data-i="${idx}">
      <b>${esc(r[1])}</b><span>${esc(r[2])}</span>
      <em class="p-result-meta"><code class="p-result-crn" translate="no">CRN ${esc(r[0])}</code>${instr ? ` · ${esc(instr)}` : ''}</em>
      <em class="p-result-when">${esc(r[5] || '·')} · ${esc(quota)}</em>
    </button>`;
  }).join('') || `<p class="empty">${esc(I18N.t('emptyRow'))}</p>`;
}

function hideResults() {
  $('#p-results').hidden = true;
  $('#p-results').innerHTML = '';
}

function addRow(r) {
  const added = addToActive(r[3], r[0]);
  toast(added ? `${r[1]} ${I18N.t('prgAdded')}` : `${r[1]} ${I18N.t('prgDup')}`, { kind: added ? 'ok' : 'warn' });
  render();
  renderProgSelector();
}

function currentItems() {
  const recs = progItems();
  const items = [];
  for (const rec of recs) {
    const r = rows.find((x) => x[3] === rec.branch && x[0] === rec.crn);
    if (r) items.push({ rec, row: r });
  }
  return items;
}

// --- görünüm yardımcıları ---

const P_DAY_KEYS = ['dayMonday', 'dayTuesday', 'dayWednesday', 'dayThursday', 'dayFriday', 'daySaturday', 'daySunday'];
const P_DAY_ABBR_KEYS = ['progDayAbbrMon', 'progDayAbbrTue', 'progDayAbbrWed', 'progDayAbbrThu', 'progDayAbbrFri', 'progDayAbbrSat', 'progDayAbbrSun'];
const ICON_ALERT = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 8v5M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg>';
const ICON_MORE = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
const ICON_X = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';

const fmtMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fmtRange = (a, b) => `${fmtMin(a)}–${fmtMin(b)}`;
const dayIndex = (trDay) => P_DAYS.indexOf(trDay);
const dayName = (trDay) => { const i = dayIndex(trDay); return i >= 0 ? I18N.t(P_DAY_KEYS[i]) : trDay; };
const isFullRow = (row) => { const [cap, enr] = effectiveQuota(row); return cap > 0 && enr >= cap; };

function currentView() {
  return viewPref || (window.matchMedia(COMPACT_MQ).matches ? 'agenda' : 'grid');
}
function syncViewToggle() {
  const view = currentView();
  const grid = $('#p-gridview');
  const agenda = $('#p-agendaview');
  if (grid) grid.checked = view === 'grid';
  if (agenda) agenda.checked = view === 'agenda';
}

// Aynı gün içinde zaman aralığı örtüşen oturum çiftleri (farklı şubeler) ve
// şube başına çakışan günler. Kırmızı işaret YALNIZCA gerçek örtüşmede.
function findConflicts(t) {
  const pairs = [];
  const daysByKey = new Map();
  if (!t) return { pairs, daysByKey };
  const all = t.all;
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (a.day !== b.day || a.row === b.row) continue;
      if (!(a.start < b.end && b.start < a.end)) continue;
      pairs.push({ day: a.day, start: Math.max(a.start, b.start), end: Math.min(a.end, b.end), a, b });
      for (const s of [a, b]) {
        const key = fav.favKeyOf(s.row[3], s.row[0]);
        if (!daysByKey.has(key)) daysByKey.set(key, new Set());
        daysByKey.get(key).add(s.day);
      }
    }
  }
  pairs.sort((x, y) => dayIndex(x.day) - dayIndex(y.day) || x.start - y.start);
  return { pairs, daysByKey };
}

// Bir günün oturumlarını şeritlere yerleştirir. Şerit sayısı yalnızca birbirine
// değen oturum kümesi içinde paylaşılır: çakışan bloklar yan yana yarım genişlikte,
// aynı günün diğer blokları tam genişlikte kalır.
function placeDay(events) {
  const evs = events.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  let cluster = [];
  let lanes = [];
  let clusterEnd = -1;
  const flush = () => {
    const n = Math.max(1, lanes.length);
    for (const o of cluster) o.laneCount = n;
    cluster = [];
    lanes = [];
  };
  for (const ev of evs) {
    if (cluster.length && ev.start >= clusterEnd) { flush(); clusterEnd = -1; }
    let lane = lanes.findIndex((end) => end <= ev.start);
    if (lane === -1) { lane = lanes.length; lanes.push(ev.end); } else lanes[lane] = ev.end;
    const placed = { ...ev, lane, laneCount: 1 };
    cluster.push(placed);
    out.push(placed);
    clusterEnd = Math.max(clusterEnd, ev.end);
  }
  flush();
  for (const o of out) {
    if (o.isGhost) {
      o.conflict = Boolean(o.ghostConflict);
    } else {
      o.conflict = out.some((o2) => o2 !== o && !o2.isGhost && o2.row !== o.row && o.start < o2.end && o2.start < o.end);
    }
  }
  return out;
}

// Aktif dönemdeki satırlardan verilen dersin kaynak dışındaki zamanlı alternatif şubeleri.
export function alternativeTimedSections(allRows, code, sourceCrn, excludeCrns = null) {
  const src = String(sourceCrn);
  return (allRows || []).filter((r) => {
    if (r[1] !== code) return false;
    const crn = String(r[0]);
    if (crn === src) return false;
    if (excludeCrns && excludeCrns.has(crn)) return false;
    return parseWhen(r[5]).length > 0;
  });
}

function ghostCandidates(code, sourceCrn, activeCrns = null) {
  return alternativeTimedSections(rows, code, sourceCrn, activeCrns);
}

function sectionOverlapsRows(candidateRow, otherRows) {
  const candSessions = parseWhen(candidateRow[5]);
  if (!candSessions.length) return false;
  for (const other of otherRows) {
    for (const os of parseWhen(other[5])) {
      for (const cs of candSessions) {
        if (cs.day === os.day && cs.start < os.end && os.start < cs.end) return true;
      }
    }
  }
  return false;
}

function clearGhostSwap() {
  if (!ghostSwap) return;
  ghostSwap = null;
  render();
}

function applyGhostSwap(branch, candidateCrn) {
  if (!ghostSwap) return;
  const { code, sourceCrn } = ghostSwap;
  const before = progItems();
  const idx = before.findIndex((rec) => String(rec.crn) === String(sourceCrn));
  if (idx < 0) { clearGhostSwap(); return; }
  const next = before.map((rec, i) => (i === idx ? { ...rec, branch, crn: String(candidateCrn) } : rec));
  if (next[idx].backup && String(next[idx].backup) === String(candidateCrn)) delete next[idx].backup;
  ghostSwap = null;
  setProgItems(next);
  const addedRow = rows.find((r) => r[3] === branch && String(r[0]) === String(candidateCrn));
  const firstSession = addedRow ? parseWhen(addedRow[5])[0] : null;
  if (firstSession) {
    const di = P_DAYS.indexOf(firstSession.day);
    if (di >= 0) mobileDay = di;
  }
  renderProgSelector();
  toast(`${code} → CRN ${candidateCrn}`, {
    kind: 'ok',
    action: { label: I18N.t('progUndo'), fn: () => { setProgItems(before); renderProgSelector(); } },
  });
}

function renderGhostBar(candidates) {
  const grid = $('#p-grid');
  const parent = grid?.parentElement;
  if (!parent) return;
  let bar = parent.querySelector('.p-ghost-bar');
  if (!ghostSwap || !candidates.length) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'p-ghost-bar';
    bar.setAttribute('role', 'status');
    parent.insertBefore(bar, grid);
  }
  bar.innerHTML = `<span class="p-ghost-msg">${esc(I18N.t('progGhostBar', { code: ghostSwap.code, n: candidates.length }))}</span>`
    + `<button type="button" class="p-ghost-cancel">${esc(I18N.t('detailClose'))}</button>`;
  bar.querySelector('.p-ghost-cancel').addEventListener('click', clearGhostSwap);
}

function render() {
  const items = currentItems();
  const itemRows = items.map((i) => i.row);
  const activeCrns = new Set(itemRows.map((r) => String(r[0])));
  if (ghostSwap && (!itemRows.some((r) => r[1] === ghostSwap.code && String(r[0]) === String(ghostSwap.sourceCrn))
    || !ghostCandidates(ghostSwap.code, ghostSwap.sourceCrn, activeCrns).length)) {
    ghostSwap = null;
  }
  const t = buildTimetable(itemRows);
  const conflicts = findConflicts(t);
  $('#p-count').textContent = items.length;
  syncViewToggle();
  renderList(items, conflicts);
  renderConflicts(conflicts);
  renderGrid(itemRows, t);
  renderSummary(items, t);
  updateCredits(items);
  renderCredits(items); // satır başına "3 kr · 6 AKTS" (katalog asenkron)
  updateBookmarklet(items);
  const empty = items.length === 0;
  for (const id of ['p-clear', 'p-dl', 'p-print', 'p-csv', 'p-ics', 'p-share']) {
    const control = $(`#${id}`);
    if (control) control.disabled = empty;
  }
  const alt = $('#p-altfind');
  if (alt) {
    alt.disabled = items.length < 2;
    alt.setAttribute('aria-disabled', String(items.length < 2));
  }
}

// Çakışma uyarısı: düzenin üstünde, iki dersi saatleri ve CRN'leriyle adlandırır.
let lastConflictHtml = null;
function renderConflicts({ pairs }) {
  const box = $('#p-conflict');
  if (!box) return;
  let html = '';
  if (pairs.length) {
    const num = (v) => `<span class="num">${esc(v)}</span>`;
    const code = (v) => `<span class="code" translate="no">${esc(v)}</span>`;
    const lines = pairs.map((p) => I18N.t('progConflictLine', {
      day: esc(dayName(p.day)),
      overlap: num(fmtRange(p.start, p.end)),
      a: code(p.a.row[1]), aTime: num(fmtRange(p.a.start, p.a.end)), aCrn: num(p.a.row[0]),
      b: code(p.b.row[1]), bTime: num(fmtRange(p.b.start, p.b.end)), bCrn: num(p.b.row[0]),
    }));
    const body = lines.length === 1
      ? ` · ${lines[0]}.`
      : `<ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>`;
    html = `${ICON_ALERT}<div class="p-alert-body"><p><strong>${esc(I18N.t('progConflictTitle'))}</strong>${body} <span class="p-alert-hint">${esc(I18N.t('progConflictAltHint'))}</span></p><div class="p-alert-actions"><button type="button" class="btn-primary p-alert-cta" data-p-altfind>${esc(I18N.t('progAltFindBtn'))}</button></div></div>`;
  }
  // Aynı içerik yeniden yazılmaz: ekran okuyucu her render'da tekrar okumasın.
  if (html === lastConflictHtml) return;
  lastConflictHtml = html;
  box.innerHTML = html;
  box.hidden = !html;
}

// Seçili şube satırlarının altına küçük punto kredi/AKTS: "3 kr · 6 AKTS".
// Katalog verisi olmayan branşlar sessizce atlanır.
async function renderCredits(items) {
  const box = $('#p-list');
  if (!items.length) return;
  const cache = new Map();
  for (let i = 0; i < items.length; i++) {
    const { row } = items[i];
    const branch = row[3];
    let map = cache.get(branch);
    if (map === undefined) {
      map = await getJSON(`data/catalog/${branch}.json`).catch(() => null);
      cache.set(branch, map);
    }
    const c = map && map[row[1]] && map[row[1]].credits;
    const item = box.querySelector(`.p-item[data-idx="${i}"]`);
    if (!c || !item) continue;
    const en = I18N.lang === 'en';
    const parts = [];
    if (c.local != null) parts.push(`${trNum(c.local)} ${en ? 'cr' : 'kr'}`);
    if (c.ects) parts.push(`${trNum(c.ects)} ${I18N.t('progECTSWord')}`);
    if (!parts.length) continue;
    const small = document.createElement('small');
    small.className = 'p-cred';
    small.textContent = parts.join(' · ');
    const code = item.querySelector('.p-code');
    if (code && !code.querySelector('.p-cred')) code.appendChild(small);
  }
}

function renderList(items, conflicts) {
  const box = $('#p-list');
  const markFull = $('#p-full').checked;
  const en = I18N.lang === 'en';
  if (!items.length) {
    box.setAttribute('role', 'region');
    box.innerHTML = `<p class="empty">${esc(I18N.t('prgEmpty'))}</p>`;
    return;
  }
  box.setAttribute('role', 'table');
  const activeCrns = new Set(items.map(({ row }) => String(row[0])));
  const rowsHtml = items.map(({ rec, row }, idx) => {
    const [crn, code, name, branch, instructor, when] = row;
    const [cap, enr] = effectiveQuota(row);
    const full = cap > 0 && enr >= cap;
    const key = fav.favKeyOf(branch, crn);
    const speed = fillSpeedNote(crn);
    const kind = specialSectionKind(row);
    const kindLabel = kind ? I18N.t(kind === 'extra-exam' ? 'courseExtraExamBadge' : 'courseGraduationBadge') : '';
    const sessions = parseWhen(when);
    const timeLabel = sessions.length
      ? sessions.map((s) => `${dayName(s.day)} ${fmtRange(s.start, s.end)}`).join(' · ')
      : when || (kind === 'extra-exam'
        ? I18N.t('progExtraExamUntimed')
        : kind === 'graduation' ? I18N.t('progGraduationUntimed') : I18N.t('progTimeUnknown'));
    const cfDays = conflicts.daysByKey.get(key);
    const cfLabel = cfDays
      ? I18N.t('progItemConflict', { days: [...cfDays].sort((a, b) => dayIndex(a) - dayIndex(b)).map(dayName).join(', ') })
      : '';
    const instr = instructor && instructor !== '-' ? instructor : I18N.t('progInstructorUnknown');
    const hasAlts = ghostCandidates(code, crn, activeCrns).length > 0;
    const isSwapping = Boolean(ghostSwap && ghostSwap.code === code && String(ghostSwap.sourceCrn) === String(crn));
    return `<div class="p-item${markFull && full ? ' p-full' : ''}${cfDays ? ' is-conflict' : ''}" role="row" draggable="true" data-idx="${idx}" data-key="${esc(key)}">
      <div class="p-item-main" role="cell">
        <div class="p-code"><span class="code" translate="no">${esc(code)}</span> <span class="p-name">${esc(name)}</span>${kindLabel ? ` <span class="section-kind-badge ${kind}">${esc(kindLabel)}</span>` : ''}</div>
        <div class="p-crn"><span class="crn" translate="no">CRN ${esc(crn)}</span> · <span class="p-instructor">${esc(instr)}</span>${rec.backup ? ` <small class="p-backup">${esc(I18N.t('progBackupPrefix'))}: <span class="crn">${esc(rec.backup)}</span></small>` : ''}</div>
        <div class="p-when when${kind && !when ? ' p-when-special' : ''}">${esc(timeLabel)}</div>
        ${speed ? `<div class="p-speed">${esc(speed)}</div>` : ''}
        ${cfLabel ? `<div class="p-cf">${esc(cfLabel)}</div>` : ''}
      </div>
      <div class="p-item-side" role="cell">
        <span class="p-fill num">${cap ? quotaDisplay(cap, enr) : '·'}</span>
        <span class="p-item-acts">
          ${hasAlts ? `<button type="button" class="p-swap-btn${isSwapping ? ' active' : ''}" data-swap-code="${esc(code)}" data-swap-crn="${esc(crn)}" aria-pressed="${isSwapping}" aria-label="${esc(I18N.t('progSwapSectionAria', { code }))}" title="${esc(I18N.t('progSwapSection'))}">⇄</button>` : ''}
          <button type="button" class="p-remove" data-remove="${esc(key)}" aria-label="${en ? `Remove ${esc(code)} from schedule` : `${esc(code)} dersini programdan çıkar`}" title="${esc(I18N.t('progRemoveBtn'))}">${ICON_X}</button>
          <button type="button" class="p-menu" data-menu="${esc(key)}" aria-label="${en ? `More actions for ${esc(code)}` : `${esc(code)} için diğer eylemler`}" aria-haspopup="menu" aria-expanded="false">${ICON_MORE}</button>
        </span>
        <div class="p-menu-pop" data-pop="${esc(key)}" hidden></div>
      </div>
    </div>`;
  }).join('');
  box.innerHTML = `
    <div class="p-list-head" role="row">
      <span role="columnheader">${esc(I18N.t('progColHeadCourse'))}</span>
      <span role="columnheader">${esc(I18N.t('progColHeadQuota'))}</span>
    </div>${rowsHtml}`;

  box.querySelectorAll('.p-item').forEach((item) => {
    const idx = Number(item.dataset.idx);
    const { row } = items[idx];
    item.addEventListener('click', (ev) => {
      if (ev.target.closest('button, .p-menu-pop')) return;
      openDetail(row, term);
    });
    item.addEventListener('dragstart', (ev) => {
      dragFrom = idx;
      item.classList.add('drag');
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', String(idx));
    });
    item.addEventListener('dragover', (ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; item.classList.add('over'); });
    item.addEventListener('dragleave', () => item.classList.remove('over'));
    item.addEventListener('drop', (ev) => {
      ev.preventDefault();
      item.classList.remove('over');
      const from = Number(ev.dataTransfer.getData('text/plain') || dragFrom);
      reorderSchedule(from, idx);
    });
    item.addEventListener('dragend', () => { item.classList.remove('drag', 'over'); dragFrom = null; });
  });

  box.querySelectorAll('.p-swap-btn').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const code = btn.dataset.swapCode;
      const crn = btn.dataset.swapCrn;
      if (ghostSwap && ghostSwap.code === code && String(ghostSwap.sourceCrn) === String(crn)) {
        clearGhostSwap();
      } else {
        ghostSwap = { code, sourceCrn: crn };
        render();
        document.querySelector('.p-ghost-bar')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  });

  box.querySelectorAll('.p-remove').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      removeScheduleItem(btn.dataset.remove);
    });
  });

  box.querySelectorAll('.p-menu').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const key = btn.dataset.menu;
      const pop = box.querySelector(`[data-pop="${key}"]`);
      if (openMenuKey === key && !pop.hidden) { closeMenus(); return; }
      closeMenus();
      openMenuKey = key;
      pop.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      const rec = items.find((it) => fav.favKeyOf(it.rec.branch, it.rec.crn) === key);
      const menuRow = rec?.row;
      pop.innerHTML = `
        <button type="button" data-act="detail" data-key="${key}">${esc(I18N.t('prgMenuDetail'))}</button>
        <button type="button" data-act="copy-crn" data-key="${key}">${esc(I18N.t('prgMenuCopy'))}</button>
        <button type="button" data-act="copy-code" data-key="${key}">${esc(en ? 'Copy course code' : 'Ders kodunu kopyala')}</button>
        ${menuRow && menuRow[4] && menuRow[4] !== '-' ? `<button type="button" data-act="copy-instructor" data-key="${key}">${esc(en ? 'Copy instructor' : 'Öğretim üyesini kopyala')}</button>` : ''}
        <button type="button" data-act="obs" data-key="${key}">${esc(I18N.t('prgMenuObs'))}</button>
        ${rec && rec.rec.backup
          ? `<button type="button" data-act="rmbackup" data-key="${key}">${esc(I18N.t('progMenuRemoveBackup'))}</button>`
          : `<button type="button" data-act="backup" data-key="${key}">${esc(I18N.t('progMenuSetBackup'))}</button>`}
        <button type="button" data-act="remove" class="p-danger" data-key="${key}">${esc(I18N.t('prgMenuRemove'))}</button>`;
      wireMenuActions(pop);
      pop.querySelector('button')?.focus();
    });
  });
}

function wireMenuActions(pop) {
  pop.querySelectorAll('[data-act]').forEach((b) => {
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const actionKey = b.dataset.key;
      const [br, cr] = actionKey.split('|');
      const row = rows.find((x) => x[3] === br && x[0] === cr);
      if (b.dataset.act === 'remove') {
        removeScheduleItem(actionKey);
      } else if (b.dataset.act.startsWith('copy-')) {
        const value = b.dataset.act === 'copy-crn' ? cr : (b.dataset.act === 'copy-code' ? row?.[1] : row?.[4]);
        const label = b.dataset.act === 'copy-crn' ? 'CRN' : (b.dataset.act === 'copy-code' ? I18N.t('progCourseCodeCopyLabel') : I18N.t('progInstructorCopyLabel'));
        if (value) copyText(value).then((ok) => toast(ok ? (I18N.lang === 'en' ? `${label} copied` : `${label} kopyalandı`) : I18N.t('progCopyFailed'), { kind: ok ? 'ok' : 'warn' }));
      } else if (b.dataset.act === 'detail') {
        if (row) openDetail(row, term);
      } else if (b.dataset.act === 'obs') {
        window.open('https://obs.itu.edu.tr/public/DersProgram', '_blank', 'noopener');
      } else if (b.dataset.act === 'backup') {
        setBackup(br, cr);
      } else if (b.dataset.act === 'rmbackup') {
        removeBackup(br, cr);
      }
      closeMenus();
    });
  });
}

function removeScheduleItem(key) {
  const before = progItems();
  const removed = before.find((rec) => fav.favKeyOf(rec.branch, rec.crn) === key);
  if (!removed) return;
  setProgItems(before.filter((rec) => fav.favKeyOf(rec.branch, rec.crn) !== key));
  renderProgSelector();
  toast(`${removed.crn} ${I18N.t('prgRemoved')}`, {
    action: { label: I18N.t('progUndo'), fn: () => { setProgItems(before); renderProgSelector(); } },
  });
}

function reorderSchedule(from, to) {
  if (from === to) return;
  const items = currentItems();
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) return;
  const moved = items[from].rec;
  const vis = currentItems().map((i) => i.rec);
  vis.splice(from, 1);
  vis.splice(to, 0, moved);
  setProgItems(vis);
  render();
  toast(I18N.t('prgOrdered'));
}

// Renk atama: aynı ders kodu aynı rengi kullanır (sabit), çakışma kırmızı kenar.
const colorFor = (() => {
  const map = new Map();
  let next = 0;
  return (code) => {
    if (!map.has(code)) { map.set(code, PASTELS[next % PASTELS.length]); next++; }
    return map.get(code);
  };
})();

// Blok zeminine göre okunur yazı rengi: koyu (#1e2b23) ve açık (#fff) metinden
// WCAG kontrast oranı yüksek olanı seçer (≥4.5:1 hedeflenir).
function fgFor(hex) {
  const L = lumOf(hex);
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.074 ? '#ffffff' : '#1e2b23';
}

// WCAG göreli parlaklık (0..1).
function lumOf(hex) {
  const h = String(hex).replace('#', '');
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const r = lin(parseInt(h.slice(0, 2), 16) / 255);
  const g = lin(parseInt(h.slice(2, 4), 16) / 255);
  const b = lin(parseInt(h.slice(4, 6), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Haftalık ızgara ya da gün gün liste. Veri ve eylemler (detay, sağ tık menüsü,
// çıkarma) iki görünümde de aynı şube satırlarından çözülür.
function renderGrid(itemRows, t) {
  const wrap = $('#p-grid');
  if (!wrap) return;
  placedRefs = [];
  const activeCrns = new Set(itemRows.map((r) => String(r[0])));
  const candidates = ghostSwap ? ghostCandidates(ghostSwap.code, ghostSwap.sourceCrn, activeCrns) : [];
  const otherRows = ghostSwap ? itemRows.filter((r) => String(r[0]) !== String(ghostSwap.sourceCrn)) : [];
  const ghostSessions = [];
  for (const cand of candidates) {
    const conflictsOther = sectionOverlapsRows(cand, otherRows);
    for (const s of parseWhen(cand[5])) {
      ghostSessions.push({ ...s, row: cand, where: cand[11] || '', isGhost: true, ghostConflict: conflictsOther });
    }
  }
  renderGhostBar(candidates);
  // Zaman bilgisi olmayan şubeyi sessizce yutma — ızgaranın altına not düş (G).
  const noTime = itemRows.filter((r) => !parseWhen(r[5]).length && !specialSectionKind(r));
  const specialUntimed = itemRows.filter((r) => !parseWhen(r[5]).length && specialSectionKind(r));
  const noTimeNote = noTime.length
    ? `<p class="tt-no-time">${noTime.length} ${I18N.t('progNoTimeWarningPrefix')}: ${noTime.map((r) => `${esc(r[1])} (${esc(r[0])})`).join(', ')}</p>`
    : '';
  const specialNote = specialUntimed.length
    ? `<div class="tt-special-records"><b>${esc(I18N.t('progSpecialUntimedPrefix'))}</b>${specialUntimed.map((r) => {
      const kind = specialSectionKind(r);
      const detail = I18N.t(kind === 'extra-exam' ? 'progExtraExamUntimed' : 'progGraduationUntimed');
      return `<span><strong>${esc(r[1])}</strong> (${esc(r[0])}) · ${esc(detail)}</span>`;
    }).join('')}</div>`
    : '';
  if (!itemRows.length) {
    wrap.innerHTML = `<p class="empty p-grid-empty">${esc(I18N.t('prgEmpty'))}</p>`;
    return;
  }
  const scheduledSessions = t?.all || [];
  if (!scheduledSessions.length && !ghostSessions.length) {
    wrap.innerHTML = specialNote + (noTime.length ? `<p class="empty">${esc(I18N.t('prgNoTime'))}</p>` : '') + noTimeNote;
    return;
  }

  const allDisplaySessions = [...scheduledSessions, ...ghostSessions];
  // Görünür günler: seçili şubelerin hiçbiri hafta sonuna denk gelmiyorsa CMT/PAZ
  // gizlenir; "hafta sonu" ile açılabilir (D).
  const hasDay = P_DAYS.map((d) => allDisplaySessions.some((s) => s.day === d));
  const weekIdx = showWeekend || hasDay[5] || hasDay[6] ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4];
  const byDay = P_DAYS.map(() => []);
  for (const s of allDisplaySessions) {
    const di = dayIndex(s.day);
    if (di >= 0) byDay[di].push(s);
  }
  const markFull = Boolean($('#p-full')?.checked);
  const fullTag = (row) => (markFull && isFullRow(row) ? ` · <span class="p-full-tag">${esc(I18N.t('progFullWord'))}</span>` : '');

  if (currentView() === 'agenda' && !ghostSessions.length) {
    renderAgenda(wrap, { hasDay, weekIdx, byDay, fullTag, notes: specialNote + noTimeNote });
    return;
  }

  // Izgara aralığı içeriğe göre daralır (ilk dersin saat başından son dersin
  // bittiği saate); "Tüm gün" açıksa en az 07:00-23:00 (D).
  const first = Math.min(...allDisplaySessions.map((s) => s.start));
  const last = Math.max(...allDisplaySessions.map((s) => s.end));
  let startH = Math.floor(first / 60);
  let endH = Math.ceil(last / 60);
  if (showFullDay) { startH = Math.min(7, startH); endH = Math.max(23, endH); }
  if (endH <= startH) endH = startH + 1;
  const HOUR = 56;
  const base = startH * 60;
  const height = (endH - startH) * HOUR;
  const y = (m) => ((m - base) / 60) * HOUR;

  const now = new Date();
  const todayIdx = (now.getDay() + 6) % 7; // Pzt=0 … Paz=6
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const showNow = term === state.index?.currentSlug && weekIdx.includes(todayIdx)
    && nowMin >= base && nowMin < endH * 60;

  const hours = [];
  for (let h = startH; h <= endH; h++) hours.push(h);
  let html = `<p class="tt-note"><b>${scheduledSessions.length}</b> ${esc(I18N.t('prgSessions'))} · <b>${itemRows.length}</b> ${esc(I18N.t('prgSube'))}</p>`;
  html += `<div class="p-wk" role="region" aria-label="${esc(I18N.t('progGridRegionAria'))}" tabindex="0">`;
  html += `<div class="p-wk-in" style="--p-days:${weekIdx.length}">`;
  html += `<div class="p-wk-head"><span aria-hidden="true"></span>${weekIdx.map((di) => `<span>${esc(dayName(P_DAYS[di]))}</span>`).join('')}</div>`;
  html += `<div class="p-wk-body" style="height:${height}px">`;
  html += `<div class="p-wk-hours num" aria-hidden="true">${hours.map((h) => `<span style="top:${(h - startH) * HOUR}px">${fmtMin(h * 60)}</span>`).join('')}</div>`;
  for (const di of weekIdx) {
    html += `<div class="p-wk-day${di >= 5 ? ' is-weekend' : ''}">`;
    html += hours.slice(1, -1).map((h) => `<i class="p-wk-line" style="top:${(h - startH) * HOUR}px"></i>`).join('');
    // Şu anki zaman çizgisi (C): vurgu rengi, kırmızı çakışma için ayrıldı.
    if (showNow && di === todayIdx) html += `<div class="tt-now" style="top:${y(nowMin)}px" role="presentation"></div>`;
    for (const p of placeDay(byDay[di])) {
      const top = y(p.start);
      const h = Math.max(22, y(p.end) - top);
      const w = 100 / p.laneCount;
      const instructor = p.row[4] && p.row[4] !== '-' ? p.row[4] : '';
      if (p.isGhost) {
        const [cap, enr] = effectiveQuota(p.row);
        const quotaText = cap ? `${enr}/${cap}` : '·';
        const ghostTooltip = [p.row[1], `CRN ${p.row[0]}`, fmtRange(p.start, p.end), instructor, p.where, quotaText,
          p.conflict ? I18N.t('progConflictTitle') : ''].filter(Boolean).join(' · ');
        html += `<button type="button" class="tt-block p-ghost${p.conflict ? ' is-conflict' : ''}${h < 52 ? ' is-short' : ''}" data-ghost-crn="${esc(p.row[0])}" data-ghost-branch="${esc(p.row[3])}" style="top:${top}px;height:${h}px;left:calc(${p.lane * w}% + 2px);width:calc(${w}% - 4px);--p-course:${colorFor(p.row[1])}" title="${esc(ghostTooltip)}">
          <b class="code" translate="no">${esc(p.row[1])}</b>
          <span class="when">${fmtRange(p.start, p.end)}</span>
          <span class="p-wk-room"><span class="crn" translate="no">CRN ${esc(p.row[0])}</span> · <span class="num">${esc(quotaText)}</span></span>
          ${p.conflict ? `<span class="p-wk-cf">${esc(I18N.t('progConflictTitle'))}</span>` : ''}
        </button>`;
        continue;
      }
      const tooltip = [p.row[1], p.row[2], fmtRange(p.start, p.end), instructor, p.where, `CRN ${p.row[0]}`,
        p.conflict ? I18N.t('progConflictTitle') : ''].filter(Boolean).join(' · ');
      const isSwapSource = Boolean(ghostSwap && String(p.row[0]) === String(ghostSwap.sourceCrn));
      placedRefs.push(p.row);
      html += `<button type="button" class="tt-block${p.conflict ? ' tt-block-conf' : ''}${isSwapSource ? ' p-swap-source' : ''}${h < 52 ? ' is-short' : ''}" data-crn="${esc(p.row[0])}"${isSwapSource ? ' aria-pressed="true"' : ''} style="top:${top}px;height:${h}px;left:calc(${p.lane * w}% + 2px);width:calc(${w}% - 4px);--p-course:${colorFor(p.row[1])}" title="${esc(tooltip)}">
        <b class="code" translate="no">${esc(p.row[1])}</b>
        <span class="when">${fmtRange(p.start, p.end)}</span>
        <span class="p-wk-room">${p.where ? esc(p.where) : `CRN ${esc(p.row[0])}`}${fullTag(p.row)}</span>
        ${p.conflict ? `<span class="p-wk-cf">${esc(I18N.t('progConflictTitle'))}</span>` : ''}
      </button>`;
    }
    html += `</div>`;
  }
  html += `</div></div></div>`;
  html += specialNote + noTimeNote;
  wrap.innerHTML = html;

  wrap.querySelectorAll('.tt-block:not(.p-ghost)').forEach((b, i) => {
    const row = placedRefs[i];
    b.addEventListener('click', () => {
      if (ghostSwap && String(row[0]) === String(ghostSwap.sourceCrn)) {
        clearGhostSwap();
        return;
      }
      const alts = ghostCandidates(row[1], row[0], activeCrns);
      if (alts.length > 0) {
        ghostSwap = { code: row[1], sourceCrn: String(row[0]) };
        render();
      } else {
        if (ghostSwap) clearGhostSwap();
        openDetail(row, term);
      }
    });
    b.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      openGridContextMenu(row, b, ev.clientX, ev.clientY);
    });
    b.addEventListener('keydown', (ev) => {
      if ((ev.shiftKey && ev.key === 'F10') || ev.key === 'ContextMenu') {
        ev.preventDefault();
        const rect = b.getBoundingClientRect();
        openGridContextMenu(row, b, rect.left + Math.min(rect.width, 40), rect.top + 28);
      }
    });
  });

  wrap.querySelectorAll('.tt-block.p-ghost').forEach((b) => {
    b.addEventListener('click', () => applyGhostSwap(b.dataset.ghostBranch, b.dataset.ghostCrn));
  });
}

// Gün gün görünüm: her günün oturumları saat sırasıyla, boş günde "Ders yok".
// Dar ekranda (≤600px) gün sekmeleriyle tek gün gösterilir; sekme oturum boyunca
// kalıcıdır ve yeni eklenen şubenin ilk gününe atlar (bkz. addToActive).
function renderAgenda(wrap, { hasDay, weekIdx, byDay, fullTag, notes }) {
  let dayIdx = weekIdx;
  let tabsHtml = '';
  if (window.matchMedia(COMPACT_MQ).matches) {
    const todayIdx = (new Date().getDay() + 6) % 7;
    if (mobileDay == null || !weekIdx.includes(mobileDay)) {
      mobileDay = hasDay[todayIdx] ? todayIdx : (weekIdx.find((i) => hasDay[i]) ?? weekIdx[0]);
    }
    dayIdx = [mobileDay];
    tabsHtml = `<div class="tt-daytabs" role="tablist" aria-label="${esc(I18N.t('progDaySelectAria'))}">${weekIdx.map((di) => `
      <button type="button" role="tab" aria-selected="${di === mobileDay}" aria-controls="p-agenda" class="tt-daytab${di === mobileDay ? ' active' : ''}${hasDay[di] ? ' has-session' : ''}" data-day="${di}" aria-label="${esc(dayName(P_DAYS[di]))}">${esc(I18N.t(P_DAY_ABBR_KEYS[di]))}</button>`).join('')}</div>`;
  }
  const sessions = [];
  const days = dayIdx.map((di) => {
    const list = placeDay(byDay[di]).sort((a, b) => a.start - b.start || a.end - b.end);
    const body = list.length ? list.map((s) => {
      const i = sessions.push(s) - 1;
      return `<button type="button" class="p-agenda-session${s.conflict ? ' is-conflict' : ''}" data-session="${i}">
        <span class="p-agenda-time when">${fmtRange(s.start, s.end)}</span>
        <span class="p-agenda-body"><b class="code" translate="no">${esc(s.row[1])}</b> <span class="p-agenda-name">${esc(s.row[2])}</span>${fullTag(s.row)}${s.conflict ? `<span class="p-agenda-conflict">${esc(I18N.t('progConflictTitle'))}</span>` : ''}</span>
        <span class="p-agenda-room">${esc(s.where || `CRN ${s.row[0]}`)}</span>
      </button>`;
    }).join('') : `<p class="p-agenda-empty">${esc(I18N.t('progAgendaEmptyDay'))}</p>`;
    return `<section class="p-agenda-day"><h3>${esc(dayName(P_DAYS[di]))}</h3>${body}</section>`;
  }).join('');
  wrap.innerHTML = `${tabsHtml}<div id="p-agenda" class="p-agenda"${tabsHtml ? ' role="tabpanel" aria-live="polite"' : ''}>${days}</div>${notes}`;
  wrap.querySelectorAll('.tt-daytab').forEach((btn) => btn.addEventListener('click', () => {
    mobileDay = Number(btn.dataset.day);
    render();
    wrap.querySelector(`.tt-daytab[data-day="${mobileDay}"]`)?.focus({ preventScroll: true });
  }));
  wrap.querySelectorAll('[data-session]').forEach((btn) => btn.addEventListener('click', () => openDetail(sessions[Number(btn.dataset.session)].row, term)));
}

function openGridContextMenu(row, trigger, x, y) {
  closeGridContextMenu(false);
  const key = fav.favKeyOf(row[3], row[0]);
  const menu = document.createElement('div');
  menu.className = 'tt-context-menu';
  menu.setAttribute('role', 'menu');
  const en = I18N.lang === 'en';
  menu.setAttribute('aria-label', `${row[1]} ${en ? 'actions' : 'işlemleri'}`);
  menu.innerHTML = `
    <p><b>${esc(row[1])}</b><span>CRN ${esc(row[0])}</span></p>
    <button type="button" role="menuitem" data-act="detail" data-key="${esc(key)}">${esc(I18N.t('prgMenuDetail'))}</button>
    <button type="button" role="menuitem" data-act="copy" data-key="${esc(key)}">${esc(I18N.t('prgMenuCopy'))}</button>
    <button type="button" role="menuitem" data-act="obs" data-key="${esc(key)}">${esc(I18N.t('prgMenuObs'))}</button>
    <button type="button" role="menuitem" class="danger" data-act="remove" data-key="${esc(key)}">${esc(I18N.t('prgMenuRemove'))}</button>`;
  document.body.appendChild(menu);
  gridContextMenu = menu;
  gridContextReturnFocus = trigger;
  wireMenuActions(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - rect.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - rect.height - 8))}px`;
  menu.querySelector('button')?.focus();
  menu.addEventListener('keydown', (ev) => {
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      items[(at + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  });
  setTimeout(() => document.addEventListener('pointerdown', gridContextOutside, { once: true }), 0);
}

function gridContextOutside(ev) {
  if (!gridContextMenu?.contains(ev.target)) closeGridContextMenu(false);
}

function closeGridContextMenu(restoreFocus) {
  if (!gridContextMenu) return;
  gridContextMenu.remove();
  gridContextMenu = null;
  if (restoreFocus) gridContextReturnFocus?.focus();
  gridContextReturnFocus = null;
}

let placedRefs = [];

// Çakışma dışındaki program notları (dolu şube, bina/kampüs geçişi, final
// çakışması, vize yoğunluğu). Ders çakışması #p-conflict uyarısındadır.
function renderSummary(items, t) {
  const box = $('#p-summary');
  const full = items.filter(({ row }) => isFullRow(row)).length;
  let html = '';
  if (full) html += `<p class="p-warn">${full} ${esc(I18N.t('prgFullBadge'))}</p>`;
  const buildingGaps = t ? buildingGapWarnings(t.all) : [];
  if (buildingGaps.length) {
    const campusCount = buildingGaps.filter((g) => g.kind === 'campus').length;
    const heading = campusCount ? I18N.t('prgCampusGap') : I18N.t('prgBuildingGap');
    html += `<p class="p-building-warn">${esc(heading)}</p><ul class="p-building-list">${buildingGaps.map((g) => {
      const from = g.fromCampus ? `${g.fromWhere} · ${g.fromCampus}` : g.fromWhere;
      const to = g.toCampus ? `${g.toWhere} · ${g.toCampus}` : g.toWhere;
      return `<li>${esc(g.fromCode)} (${esc(from)}) → ${esc(g.toCode)} (${esc(to)}): ${esc(I18N.t('prgTransitionGapDetail', { gap: g.gap, required: g.required }))}</li>`;
    }).join('')}</ul>`;
  }
  box.innerHTML = html;
  // Asenkron notlar yalnızca en son render'a eklenir (art arda render'da çift yazılmasın).
  const gen = ++summaryGen;
  // Faz 4.1: final çakışması — exams verisi yüklenmişse asenkron ekler.
  loadFinalsNote(items, box, gen);
  // Faz 4.2: vize haftası yoğunluğu — katalog planlarından asenkron sayar.
  loadMidtermNote(items, box, gen);
}

let summaryGen = 0;
const finalsCache = new Map();
async function loadFinalsNote(items, box, gen) {
  try {
    const slug = term;
    if (!slug) return;
    if (!finalsCache.has(slug)) {
      const list = state.index?.exams;
      const hasExam = !Array.isArray(list) || list.includes(slug);
      finalsCache.set(slug, hasExam ? await getJSON(`data/exams/${slug}.json`).catch(() => null) : null);
    }
    const sched = finalsCache.get(slug);
    const exams = sched ? sched.exams : null;
    const crns = items.map((i) => i.row[0]);
    const conf = finalsConflict(exams, crns);
    if (!conf.length || gen !== summaryGen) return;
    const pairs = conf.map(([a, b]) => `${esc(a.code)} × ${esc(b.code)} (${esc(a.date)} ${esc(a.time)})`);
    const wrap = document.createElement('div');
    wrap.className = 'p-conf';
    wrap.innerHTML = `${esc(I18N.t('progFinalConflictPrefix'))}<ul class="p-conf-list">${pairs.map((p) => `<li>${p}</li>`).join('')}</ul>`;
    box.appendChild(wrap);
  } catch { /* finals verisi yoksa sessiz */ }
}

// Katalogdaki haftalık konulardan ara sınav haftalarını sayar: "Hafta 7 (4)".
// course-detail.js'teki vize deseniyle aynı (/ara\s*sınav/i). Saf — test edilebilir.
export function midtermWeeks(records) {
  const counts = new Map();
  for (const rec of records || []) {
    for (const topic of rec?.weeklyTopics || []) {
      if (!/ara\s*sınav/i.test(topic)) continue;
      const week = (String(topic).split(' · ')[0] || topic).trim();
      counts.set(week, (counts.get(week) || 0) + 1);
    }
  }
  return counts;
}

// Faz 4.2: seçili şubelerin katalog planlarından "Vize yoğunluğu" satırı üretir.
// Katalog/branş dosyası yoksa sessizce atlanır (creditTotals deseni).
let midtermCache = new Map();
async function loadMidtermNote(items, box, gen) {
  try {
    const records = [];
    for (const { row } of items) {
      const branch = row[3];
      if (!midtermCache.has(branch)) {
        midtermCache.set(branch, await getJSON(`data/catalog/${branch}.json`).catch(() => null));
      }
      const map = midtermCache.get(branch);
      if (map && map[row[1]]) records.push(map[row[1]]);
    }
    const mw = midtermWeeks(records);
    if (!mw.size || gen !== summaryGen) return;
    const parts = [...mw.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
      .map(([k, n]) => `${k} (${n})`).join(' · ');
    const wrap = document.createElement('div');
    // Vize yoğunluğu bir çakışma değil, bilgi notu: kırmızı değil nötr.
    wrap.className = 'p-note';
    wrap.innerHTML = `${esc(I18N.t('progMidtermIntensityPrefix'))} ${esc(parts)}`;
    box.appendChild(wrap);
  } catch { /* katalog yoksa sessiz */ }
}

let creditsGen = 0;
function updateCredits(items) {
  // Kredi ve AKTS ayrı: "Toplam 12,5 kredi · 15 AKTS". Katalog verisi yoksa
  // dürüstçe "·" kalır. AKTS 30'u aşınca nötr amber rozet (kırmızı çakışma için).
  const el = $('#p-credits-val');
  const gen = ++creditsGen;
  const ps = loadPrograms();
  const p = ps.programs.find((x) => x.id === ps.active);
  if (p && p.credits != null) { el.textContent = p.credits; return; }
  el.textContent = items.length ? '·' : I18N.t('progZeroCredits');
  if (!items.length) return;
  creditTotals(items).then((r) => {
    if (gen !== creditsGen) return;
    if (!r.ectsKnown && !r.localKnown) return;
    const parts = [];
    if (r.localKnown) parts.push(`<b class="num">${esc(trNum(r.local))}${r.localKnown < r.all ? '+' : ''}</b> ${esc(I18N.t('progCreditUnit'))}`);
    if (r.ectsKnown) parts.push(`<b class="num">${esc(trNum(r.ects))}</b> ${esc(I18N.t('progECTSWord'))}`);
    let html = parts.join(' · ');
    const unkLocal = r.all - r.localKnown;
    if (unkLocal > 0) html += ` <small>(${unkLocal} ${esc(I18N.t('progUnknownCreditsSuffix'))})</small>`;
    if (r.ectsKnown && r.ects > 30) {
      html += ` <span class="ects-warn" title="${esc(I18N.t('progECTSExceedsTitle'))}">${esc(I18N.t('progECTSExceedsBadge'))}</span>`;
    }
    el.innerHTML = html;
  }).catch(() => {});
}

// --- Faz 4: kayıt haftası yardımcıları ---

// Final çakışması: seçili şubelerin final sınavları aynı güne + örtüşen saate
// düşüyorsa döndürür. Veri examHay'dan değil, ham exams listesinden çözülür.
// Saf fonksiyon — test edilebilir.
export function finalsConflict(exams, crns) {
  const byCrn = new Map(crns.map((c) => [c, true]));
  const mine = (exams || []).filter((e) => byCrn.has(String(e.crn)));
  const out = [];
  for (let i = 0; i < mine.length; i++) {
    for (let j = i + 1; j < mine.length; j++) {
      const a = mine[i], b = mine[j];
      if (a.code === b.code) continue; // aynı dersin farklı şubesi finali çakışmaz
      if (!examOverlap(a, b)) continue;
      out.push([a, b]);
    }
  }
  return out;
}

// İki sınavın tarih+saat örtüşmesi: aynı gün ve "HH:MM-HH:MM" aralıkları çakışıyor.
export function examOverlap(a, b) {
  if (a.date !== b.date) return false;
  const ra = parseTimeRange(a.time), rb = parseTimeRange(b.time);
  if (!ra || !rb) return false;
  return ra[0] < rb[1] && rb[0] < ra[1];
}

// "09:00-11:00" → [540, 660]. Saf — testli.
export function parseTimeRange(t) {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
}

// Kredi/AKTS toplamları: seçili şubelerin branş dosyalarından yerel kredi ve
// ECTS'leri ayrı ayrı toplar. Katalogu olmayan branşlar sessizce atlanır;
// bilinmeyen sayısı (all - known) dışarıda bildirilir. Saf — test edilebilir.
export async function creditTotals(items) {
  const cache = new Map();
  let local = 0, ects = 0, localKnown = 0, ectsKnown = 0;
  for (const { row } of items) {
    const branch = row[3];
    let map = cache.get(branch);
    if (map === undefined) {
      map = await getJSON(`data/catalog/${branch}.json`).catch(() => null);
      cache.set(branch, map);
    }
    const ent = map && map[row[1]];
    if (ent && ent.credits) {
      if (ent.credits.local != null) { local += ent.credits.local; localKnown++; }
      if (ent.credits.ects) { ects += ent.credits.ects; ectsKnown++; }
    }
  }
  return { local, localKnown, ects, ectsKnown, all: items.length };
}

// Dolma hızı notu (Faz 4.4): quota kaydından "geçen sefer X sa/gün sonra doldu".
export function fillSpeedNote(crn) {
  const q = state.quota?.get(String(crn));
  if (!q || !q.filledAt) return '';
  const m = q.fillMinutes;
  if (!m) return I18N.t('progFillSpeedFirst');
  const span = formatFillDuration(m, I18N.lang);
  if (!span) return I18N.t('progFillSpeedFirst');
  const suffix = I18N.t('progFillSpeedAfterSuffix');
  return `${I18N.t('progFillSpeedAfterPrefix')} ${span}${suffix ? ` ${suffix}` : ''}`;
}

function addFavorites() {
  const favs = fav.loadFavorites().filter((f) => f.term === term);
  let added = 0;
  for (const f of favs) if (addToActive(f.branch, f.crn)) added++;
  toast(added ? `${added} ${I18N.t('prgFavAdded')}` : I18N.t('prgFavNone'), { kind: added ? 'ok' : 'warn' });
  render(); renderProgSelector();
}

function currentCRNs() {
  return currentItems().map((i) => i.row[0]);
}

export function buildSnippet(crns) {
  const arr = crns.map((c) => `'${c}'`).join(',');
  return `!function(){var e=[${arr}];let t=document.querySelectorAll("input[type='number']"),n=0;t.forEach(t=>{(function e(t){let n=window.getComputedStyle(t);if("none"===n.display||"hidden"===n.visibility)return!1;let l=t.parentElement;for(;l;){let i=window.getComputedStyle(l);if("none"===i.display||"hidden"===i.visibility)return!1;l=l.parentElement}return!0})(t)&&n<e.length&&(t.value=e[n],t.dispatchEvent(new Event("input",{bubbles:!0})),n++)}),setTimeout(function(){let e=document.querySelector('button[type="submit"]:not([disabled])');e&&e.click(),setTimeout(function(){let e=document.querySelector(".card-footer.d-flex.justify-content-end");if(e){let t=e.getElementsByTagName("button");t.length>1&&t[1].click()}},50)},50)}();`;
}

function showOBS() {
  const items = currentItems();
  const crns = items.map((i) => i.row[0]);
  if (!crns.length) { toast(I18N.t('prgWarn'), { kind: 'warn' }); return; }
  const code = buildSnippet(crns);
  const backupLbl = I18N.t('progBackupPrefix');
  const backups = items.filter((i) => i.rec.backup).map((i) => `${i.row[0]} → ${backupLbl}: ${i.rec.backup}`);
  const box = $('#p-obs-code');
  box.hidden = false;
  box.innerHTML = `<h2 class="eyebrow">${esc(I18N.t('obsTitle'))}</h2>
    <p>${esc(I18N.t('obsDesc'))} ${crns.length} ${esc(I18N.t('progOBSInstructionsSuffix'))}</p>
    ${backups.length ? `<p class="p-backup-note">${esc(I18N.t('progBackupNoteLabel'))}: ${esc(backups.join(' · '))}</p>` : ''}
    <pre class="p-code"><code>${esc(code)}</code></pre>
    <button type="button" id="p-copy" class="btn-ghost">${esc(I18N.t('obsBtn'))}</button>`;
  $('#p-copy').addEventListener('click', () => { copyText(code); toast(I18N.t('prgCRNCodeCopied')); });
}

// Bookmarklet href'ini seçili CRN'lerle tazele (her render'da çağrılır).
function updateBookmarklet(items) {
  const a = $('#p-obs');
  if (!a) return;
  const crns = items.map((i) => i.row[0]);
  if (!crns.length) {
    a.removeAttribute('href');
    a.classList.add('is-disabled');
    return;
  }
  a.classList.remove('is-disabled');
  // Bookmarklet: seçili CRN'ler gömülü. OBS kayıt sayfasında çalışır.
  a.setAttribute('href', 'javascript:' + buildSnippet(crns));
  a.title = I18N.t('progOBSDragHint');
}

function exportCSV() {
  const items = currentItems();
  if (!items.length) { toast(I18N.t('prgWarn'), { kind: 'warn' }); return; }
  const en = I18N.lang === 'en';
  downloadCSV(`program-${term}.csv`,
    [I18N.t('detailCrn'), I18N.t('detailCode'), en ? 'Department' : 'Bölüm', I18N.t('detailName'), I18N.t('detailInstr'), I18N.t('detailWhen'), I18N.t('detailCap'), I18N.t('detailEnr')],
    items.map(({ row: r }) => [r[0], r[1], r[3], r[2], r[4], r[5], r[6], r[7]]));
  toast(I18N.t('prgCSVDone'));
}

const P_DAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

// Yerel saatten "YYYY-MM-DDTHH:MM:SS" (icsText'in zamanlı etkinlik biçimi).
function isoDT(d, h, min) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(h)}:${p(min)}:00`;
}

// Bu haftanın Pazartesi'si (Pazartesi ise bugün). Program .ics'inin DTSTART tabanı;
// kullanıcı takvim uygulamasında dönemin başlangıcına kaydırabilir.
function mondayOfThisWeek() {
  const now = new Date();
  const off = (now.getDay() + 6) % 7; // Pzt=0 … Paz=6
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - off);
}

// Faz 4.5c: seçili şubelerin oturumlarını haftalık yinelenen etkinlik olarak .ics'e
// dışa aktarır. Oturumlar buildTimetable'dan (gün + başlangıç/bitiş dakikası) çözülür;
// her oturum için bir VEVENT + RRULE:FREQ=WEEKLY (14 haftalık dönem varsayımı).
function exportScheduleICS() {
  const items = currentItems();
  const t = buildTimetable(items.map((i) => i.row));
  if (!t || !t.all.length) { toast(I18N.t('prgNoTime'), { kind: 'warn' }); return; }
  const monday = mondayOfThisWeek();
  const events = t.all.map((s) => {
    const day = P_DAYS.indexOf(s.day);
    if (day < 0) return null;
    const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + day);
    const code = s.row[1];
    return {
      uid: `${code}-${s.day}-${s.start}`,
      title: `${code}: ${s.row[5]}`,
      startISO: isoDT(start, Math.floor(s.start / 60), s.start % 60),
      endISO: isoDT(start, Math.floor(s.end / 60), s.end % 60),
      rrule: 'FREQ=WEEKLY;COUNT=14',
      desc: `CRN ${s.row[0]}`,
    };
  }).filter(Boolean);
  downloadICS(`itu-program-${term}.ics`, events);
  toast(I18N.lang === 'en' ? 'Schedule .ics downloaded' : 'Program .ics indirildi');
}

// Yazdır/PDF: tarayıcının yazdırma diyaloğunu açar. Ayrı bir PDF kütüphanesi
// eklemek yerine mevcut sayfayı @media print kurallarıyla (bkz. style.css)
// yalnızca ızgara/ajanda kalacak şekilde sadeleştiriyoruz; "PDF olarak kaydet"
// tarayıcının kendi yazdırma diyaloğunda zaten bir hedef.
function printSchedule() {
  const items = currentItems();
  if (!items.length) { toast(I18N.t('prgWarn'), { kind: 'warn' }); return; }
  document.body.classList.add('print-program');
  window.print();
}

// Takvimi PNG olarak indirir (canvas çizimi).
function downloadPNG() {
  const items = currentItems();
  if (!items.length) { toast(I18N.t('prgWarn'), { kind: 'warn' }); return; }
  const wrap = $('#p-grid');
  const rect = wrap.getBoundingClientRect();
  if (rect.width < 100 || rect.height < 100) { toast(I18N.lang === 'en' ? 'Calendar not ready' : 'Takvim hazır değil', { kind: 'warn' }); return; }
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = rect.width * scale;
  canvas.height = rect.height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  // PNG çizimi aktif temanın token'larını kullanır (sabit #fff/#666 olmaz —
  // koyu temada açık zeminli çıktı sürpriz olmasın).
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  const bg = v('--bg') || '#ffffff';
  const fg = v('--fg') || '#1e2b23';
  const dim = v('--dim') || '#4c5f53';
  const line = v('--line') || '#dde4de';
  const red = v('--red') || '#ff4f6d';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, rect.width, rect.height);

  const t = buildTimetable(items.map((i) => i.row));
  const days = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
  const TTD = [I18N.t('progDayAbbrMon'), I18N.t('progDayAbbrTue'), I18N.t('progDayAbbrWed'), I18N.t('progDayAbbrThu'),
    I18N.t('progDayAbbrFri'), I18N.t('progDayAbbrSat'), I18N.t('progDayAbbrSun')];
  const fmtMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const W = rect.width, H = rect.height;
  const timeW = 46, headH = 22, dayW = (W - timeW) / 7;
  const ROW = 28;
  const nSlots = t ? t.nSlots : 0;

  ctx.font = '11px sans-serif';
  ctx.fillStyle = dim;
  ctx.textAlign = 'center';
  ctx.fillText(fmtMin(t.startSlot), 0, headH + 10);
  TTD.forEach((d, di) => {
    ctx.fillStyle = fg;
    ctx.fillText(d, timeW + dayW * di + dayW / 2, 14);
    ctx.strokeStyle = line;
    ctx.beginPath(); ctx.moveTo(timeW + dayW * di, headH); ctx.lineTo(timeW + dayW * di, H); ctx.stroke();
  });
  ctx.beginPath(); ctx.moveTo(timeW, headH); ctx.lineTo(W, headH); ctx.stroke();

  for (let si = 0; si <= nSlots; si++) {
    const y = headH + si * ROW;
    ctx.strokeStyle = line;
    ctx.beginPath(); ctx.moveTo(timeW, y); ctx.lineTo(W, y); ctx.stroke();
  }

  // Bloklar
  const byDay = days.map(() => []);
  if (t) for (const s of t.all) {
    const di = days.indexOf(s.day);
    if (di >= 0) byDay[di].push(s);
  }
  const place = (events) => {
    const evs = events.slice().sort((a, b) => a.start - b.start || a.end - b.end);
    const lanes = [];
    const out = [];
    for (const ev of evs) {
      let lane = lanes.findIndex((end) => end <= ev.start);
      if (lane === -1) { lane = lanes.length; lanes.push(ev.end); } else lanes[lane] = ev.end;
      out.push({ ...ev, lane });
    }
    const laneCount = Math.max(1, lanes.length);
    out.forEach((o) => { o.laneCount = laneCount; });
    for (const o of out) {
      o.conflict = out.some((o2) => o2 !== o && o.start < o2.end && o2.start < o.end);
    }
    return out;
  };
  for (let di = 0; di < 7; di++) {
    const placed = place(byDay[di]);
    for (const p of placed) {
      const top = headH + ((p.start - t.startSlot) / 30) * ROW;
      const height = Math.max(14, ((p.end - p.start) / 30) * ROW);
      const w = dayW / p.laneCount;
      const x = timeW + di * dayW + p.lane * w;
      const color = colorFor(p.row[1]);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(x + 1, top + 1, w - 2, height - 2);
      ctx.globalAlpha = 1;
      if (p.conflict) {
        ctx.strokeStyle = red;
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, top + 1, w - 2, height - 2);
      }
      ctx.fillStyle = fgFor(color); // blok parlaklığına göre okunur metin
      ctx.font = 'bold 9px sans-serif';
      ctx.fillText(p.row[1], x + 4, top + 12);
      ctx.font = '8px sans-serif';
      ctx.fillText(`${fmtMin(p.start)}-${fmtMin(p.end)}`, x + 4, top + 22);
      // Kısa bloklarda (≤ ~1 saat) yalnızca kod+saat sığar; daha uzun
      // bloklarda hoca, yer ve CRN de eklenir (ekrandaki .tt-block ile aynı
      // eşik — bkz. renderGrid'deki narrow tanımı).
      if (height > 56) {
        const instructor = p.row[4] && p.row[4] !== '-' ? p.row[4] : '';
        let ly = top + 32;
        if (instructor) { ctx.fillText(instructor, x + 4, ly); ly += 10; }
        if (p.where) { ctx.fillText(p.where, x + 4, ly); ly += 10; }
        ctx.fillText(`CRN ${p.row[0]}`, x + 4, ly);
      }
    }
  }

  canvas.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `program-${term}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(I18N.lang === 'en' ? 'PNG downloaded' : 'PNG indirildi');
  }, 'image/png');
}

function share() {
  const items = currentItems();
  if (!items.length) { toast(I18N.t('prgWarn'), { kind: 'warn' }); return; }
  const p = new URLSearchParams();
  if (term !== state.index?.currentSlug) p.set('term', term); // aktif dönemi yazma
  p.set('crns', items.map((i) => i.row[0]).join(','));
  copyText(`${location.origin}${location.pathname}?${p.toString()}#program`);
  toast(I18N.t('prgCopied'));
}

// --- yedek CRN ---

function setBackup(branch, crn) {
  promptDialog({
    title: I18N.t('progBackupDialogTitle'),
    message: I18N.t('progBackupDialogMsg'),
    validate: (v) => v.trim().length > 0,
  }).then((input) => {
    if (!input) return;
    const backup = input.trim();
    const all = loadPrograms();
  const p = all.programs.find((x) => x.id === all.active);
  if (!p) return;
  const idx = p.items.findIndex((f) => f.term === term && f.branch === branch && f.crn === crn);
  if (idx < 0) return;
  const key = fav.favKeyOf(branch, backup);
  if (p.items.some((f) => f.term === term && fav.favKeyOf(f.branch, f.crn) === key)) {
    toast(I18N.t('progBackupAlreadyListed'), { kind: 'warn' });
    return;
  }
  p.items[idx].backup = backup;
  savePrograms(all);
  toast(I18N.lang === 'en' ? `Backup CRN ${backup} added` : `Yedek CRN ${backup} eklendi`);
  loadTerm(term);
  });
}

function removeBackup(branch, crn) {
  const all = loadPrograms();
  const p = all.programs.find((x) => x.id === all.active);
  if (!p) return;
  const idx = p.items.findIndex((f) => f.term === term && f.branch === branch && f.crn === crn);
  if (idx < 0) return;
  const old = p.items[idx].backup;
  delete p.items[idx].backup;
  savePrograms(all);
  toast(I18N.lang === 'en' ? `Backup CRN ${old} removed` : `Yedek CRN ${old} kaldırıldı`);
  loadTerm(term);
}

function closeMenus() {
  closeGridContextMenu(false);
  if (openMenuKey) {
    const pop = document.querySelector(`[data-pop="${openMenuKey}"]`);
    const button = document.querySelector(`[data-menu="${openMenuKey}"]`);
    if (pop) pop.hidden = true;
    if (button) button.setAttribute('aria-expanded', 'false');
    openMenuKey = null;
  }
}

// --- Alternatif Bul: mevcut programdaki dersler için çakışmasız, tercihlere
// uyan alternatif şube kombinasyonları arar (bkz. core/altfind.js). ---

const AF_PRESETS = [
  { key: 'mergeCampusDays', label: I18N.t('progAFPresetMergeCampusDays') },
  { key: 'compact', label: I18N.t('progAFPresetCompact') },
  { key: 'spread', label: I18N.t('progAFPresetSpread') },
  { key: 'lateStart', label: I18N.t('progAFPresetLateStart') },
  { key: 'earlyEnd', label: I18N.t('progAFPresetEarlyEnd') },
  { key: 'fridayFree', label: I18N.t('progAFPresetFridayFree') },
  { key: 'reduceGaps', label: I18N.t('progAFPresetReduceGaps') },
  { key: 'shortDays', label: I18N.t('progAFPresetShortDays') },
  { key: 'midweekBreather', label: I18N.t('progAFPresetMidweekBreather') },
];
const AF_DAY_LABEL = { any: I18N.t('progAFDayAny'), free: I18N.t('progAFDayFree'), busy: I18N.t('progAFDayBusy') };
const AF_DAY_NEXT = { any: 'free', free: 'busy', busy: 'any' };
const AF_MIN = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const AF_DAY_ABBR_KEYS = {
  Pazartesi: 'progDayAbbrMon', Salı: 'progDayAbbrTue', Çarşamba: 'progDayAbbrWed', Perşembe: 'progDayAbbrThu',
  Cuma: 'progDayAbbrFri', Cumartesi: 'progDayAbbrSat', Pazar: 'progDayAbbrSun',
};
const afDayAbbr = (d) => I18N.t(AF_DAY_ABBR_KEYS[d] || d);

let afHost = null;
let afStep = 'prefs';
let afPrefs = null;
let afLockedGroups = new Set();
let afCodes = new Set();
let afCurrentByCode = new Map();
let afCurrentRowByCode = new Map();
let afResult = null;
let afReturnFocus = null;

function afDefaultPrefs() { return presetPrefs(null); }

function afMatchedPreset() {
  for (const p of AF_PRESETS) {
    if (JSON.stringify(presetPrefs(p.key)) === JSON.stringify(afPrefs)) return p.key;
  }
  return null;
}

function ensureAltFindHost() {
  if (afHost) return afHost;
  afHost = document.createElement('div');
  afHost.className = 'dlg af-dlg';
  afHost.hidden = true;
  afHost.innerHTML = '<div class="dlg-box af-box" role="dialog" aria-modal="true" aria-labelledby="af-title" tabindex="-1">'
    + `<button type="button" class="dlg-close" id="af-close" aria-label="${esc(I18N.t('progAFClose'))}">✕</button>`
    + '<div id="af-body"></div></div>';
  document.body.appendChild(afHost);
  afHost.querySelector('#af-close').addEventListener('click', closeAltFind);
  afHost.addEventListener('click', (e) => { if (e.target === afHost) closeAltFind(); });
  afHost.addEventListener('click', onAltFindClick);
  afHost.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeAltFind(); return; }
    if (e.key !== 'Tab') return;
    const focusable = [...afHost.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.hidden && el.getClientRects().length);
    if (!focusable.length) { e.preventDefault(); afHost.querySelector('.af-box')?.focus(); return; }
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  return afHost;
}

function closeAltFind() {
  if (afHost) afHost.hidden = true;
  document.body.classList.remove('modal-open');
  if (afReturnFocus && document.contains(afReturnFocus) && !afReturnFocus.closest('[hidden]')) afReturnFocus.focus();
  else {
    const btn = $('#p-altfind');
    if (btn && !btn.disabled) btn.focus();
  }
  afReturnFocus = null;
}

function openAltFind() {
  const items = currentItems();
  if (items.length < 2) { toast(I18N.t('progAFMinTwoCourses'), { kind: 'warn' }); return; }
  if (ghostSwap) { ghostSwap = null; render(); }
  afCodes = new Set(items.map(({ row }) => row[1]));
  afCurrentByCode = new Map(items.map(({ row }) => [row[1], row[0]]));
  afCurrentRowByCode = new Map(items.map(({ row }) => [row[1], row]));
  afPrefs = afDefaultPrefs();
  afLockedGroups = new Set();
  afStep = 'prefs';
  afResult = null;
  afReturnFocus = document.activeElement;
  ensureAltFindHost();
  afHost.hidden = false;
  document.body.classList.add('modal-open');
  renderAltFind();
  queueMicrotask(() => afHost.querySelector('[data-af-preset], #af-close')?.focus());
}

function afStepsHtml() {
  return `<div class="af-steps">
    <span class="af-step${afStep === 'prefs' ? ' active' : ' done'}"><em>1</em>${esc(I18N.t('progAFStepPrefs'))}</span>
    <span class="af-step-line"></span>
    <span class="af-step${afStep === 'results' ? ' active' : ''}"><em>2</em>${esc(I18N.t('progAFStepResults'))}</span>
  </div>`;
}

function afPillRow(label, key, options) {
  const cur = afPrefs[key];
  return `<div class="af-row"><b>${esc(label)}</b><div class="af-pills">${options.map(([val, text]) =>
    `<button type="button" class="af-pill${cur === val ? ' active' : ''}" data-af-set="${key}" data-af-val='${esc(JSON.stringify(val))}'>${esc(text)}</button>`).join('')}</div></div>`;
}

function afGroupHead(label, group, summary) {
  const locked = afLockedGroups.has(group);
  return `<div class="af-group-head"><span>${esc(label)}</span><em>${esc(summary)}</em>
    <button type="button" class="af-lock${locked ? ' on' : ''}" data-af-lock="${group}"
      title="${esc(I18N.t('progAFLockTitle'))}">${locked ? '🔒' : '🔓'}</button></div>`;
}

function afGunlerSummary() {
  const parts = WEEKDAYS.filter((d) => afPrefs.days[d] !== 'any').map((d) => `${afDayAbbr(d)} ${AF_DAY_LABEL[afPrefs.days[d]]}`);
  return parts.length ? parts.join(', ') : I18N.t('progAFAnyOpt');
}
function afYogunlukSummary() {
  const en = I18N.lang === 'en';
  const parts = [];
  if (afPrefs.density === 'compact') parts.push(en ? 'fit into fewer days' : 'az güne sıkıştır');
  if (afPrefs.density === 'spread') parts.push(en ? 'spread across days' : 'günlere yay');
  if (afPrefs.singleCourseDaysReduce) parts.push(en ? 'reduce single-course days' : 'tek dersli günleri azalt');
  if (afPrefs.campusDayReduce) parts.push(en ? 'reduce campus changes' : 'kampüs değişimini azalt');
  return parts.length ? parts.join(', ') : I18N.t('progAFAnyOpt');
}
function afSaatlerSummary() {
  const en = I18N.lang === 'en';
  const parts = [];
  if (afPrefs.earliest != null) parts.push(`${en ? 'earliest' : 'en erken'} ${AF_MIN(afPrefs.earliest)}`);
  if (afPrefs.latest != null) parts.push(`${en ? 'latest' : 'en geç'} ${AF_MIN(afPrefs.latest)}`);
  if (afPrefs.lunchFree) parts.push(en ? 'lunch break free' : 'öğle arası boş');
  if (afPrefs.half !== 'any') parts.push(afPrefs.half === 'morning' ? (en ? 'morning' : 'öğleden önce') : (en ? 'afternoon' : 'öğleden sonra'));
  if (afPrefs.gap != null) parts.push(afPrefs.gap === 0 ? (en ? 'no gap' : 'boşluk yok') : (en ? `at most ${afPrefs.gap / 60}h gap` : `en fazla ${afPrefs.gap / 60} saat boşluk`));
  if (afPrefs.dailySpan != null) parts.push(en ? `at most ${afPrefs.dailySpan / 60}h/day` : `en fazla ${afPrefs.dailySpan / 60} saat/gün`);
  return parts.length ? parts.join(', ') : I18N.t('progAFAnyOpt');
}

function renderAltFindPrefs() {
  const matched = afMatchedPreset();
  const body = $('#af-body');
  const t = (k) => I18N.t(k);
  body.innerHTML = `
    <h3 id="af-title">${esc(t('progAFTitle'))}</h3>
    ${afStepsHtml()}
    <div class="af-presets-head"><b>${esc(t('progAFPresetsHeading'))}</b><button type="button" id="af-reset" class="af-reset-link">${esc(t('progAFResetPrefs'))}</button></div>
    <p class="af-hint">${esc(t('progAFPresetHint'))}</p>
    <div class="af-preset-grid">${AF_PRESETS.map((p) =>
      `<button type="button" class="af-preset${matched === p.key ? ' active' : ''}" data-af-preset="${p.key}">${esc(p.label)}</button>`).join('')}</div>
    <details class="af-details" open>
      <summary>${esc(t('progAFDetailsSummary'))} <span>${esc(t('progAFOptional'))}</span></summary>
      <div class="af-group">
        ${afGroupHead(t('progAFGroupDays'), 'gunler', afGunlerSummary())}
        <div class="af-days">${WEEKDAYS.map((d) =>
          `<button type="button" class="af-day" data-af-day="${d}"><b>${afDayAbbr(d)}</b><small>${AF_DAY_LABEL[afPrefs.days[d]]}</small></button>`).join('')}</div>
      </div>
      <div class="af-group">
        ${afGroupHead(t('progAFGroupIntensity'), 'yogunluk', afYogunlukSummary())}
        ${afPillRow(t('progAFWeeklyDist'), 'density', [['any', t('progAFAnyOpt')], ['compact', t('progAFCompactOpt')], ['spread', t('progAFSpreadOpt')]])}
        ${afPillRow(t('progAFSingleCourseDays'), 'singleCourseDaysReduce', [[false, t('progAFAnyOpt')], [true, t('progAFReduceOpt')]])}
      </div>
      <div class="af-group">
        ${afGroupHead(t('progAFGroupHours'), 'saatler', afSaatlerSummary())}
        ${afPillRow(t('progAFEarliest'), 'earliest', [[null, t('progAFAnyOpt')], [570, '09:30'], [630, '10:30'], [690, '11:30']])}
        ${afPillRow(t('progAFLatest'), 'latest', [[null, t('progAFAnyOpt')], [870, '14:30'], [930, '15:30'], [990, '16:30'], [1050, '17:30']])}
        ${afPillRow(t('progAFLunchBreak'), 'lunchFree', [[false, t('progAFAnyOpt')], [true, t('progAFLunchFreeOpt')]])}
        ${afPillRow(t('progAFDayHalf'), 'half', [['any', t('progAFAnyOpt')], ['morning', t('progAFMorningOpt')], ['afternoon', t('progAFAfternoonOpt')]])}
        ${afPillRow(t('progAFGapBetween'), 'gap', [[null, t('progAFAnyOpt')], [0, t('progAFNoGapOpt')], [60, t('progAFMax1h')], [120, t('progAFMax2h')]])}
        ${afPillRow(t('progAFDailySpan'), 'dailySpan', [[null, t('progAFAnyOpt')], [360, t('progAFMax6h')], [420, t('progAFMax7h')], [480, t('progAFMax8h')]])}
      </div>
    </details>
    <button type="button" id="af-run" class="btn-primary af-run">${esc(t('progAFRunBtn'))}</button>
    <p class="af-foot">${esc(t('progAFLockedFoot'))}</p>`;
}

const AF_RELAXED_LABEL = {
  earliest: I18N.t('progAFRelaxedEarliest'), latest: I18N.t('progAFRelaxedLatest'), lunchFree: I18N.t('progAFRelaxedLunchFree'),
  half: I18N.t('progAFRelaxedHalf'), gap: I18N.t('progAFRelaxedGap'), dailySpan: I18N.t('progAFRelaxedDailySpan'),
  singleCourseDaysReduce: I18N.t('progAFRelaxedSingleCourseDays'), density: I18N.t('progAFRelaxedDensity'),
};
function afRelaxedLabel(key) {
  if (key.startsWith('day:')) return `${key.slice(4)} ${I18N.t('progAFDayPrefSuffix')}`;
  return AF_RELAXED_LABEL[key] || key;
}

function afResultCard(combo, idx) {
  const byDay = new Map();
  for (const sec of combo.sections) {
    for (const s of sec.sessions) {
      if (!WEEKDAYS.includes(s.day)) continue;
      const cur = byDay.get(s.day) || { start: Infinity, end: -Infinity };
      cur.start = Math.min(cur.start, s.start); cur.end = Math.max(cur.end, s.end);
      byDay.set(s.day, cur);
    }
  }
  const days = [...byDay.values()];
  const range = days.length ? `${AF_MIN(Math.min(...days.map((d) => d.start)))}–${AF_MIN(Math.max(...days.map((d) => d.end)))}` : '·';
  const preview = WEEKDAYS.map((d) => {
    const busy = combo.sections.some((sec) => sec.sessions.some((s) => s.day === d));
    return `<span class="af-mini${busy ? ' on' : ''}"></span>`;
  }).join('');
  const note = combo.changed === 0 ? I18N.t('progAFSameAsCurrent') : `${combo.changed} ${I18N.t('progAFCoursesChangingSuffix')}`;
  const changed = combo.sections.filter((sec) => String(afCurrentByCode.get(sec.code)) !== String(sec.crn));
  const changes = changed.map((sec) => {
    const before = afCurrentRowByCode.get(sec.code);
    const after = sec.row;
    const beforeQuota = before?.[6] ? quotaDisplay(before[6], before[7]) : '·';
    const afterQuota = after?.[6] ? quotaDisplay(after[6], after[7]) : '·';
    const label = (tr, en) => I18N.lang === 'en' ? en : tr;
    return `<li><b>${esc(sec.code)}</b>
      <dl>
        <div><dt>CRN</dt><dd>${esc(before?.[0] || '·')} <span aria-hidden="true">→</span> ${esc(after?.[0] || '·')}</dd></div>
        <div><dt>${label('Hoca', 'Instructor')}</dt><dd>${esc(before?.[4] || '·')} <span aria-hidden="true">→</span> ${esc(after?.[4] || '·')}</dd></div>
        <div><dt>${label('Saat', 'Time')}</dt><dd>${esc(before?.[5] || '·')} <span aria-hidden="true">→</span> ${esc(after?.[5] || '·')}</dd></div>
        <div><dt>${label('Yer', 'Location')}</dt><dd>${esc(before?.[11] || '·')} <span aria-hidden="true">→</span> ${esc(after?.[11] || '·')}</dd></div>
        <div><dt>${label('Kontenjan', 'Quota')}</dt><dd>${beforeQuota} <span aria-hidden="true">→</span> ${afterQuota}</dd></div>
      </dl>
    </li>`;
  }).join('');
  return `<div class="af-card">
    <div class="af-card-head"><div class="af-mini-row">${preview}</div>
      <div><b>${byDay.size} ${esc(I18N.t('progAFDayWord'))}${I18N.lang === 'en' && byDay.size !== 1 ? 's' : ''}</b> · ${range}</div></div>
    <p class="af-card-note">${esc(note)}</p>
    ${changes ? `<ul class="af-diff" aria-label="${esc(I18N.lang === 'en' ? 'Changes in this alternative' : 'Bu alternatifteki değişiklikler')}">${changes}</ul>` : ''}
    <div class="af-card-actions">
      <button type="button" class="btn-primary" data-af-apply="${idx}">${esc(I18N.t('progAFApplyBtn'))}</button>
      <button type="button" class="btn-ghost" data-af-save="${idx}">${esc(I18N.t('progAFSaveBtn'))}</button>
    </div>
  </div>`;
}

function renderAltFindResults() {
  const body = $('#af-body');
  const { combos, relaxed, unavailable } = afResult;
  if (unavailable.length) {
    body.innerHTML = `<h3 id="af-title">${esc(I18N.t('progAFNoAltHeading'))}</h3>${afStepsHtml()}
      <button type="button" id="af-back" class="af-back-link">${esc(I18N.t('progAFBackLink'))}</button>
      <p class="empty">${esc(unavailable.join(', '))} ${esc(I18N.t('progAFUnavailableMsgSuffix'))}</p>`;
    return;
  }
  const relaxedNote = relaxed.length
    ? `<p class="af-relaxed-note">${esc(I18N.t('progAFRelaxedPrefix'))} ${relaxed.map(afRelaxedLabel).join(', ')}.</p>` : '';
  body.innerHTML = `<h3 id="af-title">${combos.length} ${esc(I18N.t('progAFAltFoundSuffix'))}</h3>
    ${afStepsHtml()}
    <button type="button" id="af-back" class="af-back-link">${esc(I18N.t('progAFBackLink'))}</button>
    ${relaxedNote}
    ${combos.length
      ? `<div class="af-results">${combos.map((c, i) => afResultCard(c, i)).join('')}</div>`
      : `<p class="empty">${esc(I18N.t('progAFNoCombo'))}</p>`}`;
}

function renderAltFind() {
  ensureAltFindHost();
  const focused = document.activeElement;
  const attrs = focused && afHost.contains(focused) ? [...focused.attributes].filter((a) => a.name === 'id' || a.name.startsWith('data-af-')) : [];
  if (afStep === 'prefs') renderAltFindPrefs();
  else renderAltFindResults();
  if (focused && !focused.isConnected) {
    const replacement = [...afHost.querySelectorAll('button')].find((el) => attrs.length && attrs.every((a) => el.getAttribute(a.name) === a.value));
    (replacement || afHost.querySelector('#af-close')).focus();
  }
}

function afSetPref(key, val) {
  afPrefs = { ...afPrefs, [key]: val };
  renderAltFind();
}

function afLockedGroupKeys() {
  const keys = new Set();
  if (afLockedGroups.has('saatler')) for (const k of ['earliest', 'latest', 'lunchFree', 'half', 'gap', 'dailySpan']) keys.add(k);
  if (afLockedGroups.has('yogunluk')) { keys.add('density'); keys.add('singleCourseDaysReduce'); keys.add('campusDayReduce'); }
  if (afLockedGroups.has('gunler')) for (const d of WEEKDAYS) keys.add(`day:${d}`);
  return keys;
}

function afRunSearch() {
  afResult = findAlternatives(rows, afCodes, afPrefs, { locked: afLockedGroupKeys(), currentByCode: afCurrentByCode, limit: 30 });
  afStep = 'results';
  renderAltFind();
}

function afRowCode(branch, crn) {
  const r = rows.find((x) => x[3] === branch && x[0] === crn);
  return r ? r[1] : null;
}

function afApplyCombo(idx) {
  const combo = afResult.combos[idx];
  if (!combo) return;
  const kept = progItems().filter((it) => !afCodes.has(afRowCode(it.branch, it.crn)));
  setProgItems([...kept, ...combo.sections.map((s) => ({ branch: s.branch, crn: s.crn }))]);
  renderProgSelector();
  closeAltFind();
  toast(I18N.t('progAFAppliedToast'));
}

function afSaveCombo(idx) {
  const combo = afResult.combos[idx];
  if (!combo) return;
  const ps = loadPrograms();
  const active = ps.programs.find((p) => p.id === ps.active);
  const id = Math.max(0, ...ps.programs.map((p) => p.id)) + 1;
  const otherTerms = active ? active.items.filter((it) => it.term !== term) : [];
  const sameTermOther = active ? active.items.filter((it) => it.term === term && !afCodes.has(afRowCode(it.branch, it.crn))) : [];
  const name = `${active ? active.name : I18N.t('progNewProgramWord')}${I18N.t('progAFAlternativeSuffix')}`;
  ps.programs.push({
    id, name,
    items: [...otherTerms, ...sameTermOther, ...combo.sections.map((s) => ({ term, branch: s.branch, crn: s.crn }))],
  });
  savePrograms(ps);
  renderProgSelector();
  toast(I18N.lang === 'en' ? `Saved as "${name}"` : `"${name}" olarak kaydedildi`);
}

function onAltFindClick(e) {
  const preset = e.target.closest('[data-af-preset]');
  if (preset) { afPrefs = presetPrefs(preset.dataset.afPreset); renderAltFind(); return; }
  const day = e.target.closest('[data-af-day]');
  if (day) {
    const d = day.dataset.afDay;
    afPrefs = { ...afPrefs, days: { ...afPrefs.days, [d]: AF_DAY_NEXT[afPrefs.days[d]] } };
    renderAltFind();
    return;
  }
  const setBtn = e.target.closest('[data-af-set]');
  if (setBtn) { afSetPref(setBtn.dataset.afSet, JSON.parse(setBtn.dataset.afVal)); return; }
  const lock = e.target.closest('[data-af-lock]');
  if (lock) {
    const g = lock.dataset.afLock;
    if (afLockedGroups.has(g)) afLockedGroups.delete(g); else afLockedGroups.add(g);
    renderAltFind();
    return;
  }
  if (e.target.closest('#af-reset')) { afPrefs = afDefaultPrefs(); afLockedGroups = new Set(); renderAltFind(); return; }
  if (e.target.closest('#af-run')) { afRunSearch(); return; }
  if (e.target.closest('#af-back')) { afStep = 'prefs'; renderAltFind(); return; }
  const apply = e.target.closest('[data-af-apply]');
  if (apply) { afApplyCombo(Number(apply.dataset.afApply)); return; }
  const save = e.target.closest('[data-af-save]');
  if (save) { afSaveCombo(Number(save.dataset.afSave)); return; }
}
