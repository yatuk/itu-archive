// Saf frontend fonksiyonlarının testleri. Çalıştırma:
//   node --test test/unit/core.test.js
// (docs/package.json "type":"module" ile ES modüller olarak yüklenir.)

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { fold, normSearch, searchMatch, matchRow, markField, suggestDrop, trNum, termLabel, buildingOf, buildingName, parseTurkishDate, parseTurkishDateRange, calendarDayState, sessionHours, timeAgo, fillMeasured } from '../../docs/assets/core/utils.js';
import { fillBar, quotaDisplay, quotaState, trendChart } from '../../docs/assets/core/chart.js';
import { splitInstructors, obsDeepLink, gradePassPct, gradeMode, fillSpeedLabel, commonFields } from '../../docs/assets/core/course-detail.js';
import { sortValue, parseWhen, timeBucket, matchesDay, buildTimetable, buildingGapWarnings, programList, groupCourseRows, cachedGroupCourseRows, quotaParts, whereText } from '../../docs/assets/views/courses.js';
import { parseReq, reqAlts, reqSatisfied } from '../../docs/assets/prereq.js';
import { courseProgress, gradeRank } from '../../docs/assets/core/passed.js';
import { buildSnippet, parseTimeRange, examOverlap, finalsConflict, midtermWeeks } from '../../docs/assets/views/program.js';
import { examDateMatchesTerm, examScheduleMatchesTerm, examToIcs, examMapsQuery } from '../../docs/assets/views/exams.js';
import { topByCount } from '../../docs/assets/views/history.js';
import { icsText, hashShort, foldLine, formatInt } from '../../docs/assets/core/utils.js';
import { methodToCode, codeToMethod, codeToSlug, slugToCode, scopeParams } from '../../docs/assets/core/urlcodes.js';
import { parseCodes } from '../../docs/assets/core/taken.js';
import { codeKey, sectionsForCode, joinCourse, joinElective, parseRange, itemLoad, semesterLoad, fmtLoad, planSummary, canonicalCode, codesMatch, groupSections, crnRangeText, courseMetaLabel, creditBadge } from '../../docs/assets/core/plan.js';
import { GRADE_POINTS, EXEMPT, calcGPA, latestOnly, progress, isPassingGrade, targetNeeded, fmtTr2 } from '../../docs/assets/core/grades.js';
import { setGrade, setRepeat, setElective, buildEntries, gpaEntries, exportJSON, importJSON, typeBuckets, internshipSummary, internshipList, mergeInternships, addInternship, removeInternship, setInternshipRequired } from '../../docs/assets/core/planstore.js';
import * as fav from '../../docs/assets/core/favorites.js';
import { formatProgramLabel, normalizeProgramLevel, programLevelLabel } from '../../docs/assets/core/programs.js';
import { parseOBSTranscript, transcriptLatest, transcriptCountedAttempts, transcriptGpa, matchTranscriptToPlan, mergeTranscriptMatch, transcriptProgramCandidates, itbSntSlotOptions, transcriptUnmatchedList } from '../../docs/assets/core/transcript.js';
import { versionedKey, readLocalState, writeLocalState, isPlainObject } from '../../docs/assets/core/persistence.js';
import { createBackup, parseBackup, backupSummary, restoreBackup } from '../../docs/assets/core/backup.js';
import { buildBalancedPlan } from '../../docs/assets/core/planner.js';
import { termKey, firstTranscriptTerm, planVersions, pickPlanVersion, versionFile, versionLabel, termText } from '../../docs/assets/core/planversions.js';
import { parseSessions, candidatesByCode, evaluate, findAlternatives, presetPrefs, WEEKDAYS } from '../../docs/assets/core/altfind.js';
import { campusForLocation, isRemoteMethod, minimumTransitionMinutes, transitionIssue } from '../../docs/assets/core/campus.js';
import { specialSectionKind } from '../../docs/assets/core/section-kind.js';
import { courseSlug as canonicalCourseSlug, staticPageFor, hasAppQuery, syncStaticCanonical } from '../../docs/assets/core/canonical.js';
import { I18N } from '../../docs/assets/i18n.js';
import trDict from '../../docs/assets/i18n/tr.js';
import enDict from '../../docs/assets/i18n/en.js';

test('OBS özel kayıtlarını normal ders şubesinden ayırır', () => {
  assert.equal(specialSectionKind(['1', 'BLG 322E', 'Computer Architecture', 'BLG', '', '', 0, 0, 'LS', 'Ek Sınav']), 'extra-exam');
  assert.equal(specialSectionKind(['2', 'BLG 4901', 'Bitirme Tasarım Projesi', 'BLG', '', '', 10, 0, 'LS', 'Fiziksel (Yüz yüze)']), 'graduation');
  assert.equal(specialSectionKind(['3', 'BLG 101E', 'Introduction to Computing', 'BLG', '', 'Pazartesi 09:30/12:29', 50, 10, 'LS', 'Fiziksel (Yüz yüze)']), '');
});

test('tek yedek dosyası program ve GANO durumunu doğrular ve geri yükler', () => {
  const source = {
    'itu-programs': { programs: [{ id: 1, name: 'Program 1', items: [{ term: 't', branch: 'MAT', crn: '1' }] }], active: 1 },
    'itu-program-view': { grid: true }, 'itu-grades': { BLG_LS: { grades: {} } }, 'itu-taken': { codes: ['MAT 101'], program: 'BLG_LS' },
  };
  const backup = createBackup((key, opts) => source[key] ?? opts.fallback, () => new Date('2026-08-27T00:00:00Z'));
  assert.equal(parseBackup(JSON.stringify(backup)).format, 'itu-ders-backup');
  assert.deepEqual(backupSummary(backup), { programs: 1, sections: 1, gpaPrograms: 1 });
  const restored = {};
  assert.equal(restoreBackup(backup, (key, value) => { restored[key] = value; return true; }), true);
  assert.equal(restored['itu-programs'].programs[0].items[0].crn, '1');
  assert.equal(parseBackup('{"format":"wrong"}'), null);
});

test('program etiketleri kod, ad ve açık seviye adıyla her zaman doludur', () => {
  assert.equal(normalizeProgramLevel('', 'CEN_LS'), 'LS');
  assert.equal(normalizeProgramLevel('LU'), 'YL');
  assert.equal(programLevelLabel('LS', 'tr'), 'Lisans');
  assert.equal(formatProgramLabel('CEN_LS', { name: 'Bilgisayar Mühendisliği (İngilizce) (KKTC) Lisans' }), 'CEN_LS · Bilgisayar Mühendisliği (İngilizce) (KKTC) · Lisans');
  assert.equal(formatProgramLabel('ABC_OL', { name: '' }), 'ABC_OL · Program adı arşivde bulunamadı · Önlisans');
});

test('OBS transkript metni kimlik alanlarını almadan dönem, ders ve son GANO ayrıştırır', () => {
  const parsed = parseOBSTranscript(`Öğrenci Numarası : 000000000
Adı : ÖRNEK
2023-2024 / Güz Dönemi
Ders Kodu Ders Adı Kredi Not
CEN 101E Intr. to Information Systems 2,00 FF *
MAT 103E Mathematics I 4,00 DC+
A.Krd. B.Krd. O.K.Krd. B.Puan Ort.
Bilgisayar Mühendisliği (KKTC)
Dönem 6,00 2,00 6,00 3,00 0,50
2024-2025 / Bahar Dönemi
Ders Kodu Ders Adı Kredi Not
CEN 101E Intr. to Information Systems 2,00 BA+
Toplam 8,00 8,00 8,00 22,00 2,75`);
  assert.equal(parsed.records.length, 3);
  assert.deepEqual(parsed.records.map((r) => [r.code, r.grade, r.credits]), [
    ['CEN 101E', 'FF', 2], ['MAT 103E', 'DC+', 4], ['CEN 101E', 'BA+', 2],
  ]);
  assert.equal(parsed.officialGpa, 2.75);
  assert.deepEqual(parsed.programs, ['Bilgisayar Mühendisliği (KKTC)']);
  assert.equal(JSON.stringify(parsed).includes('000000000'), false);
  assert.equal(JSON.stringify(parsed).includes('ÖRNEK'), false);
});

test('transkript tekrarda son notu kullanır; kod, ad ve seçmeli havuzla eşler', () => {
  const records = parseOBSTranscript(`2023-2024 / Güz Dönemi
CEN 101E Information Systems 2,00 FF *
EEF 211E Basics of Electrical Circuits 3,00 DC
BLG 337E Principles of Computer Comm. 3,00 BB
XXX 999 Unknown Course 2,00 AA
2024-2025 / Bahar Dönemi
CEN 101E Information Systems 2,00 BA+`).records;
  const latest = transcriptLatest(records);
  assert.equal(latest.find((r) => r.code === 'CEN 101E').grade, 'BA+');
  assert.equal(latest.find((r) => r.code === 'CEN 101E').prev, 'FF');

  const plan = { semesters: [{ items: [
    { course: { code: 'CEN 101E', name: 'Information Systems' } },
    { course: { code: 'EEE 211E', name: 'Basics of Electrical Circuits' } },
    { elective: { options: [{ code: 'BLG 337E' }] } },
  ] }] };
  const match = matchTranscriptToPlan(plan, records);
  assert.equal(match.courseAssignments.length, 2);
  assert.equal(match.electiveAssignments.length, 1);
  assert.deepEqual(match.unmatched.map((r) => r.code), ['XXX 999']);
  const merged = mergeTranscriptMatch({}, match);
  assert.deepEqual(merged.grades['CEN 101E'], { grade: 'BA+', prev: 'FF', repeat: true });
  assert.equal(merged.grades['EEE 211E'].grade, 'DC');
  assert.deepEqual(merged.elective.s0i2, { code: 'BLG 337E', grade: 'BB', prev: '' });
});

test('transkript kodu boş laboratuvar ve akademik yazım slotlarını kesin adla ayrı ayrı eşler', () => {
  const records = parseOBSTranscript(`2023-2024 / Güz Dönemi
FIZ 101EL Physics I Laboratory 1,00 AA
KIM 101EL General Chemistry I Lab 1,00 BB
2023-2024 / Bahar Dönemi
FIZ 102EL Physics II Laboratory 1,00 CB+
ING 112A Basics of Academic Writing 2,00 CC+
EHB 315E Intro to Electronics Laboratory 1,00 BA`).records;
  const plan = { semesters: [{ items: [
    { course: { code: '', name: 'Physics I Laboratory' } },
    { course: { code: '', name: 'General Chemistry I Laboratory' } },
    { course: { code: '', name: 'Physics II Laboratory' } },
    { course: { code: '', name: 'Basics of Academic Writing' } },
    { course: { code: 'EEE 315E', name: 'Intr.to Electronics Laboratory' } },
  ] }] };
  const match = matchTranscriptToPlan(plan, records);
  assert.deepEqual(match.courseAssignments.map((r) => [r.targetSlot, r.targetCode, r.grade]), [
    ['s0i0', 'FIZ 101EL', 'AA'],
    ['s0i1', 'KIM 101EL', 'BB'],
    ['s0i2', 'FIZ 102EL', 'CB+'],
    ['s0i3', 'ING 112A', 'CC+'],
    ['s0i4', 'EEE 315E', 'BA'],
  ]);
  assert.equal(match.unmatched.length, 0);
  const merged = mergeTranscriptMatch({}, match);
  assert.deepEqual(merged.requiredSlots, {
    s0i0: 'FIZ 101EL', s0i1: 'KIM 101EL', s0i2: 'FIZ 102EL', s0i3: 'ING 112A',
  });
  assert.equal(merged.grades['ING 112A'].grade, 'CC+');
});

test('transkript ITB ve SNT derslerini tek ortak havuza alınma sırasıyla yerleştirir', () => {
  // ITB ve SNT birbirinin yerine sayılır: slotun kendi seçenek listesi değil,
  // alınma sırası belirler (ilk alınan → ilk ITB_SNT slotu).
  const records = parseOBSTranscript(`2024-2025 / Güz Dönemi
ITB 205E Philosophy 3,00 BB
SNT 102E Photography 3,00 BA`).records;
  const plan = { semesters: [{ items: [
    { elective: { title: 'Elective Course (ITB)', options: [{ code: 'SNT 102E' }] } },
    { elective: { title: 'Elective Course (SNT)', options: [{ code: 'SNT 103E' }] } },
  ] }] };
  const match = matchTranscriptToPlan(plan, records);
  assert.deepEqual(match.electiveAssignments.map((r) => [r.slot, r.code]), [
    ['s0i0', 'ITB 205E'],
    ['s0i1', 'SNT 102E'],
  ]);
  assert.equal(match.unmatched.length, 0);
});

// Sentetik müfredat: CEN_LS benzeri iki ITB_SNT slotu. 5. yarıyıl "ITB Elective I"
// yalnız SNT kodları listeler; 7. yarıyıl "ITB Elective II" dil/beşerî dersleri
// (CIN 101 gibi) listeler. Araya bir teknik seçmeli (TM) slotu girer.
const ITB_PLAN = { semesters: [
  { items: [{ course: { code: 'MAT 103E', name: 'Mathematics I' } }] },
  { items: [] }, { items: [] }, { items: [] },
  { items: [
    { elective: { title: 'ITB Elective I', options: [{ code: 'SNT 101', name: 'Art A' }, { code: 'SNT 102E', name: 'Photography' }] } },
    { elective: { title: '5th Sems. Elect. Course (TM)', options: [{ code: 'BLG 361E', name: 'Databases' }] } },
  ] },
  { items: [] },
  { items: [
    { elective: { title: 'ITB Elective II', options: [{ code: 'CIN 101', name: 'Chinese I' }, { code: 'ITB 205E', name: 'Philosophy' }] } },
  ] },
] };

test('ITB/SNT: 2. yılda alınan dil dersi kendi kodunu listeleyen 7. yarıyıl yerine ilk ITB_SNT slotuna yerleşir', () => {
  const records = parseOBSTranscript(`2022-2023 / Güz Dönemi
MAT 103E Mathematics I 4,00 BB
2023-2024 / Güz Dönemi
CIN 101 Chinese I 3,00 AA
2025-2026 / Güz Dönemi
SNT 102E Photography 3,00 BA
BLG 361E Databases 3,00 CB`).records;
  const match = matchTranscriptToPlan(ITB_PLAN, records);
  assert.deepEqual(match.electiveAssignments.map((r) => [r.slot, r.code, r.grade]), [
    ['s4i0', 'CIN 101', 'AA'],
    ['s6i0', 'SNT 102E', 'BA'],
    ['s4i1', 'BLG 361E', 'CB'],
  ]);
  assert.equal(match.unmatched.length, 0);
  const merged = mergeTranscriptMatch({}, match);
  assert.deepEqual(merged.elective.s4i0, { code: 'CIN 101', grade: 'AA', prev: '' });
  assert.deepEqual(merged.elective.s6i0, { code: 'SNT 102E', grade: 'BA', prev: '' });
});

test('ITB/SNT: sıra ilk denemeye göredir; slotlar dolunca fazlası eşleşmeyenlere düşer', () => {
  // SNT 101 önce FF ile alınıp sonra tekrar edildi: ilk denemesi CIN 101'den önce.
  const records = parseOBSTranscript(`2022-2023 / Güz Dönemi
SNT 101 Art A 3,00 FF *
2022-2023 / Bahar Dönemi
CIN 101 Chinese I 3,00 BB
2024-2025 / Güz Dönemi
SNT 101 Art A 3,00 CC
ITB 299E Extra Humanities 3,00 AA`).records;
  const match = matchTranscriptToPlan(ITB_PLAN, records);
  assert.deepEqual(match.electiveAssignments.map((r) => [r.slot, r.code, r.grade]), [
    ['s4i0', 'SNT 101', 'CC'],
    ['s6i0', 'CIN 101', 'BB'],
  ]);
  // Üçüncü ITB/SNT dersi için boş ortak slot kalmadı.
  assert.deepEqual(match.unmatched.map((r) => r.code), ['ITB 299E']);
});

test('itbSntSlotOptions ITB_SNT slotlarının seçenek birleşimini verir, diğer havuzları katmaz', () => {
  const { slots, options } = itbSntSlotOptions(ITB_PLAN);
  assert.deepEqual([...slots], ['s4i0', 's6i0']);
  assert.deepEqual(options.map((o) => o.code), ['SNT 101', 'SNT 102E', 'CIN 101', 'ITB 205E']);
});

test('plana yerleşmeyen dersler en küçük alanlarla saklanır ve JSON yedeğinde korunur', () => {
  const parsed = parseOBSTranscript(`Öğrenci Numarası : 000000000
Adı : SENTETIK OGRENCI
2023-2024 / Güz Dönemi
MAT 103E Mathematics I 4,00 BB
XYZ 201 Synthetic Outside Course 2,00 BA+
TUR 121 Turkish I 0,00 BL
A.Krd. B.Krd. O.K.Krd. B.Puan Ort.
Sentetik Program
Toplam 6,00 6,00 6,00 20,00 3,33`);
  const match = matchTranscriptToPlan(ITB_PLAN, parsed.records);
  assert.deepEqual(match.unmatched.map((r) => r.code), ['XYZ 201', 'TUR 121']);
  const stored = mergeTranscriptMatch({}, match, { officialGpa: parsed.officialGpa });
  assert.deepEqual(stored.transcript.unmatched, [
    { code: 'XYZ 201', name: 'Synthetic Outside Course', credits: 2, grade: 'BA+', term: '2023-2024 / Güz' },
    { code: 'TUR 121', name: 'Turkish I', credits: 0, grade: 'BL', term: '2023-2024 / Güz' },
  ]);
  for (const item of stored.transcript.unmatched) {
    assert.deepEqual(Object.keys(item).sort(), ['code', 'credits', 'grade', 'name', 'term']);
  }
  const json = JSON.stringify(stored);
  assert.equal(json.includes('SENTETIK OGRENCI'), false);
  assert.equal(json.includes('000000000'), false);
  assert.equal(json.includes('Sentetik Program'), false);
  assert.deepEqual(transcriptUnmatchedList([null, { code: '' }, { code: 'AAA 100', name: 1, credits: 'x' }]), [
    { code: 'AAA 100', name: '', credits: 0, grade: '', term: '' },
  ]);
  const restored = importJSON(exportJSON('X_LS', stored));
  assert.deepEqual(restored.data.transcript.unmatched, stored.transcript.unmatched);
  // Eski kayıt (unmatched alanı yok) hâlâ geçerli bir transkript görüntüsüdür.
  const legacy = { ...stored, transcript: { ...stored.transcript } };
  delete legacy.transcript.unmatched;
  assert.equal(gpaEntries(ITB_PLAN, legacy).source, 'transcript');
});

test('eşdeğer kodlu derste eski VF yerine kronolojik son başarılı notu kullanır', () => {
  const records = parseOBSTranscript(`2024-2025 / Güz Dönemi
BLG 335E Analysis of Algorithms I 3,00 VF
2025-2026 / Bahar Dönemi
CEN 335E Analysis of Algorithms I 3,00 CB`).records;
  const plan = { semesters: [{ items: [
    { course: { code: 'CEN 335E', name: 'Analysis of Algorithms I' } },
  ] }] };
  const match = matchTranscriptToPlan(plan, records);
  assert.equal(match.courseAssignments.length, 1);
  assert.deepEqual(match.courseAssignments[0], {
    code: 'CEN 335E', name: 'Analysis of Algorithms I', credits: 3, grade: 'CB',
    markedRepeat: false, term: '2025-2026 / Bahar', seq: 1,
    prev: 'VF', repeat: true, attempts: 2,
    equivalentCodes: ['BLG 335E', 'CEN 335E'], sourceCode: 'CEN 335E',
    targetCode: 'CEN 335E', targetPlanCode: 'CEN 335E', targetSlot: 's0i0',
  });
  assert.equal(match.unmatched.length, 0);
  assert.deepEqual(mergeTranscriptMatch({}, match).grades['CEN 335E'], { grade: 'CB', prev: 'VF', repeat: true });
});

test('transkript kodu seçmeli havuzda yoksa ders adıyla eşleşir, planın kendi kodu yazılır', () => {
  // Kampüsler arası farklı numaralandırma: aynı ders (Computer Networks)
  // ana kampüste BLG 422E, İTÜ-KKTC planında BLG 430E olarak listeleniyor.
  // Öğrencinin transkriptindeki kod (422E) seçmeli seçenek listesinde
  // (430E) yok — kod eşleşmezse ad eşleşmesi denenmeli ve depoya planın
  // kendi kodu (430E) yazılmalı, aksi halde <select> hiçbir şey göstermez.
  const records = parseOBSTranscript(`2025-2026 / Bahar Dönemi
BLG 422E Computer Networks 3,00 CC`).records;
  const plan = { semesters: [{ items: [
    { elective: { title: '7th Sems. Elect. Course I (MT)', options: [
      { code: 'BLG 413E', name: 'System Programming' },
      { code: 'BLG 430E', name: 'Computer Networks' },
    ] } },
  ] }] };
  const match = matchTranscriptToPlan(plan, records);
  assert.equal(match.unmatched.length, 0);
  assert.deepEqual(match.electiveAssignments.map((r) => [r.slot, r.code, r.grade]), [
    ['s0i0', 'BLG 430E', 'CC'],
  ]);
  const merged = mergeTranscriptMatch({}, match);
  assert.deepEqual(merged.elective.s0i0, { code: 'BLG 430E', grade: 'CC', prev: '' });
});

// Kişisel verisi çıkarılmış gerçek OBS "Transkript Önizleme" metni. Son satır
// "Toplam 122,00 82,00 101,00 191,38 1,89": GANO = 191,38 / 101.
const OBS_FIXTURE = readFileSync(new URL('../fixtures/obs-transcript-redacted.txt', import.meta.url), 'utf8');

// Staj bölümü: sentetik metin (gerçek kurum/öğrenci yok).
const STAJ_TRANSCRIPT = `Öğrenci Numarası : 000000000
Adı : ÖRNEK
2025-2026 / Bahar Dönemi
Ders Kodu Ders Adı Kredi Not
CEN 101E Intr. to Information Systems 2,00 BB
Toplam 2,00 2,00 2,00 6,00 3,00
Akd. Durum İyi Durum
2026-2027 / Güz Dönemi - Devam Eden Dersler
Ders Kodu Ders Adı Kredi
CEN 322E Computer Architecture 3,00
Staj Bilgileri
Kurum Staj Tarihi Staj Süresi Program
Örnek Yazılım A.Ş. 01.07.2025 - 25.08.2025 20 İş Günü Bilgisayar Mühendisliği (İngilizce) (KKTC)
Lisans
İSTANBUL TEKNİK ÜNİVERSİTESİ
ÖĞRENİM BELGESİ
Sayfa 2 / 2
Öğrenci Numarası : 000000000
Adı Soyadı : ÖRNEK KİŞİ
MUAF 09.03.2026 - 06.04.2026 20 İş Günü Bilgisayar Mühendisliği (İngilizce) (KKTC)
Lisans
** Belge Sonu ** ÖN İZLEME`;

test('transkript staj bölümü: süre, tarih ve MUAF ayrışır; kurum ve başlık bilgisi saklanmaz', () => {
  const parsed = parseOBSTranscript(STAJ_TRANSCRIPT);
  assert.deepEqual(parsed.internships, [
    { days: 20, start: '2025-07-01', end: '2025-08-25', exempt: false },
    { days: 20, start: '2026-03-09', end: '2026-04-06', exempt: true },
  ]);
  // Staj satırları ders kaydı olmaz.
  assert.deepEqual(parsed.records.map((r) => r.code), ['CEN 101E']);
  const json = JSON.stringify(parsed.internships);
  for (const bad of ['Örnek Yazılım', 'A.Ş.', 'Bilgisayar', 'Lisans', '000000000', 'ÖRNEK', 'MUAF']) {
    assert.equal(json.includes(bad), false, bad);
  }
});

test('transkript staj: taşan satır, sayfa altbilgisi araya girer, bölüm yoksa boş', () => {
  const wrapped = parseOBSTranscript(`2025-2026 / Güz Dönemi
CEN 101E Intr. to Information Systems 2,00 BB
Staj Bilgileri
Kurum Staj Tarihi Staj Süresi Program
Uzun Adlı Örnek Mühendislik ve
Danışmanlık Ltd. Şti. 02.02.2026 - 27.02.2026 20
İş Günü Makina Mühendisliği
Lisans
Sayfa 3 / 3
ÖN İZLEME
Örnek Kurum 06.07.2026 - 17.07.2026 10 İş Günü Makina Mühendisliği Lisans`);
  assert.deepEqual(wrapped.internships, [
    { days: 20, start: '2026-02-02', end: '2026-02-27', exempt: false },
    { days: 10, start: '2026-07-06', end: '2026-07-17', exempt: false },
  ]);
  assert.equal(wrapped.records.length, 1);
  assert.deepEqual(parseOBSTranscript(`2025-2026 / Güz Dönemi
CEN 101E Intr. to Information Systems 2,00 BB
** Belge Sonu **`).internships, []);
  assert.deepEqual(parseOBSTranscript(OBS_FIXTURE).internships, []);
});

test('staj deposu: transkript birleşir, elle ekle/kaldır, gerekli süre düzeltilir, JSON aktarımı korur', () => {
  assert.deepEqual(internshipSummary({}), { list: [], done: 0, required: 40, remaining: 40, complete: false, isDefault: true });
  let d = addInternship({}, { days: 20, start: '2025-07-01', end: '', exempt: false, institution: 'Gizli A.Ş.' });
  assert.deepEqual(d.internships, [{ days: 20, start: '2025-07-01', end: '', exempt: false, source: 'manual' }]);
  assert.equal(addInternship(d, { days: 0 }), d);
  // Aynı stajı transkript getirince elle eklenen düşer (çift sayım yok).
  d = mergeInternships(d, parseOBSTranscript(STAJ_TRANSCRIPT).internships);
  assert.equal(d.internships.length, 2);
  assert.ok(d.internships.every((x) => x.source === 'transcript'));
  assert.equal(mergeInternships(d, []), d);
  const s = internshipSummary(d);
  assert.equal(s.done, 40);
  assert.equal(s.complete, true);
  d = setInternshipRequired(d, '45');
  assert.equal(internshipSummary(d).remaining, 5);
  assert.equal(internshipSummary(d).isDefault, false);
  assert.equal(setInternshipRequired(d, '').internshipRequired, undefined);
  const restored = importJSON(exportJSON('CEN_LS', d));
  assert.deepEqual(restored.data.internships, d.internships);
  assert.equal(restored.data.internshipRequired, 45);
  d = removeInternship(d, 0);
  assert.equal(d.internships.length, 1);
  assert.equal(removeInternship(removeInternship(d, 0), 0).internships, undefined);
  // Eski kayıt (alan yok) ve bozuk değerler sorunsuz yüklenir.
  assert.deepEqual(internshipList({ internships: [{ days: 'x' }, null, { days: 15, start: 'dün', institution: 'X' }] }), [
    { days: 15, start: '', end: '', exempt: false, source: 'manual' },
  ]);
  assert.equal(importJSON(JSON.stringify({ program: 'CEN_LS', grades: {} })).data.internships, undefined);
});


test('transkript GANO OBS kuralıyla hesaplanır: * işaretli denemeler düşer, FF/VF sayılır, BL ve 0 kredi girmez', () => {
  const parsed = parseOBSTranscript(OBS_FIXTURE);
  assert.equal(parsed.officialGpa, 1.89);
  const result = transcriptGpa(parsed.records);
  assert.equal(result.credits, 101);
  assert.ok(Math.abs(result.points - 191.375) < 1e-9);
  assert.equal(fmtTr2(result.gpa), '1,89');
  assert.equal(fmtTr2(result.gpa), fmtTr2(parsed.officialGpa));
  const counted = transcriptCountedAttempts(parsed.records);
  const byCode = new Map(counted.map((r) => [r.code, r]));
  // Kod değişen tekrarlar: eski deneme `*` ile düşer, yenisi sayılır.
  assert.equal(byCode.has('BLG 112E'), false);
  assert.equal(byCode.get('BBF 103E').grade, 'DC+');
  assert.equal(byCode.has('BLG 335E'), false);
  assert.equal(byCode.get('CEN 335E').grade, 'CB');
  // Aynı kodda son deneme: Güz FF * yerine Yaz FF, Güz FF * yerine BA+.
  assert.equal(byCode.get('EEF 211E').grade, 'FF');
  assert.equal(byCode.get('EHB 222E').grade, 'VF');
  assert.equal(byCode.get('CEN 101E').grade, 'BA+');
  // Plan dışı ders de sayılır; BL ve 0 kredili dersler girmez.
  assert.equal(byCode.get('CIN 101').grade, 'AA');
  assert.equal(byCode.has('TUR 121'), false);
  assert.equal(byCode.has('ATA 121'), false);
  // Devam eden dersler (notsuz) kayıt olarak ayrıştırılmaz.
  assert.equal(parsed.records.some((r) => r.code === 'CEN 411E'), false);
});

test('transkript aktarımı sonrası GANO plana eşleşmeyen dersleri de sayar ve OBS ile aynı çıkar', () => {
  const parsed = parseOBSTranscript(OBS_FIXTURE);
  // Bilerek eksik bir plan: transkriptteki derslerin çoğu eşleşmez.
  const plan = { semesters: [{ items: [
    { course: { code: 'CEN 335E', name: 'Analysis of Algorithms I', credits: 3 } },
    { course: { code: 'BLG 112E', name: 'Discrete Mathematics', credits: 3 } },
    { course: { code: 'MAT 103E', name: 'Mathematics I', credits: 4 } },
    { course: { code: 'XYZ 100', name: 'Not In Transcript', credits: 3 } },
  ] }] };
  const match = matchTranscriptToPlan(plan, parsed.records);
  // `*` işaretli BLG 112E VF yerine eşdeğer, işaretsiz BBF 103E DC+ seçilir.
  assert.equal(match.courseAssignments.find((a) => a.targetCode === 'BLG 112E').grade, 'DC+');
  const stored = mergeTranscriptMatch({}, match, { officialGpa: parsed.officialGpa });
  assert.equal(JSON.stringify(stored.transcript).includes('Analysis'), false);

  const plain = gpaEntries(plan, stored);
  assert.equal(plain.source, 'transcript');
  assert.equal(plain.officialGpa, 1.89);
  assert.equal(fmtTr2(calcGPA(plain.entries)), '1,89');
  assert.equal(plain.entries.reduce((sum, e) => sum + e.credits, 0), 101);

  // Elle not değişince değer OBS'den ayrılabilir; kaynak "edited" olur.
  const edited = setGrade(stored, 'MAT 103E', 'AA');
  const after = gpaEntries(plan, edited);
  assert.equal(after.source, 'edited');
  assert.ok(Math.abs(calcGPA(after.entries) - (191.375 + 4 * (4 - 1.75)) / 101) < 1e-9);
  // Plana yeni not eklemek de "edited" yapar ve paydaya girer.
  const added = gpaEntries(plan, setGrade(stored, 'XYZ 100', 'BB'));
  assert.equal(added.source, 'edited');
  assert.equal(added.entries.reduce((sum, e) => sum + e.credits, 0), 104);
  // Transkript yoksa eski davranış: yalnız plandaki notlar.
  assert.equal(gpaEntries(plan, { grades: stored.grades }).source, 'plan');
  // JSON yedeği transkript görüntüsünü korur.
  const restored = importJSON(exportJSON('X_LS', stored));
  assert.equal(gpaEntries(plan, restored.data).source, 'transcript');
});

test('ilerleme yalnız geçilen dersleri sayar: transkriptte B.Krd 82, FF/VF kredi eklemez', () => {
  const parsed = parseOBSTranscript(OBS_FIXTURE);
  const counted = transcriptCountedAttempts(parsed.records);
  // OBS'nin "Toplam ... 82,00 ..." satırındaki kazanılan (B.Krd) kredi.
  const earned = counted.filter((r) => isPassingGrade(r.grade)).reduce((sum, r) => sum + r.credits, 0);
  assert.equal(earned, 82);
  assert.ok(counted.some((r) => r.grade === 'FF' || r.grade === 'VF'));
  // Plan + aktarım: paneldeki ilerleme tüm sayılan denemelerin geçilenlerinden gelir.
  const plan = { semesters: [{ items: [
    { course: { code: 'CEN 335E', name: 'A', credits: 3, ects: 5 } },
    { course: { code: 'EEF 211E', name: 'B', credits: 3, ects: 4 } },
  ] }] };
  const match = matchTranscriptToPlan(plan, parsed.records);
  const stored = mergeTranscriptMatch({}, match, { officialGpa: parsed.officialGpa });
  const p = progress(gpaEntries(plan, stored).entries, { credits: 130, ects: 240 });
  assert.equal(p.credits.done, 82);
  assert.equal(p.credits.total, 130);
});

test('progress: FF/VF/E ilerlemeye girmez, DD ve muaf girer, BL 0 kredi ekler, transfer korunur', () => {
  const entries = [
    { credits: 3, ects: 5, grade: 'AA' },
    { credits: 3, ects: 5, grade: 'DD' },
    { credits: 3, ects: 5, grade: 'FF' },
    { credits: 3, ects: 5, grade: 'VF' },
    { credits: 3, ects: 5, grade: 'E' },
    { credits: 2, ects: 3, grade: 'BL' },
    { credits: 4, ects: 6, grade: 'M' },
    { credits: 3, ects: 5, grade: '' },
  ];
  const p = progress(entries, { credits: 130, ects: 240 }, { credits: 10, ects: 15 });
  assert.equal(p.credits.done, 3 + 3 + 4 + 10);
  assert.equal(p.ects.done, 5 + 5 + 6 + 15);
  // Tekrar: önceki FF, son AA → tek kayıt AA, bir kez sayılır; son FF ise sayılmaz.
  assert.equal(progress([{ credits: 3, grade: 'AA', prev: 'FF' }], {}).credits.done, 3);
  assert.equal(progress([{ credits: 3, grade: 'FF', prev: 'AA' }], {}).credits.done, 0);
});

test('transkript program adı ek nitelemelere rağmen tek program adayı bulur', () => {
  const candidates = transcriptProgramCandidates([
    { code: 'CEN_LS', name: 'Bilgisayar Mühendisliği (İngilizce) (KKTC) Lisans' },
    { code: 'BLG_LS', name: 'Bilgisayar Mühendisliği Lisans' },
  ], ['Bilgisayar Mühendisliği (KKTC)']);
  assert.deepEqual(candidates.map((p) => p.code), ['CEN_LS']);
});

test('methodToCode/codeToMethod iki yönlü çevirir', () => {
  assert.equal(methodToCode('Fiziksel (Yüz yüze)'), 'f');
  assert.equal(methodToCode('Sanal (Çevrimiçi/Online)'), 'c');
  assert.equal(methodToCode('Bilinmeyen'), '');
  assert.equal(codeToMethod('f'), 'Fiziksel (Yüz yüze)');
  assert.equal(codeToMethod('x'), '');
});

test('codeToSlug/slugToCode çift yönlü (EHB 222E ↔ EHB-222E, BLG 102E)', () => {
  for (const code of ['EHB 222E', 'BLG 102E']) {
    const slug = codeToSlug(code);
    assert.ok(!slug.includes(' '), `${code} → boşluksuz slug: ${slug}`);
    assert.equal(slugToCode(slug), code);
  }
});

test('scopeParams görünüme göre parametreleri kapsar (term global)', () => {
  const p = new URLSearchParams('term=2026-2027-guz&time=ogle&level=LS&method=f&prog=CEN_LS');
  const scoped = scopeParams('onsart', p);
  assert.equal(scoped.get('term'), '2026-2027-guz');
  assert.equal(scoped.get('prog'), 'CEN_LS');
  assert.equal(scoped.get('time'), null);   // dersler'e ait, onsart'ta yok
  assert.equal(scoped.get('level'), null);
  assert.equal(scoped.get('method'), null);

  const eski = new URLSearchParams('fopen=1&fhide=1&taken=1');
  assert.equal(scopeParams('dersplanim', eski).get('fopen'), '1');
  assert.equal(scopeParams('dersplanim', eski).get('fhide'), null);
  assert.equal(scopeParams('dersler', eski).get('taken'), null);
});

test('parseCodes virgül/boşluk/satırla ayrılmış kodları temizler', () => {
  assert.deepEqual(parseCodes('blg 102e, MAT 101E\nCEN 102'), ['BLG 102E', 'MAT 101E', 'CEN 102']);
  assert.deepEqual(parseCodes('BLG 102E BLG 102E MAT 101E'), ['BLG 102E', 'MAT 101E']); // boşluk ayraçlı + tekrar
  assert.deepEqual(parseCodes('BLG102E'), ['BLG 102E']); // boşluksuz
  assert.deepEqual(parseCodes(''), []);
});

test('formatInt binlik ayracı nokta olarak koyar', () => {
  assert.equal(formatInt(7669), '7.669');
  assert.equal(formatInt(60), '60');
  assert.equal(formatInt(0), '0');
  assert.equal(formatInt(1234567), '1.234.567');
});

test('fold Türkçe karakterleri ASCII katar', () => {
  assert.equal(fold('İTÜ Mühendislik ŞŞ ĞĞ'), 'itu muhendislik ss gg');
  assert.equal(fold('BIL 100E'), 'bil 100e');
  assert.equal(fold(''), '');
});

test('normSearch boşluğu kaldırır · iki sekmede ortak arama anahtarı', () => {
  // "BLG 102E", "BLG102E" ve "BLG  102  E" aynı anahtarı üretmeli.
  assert.equal(normSearch('BLG 102E'), 'blg102e');
  assert.equal(normSearch('BLG102E'), 'blg102e');
  assert.equal(normSearch('BLG  102  E'), 'blg102e');
  // Türkçe karakterler de katlanır (fold Ş→s ASCII yapar).
  assert.equal(normSearch('Mühendislik  Gülşen'), 'muhendislikgulsen');
  assert.equal(normSearch(''), '');
});

test('searchMatch boşluksuz ve E-soneki farkını görmezden gelir', () => {
  // Hay normalizasyonlu gelir (normSearch): boşluksuz yazım eşleşir.
  assert.equal(searchMatch('blg102e', 'blg102edoğaldilişleme'), true);
  assert.equal(searchMatch('blg102e', 'blg102e'), true);
  // E-soneki: "BLG 102E" araması "BLG 102" dersini de bulur.
  assert.equal(searchMatch('blg102e', 'blg102'), true);
  assert.equal(searchMatch('blg102', 'blg102e'), true); // ters yön (boşluksuz hay alt-string)
  // E'siz kelime için E düşürme yok ("blg" → "blg" zaten; "eee" sonu e işe karışmaz).
  assert.equal(searchMatch('blg', 'blg102e'), true);
  // İlgisiz hay'da eşleşme yok.
  assert.equal(searchMatch('blg102e', 'turb101'), false);
  assert.equal(searchMatch('blg102', 'blg100'), false);
});

// Alan bazlı arama eşleştirmesi (matchRow): alanlar courses.js'teki gibi
// normalize edilir — kod boşluksuz (normSearch), ad/hoca boşluklu (fold).
const searchFields = (o) => ({
  crn: fold(o.crn ?? ''),
  code: normSearch(o.code ?? ''),
  name: fold(o.name ?? ''),
  instructor: fold(o.instructor ?? ''),
});

test('matchRow: "engineering ma" BLG 411E eşleşmez (kısa terim kelime ortasında)', () => {
  const f = searchFields({ crn: '12345', code: 'BLG 411E', name: 'Software Engineering', instructor: 'Tolga Ovatman' });
  // "engineering" ad kelime başında ama "ma" (2 karakter) yalnızca kelime başından
  // eşleşir — "Ovatman" içinde ortada, kod/ad/crn'de yok → terim elenir.
  assert.equal(matchRow(['engineering', 'ma'], f), null);
});

test('matchRow: "blg411e" / "BLG 411E" / "blg 411" BLG 411E eşleştirir', () => {
  const f = searchFields({ crn: '12345', code: 'BLG 411E', name: 'Software Engineering', instructor: 'Tolga Ovatman' });
  assert.ok(matchRow(['blg411e'], f), 'boşluksuz kod');
  assert.ok(matchRow(['blg', '411e'], f), '"BLG 411E" iki terime bölünür');
  assert.ok(matchRow(['blg', '411'], f), '"blg 411" kod ortası eşleşmesi (411 ≥3 karakter)');
  // E-sonek: "BLG 102E" araması "BLG 102" dersini de bulur.
  const g = searchFields({ crn: '1', code: 'BLG 102', name: 'Doğal Dil İşleme', instructor: 'X' });
  assert.ok(matchRow(['blg102e'], g), 'E-sonek kod alanında yok sayılır');
});

test('matchRow: tek terim hoca eşleşmesi geçerli ("ovatman")', () => {
  const f = searchFields({ crn: '12345', code: 'BLG 411E', name: 'Software Engineering', instructor: 'Tolga Ovatman' });
  const m = matchRow(['ovatman'], f);
  assert.ok(m);
  assert.equal(m.hits[0].field, 'instructor');
});

test('matchRow: çok terimde yalnızca hoca eşleşmesi ancak ad soyad gibiyse sayılır', () => {
  const f = searchFields({ crn: '12345', code: 'BLG 411E', name: 'Software Engineering', instructor: 'Tolga Ovatman' });
  // Her terim hocanın bir sözcüğünün başından tutuyor → ad soyad araması, geçerli.
  assert.ok(matchRow(['tolga', 'ovatman'], f));
  // Sözcük ortası eşleşmeler (kod/ad eşleşmesi de yok) elenir.
  assert.equal(matchRow(['olga', 'vatman'], f), null);
});

test('matchRow: ad kelime başı hoca kelime başından önce skorlanır', () => {
  const nameHit = matchRow(['software'], searchFields({ code: 'BLG 411E', name: 'Software Engineering', instructor: 'Zeynep' }));
  const instrHit = matchRow(['software'], searchFields({ code: 'BLG 512E', name: 'Algorithms', instructor: 'Software Ovatman' }));
  assert.ok(nameHit && instrHit);
  assert.ok(nameHit.score > instrHit.score, 'ad kelime başı hoca kelime başından üstte');
});

test('matchRow: "ısı"↔"isi", "İST"↔"ist" karşılıklı (fold katlar)', () => {
  const isi = searchFields({ code: 'ISI 201E', name: 'Isı Transferi', instructor: 'Z' });
  assert.ok(matchRow(['isi'], isi), '"ısı" araması "Isı"yı bulur');
  assert.ok(matchRow(['isi'], searchFields({ code: 'ISI 201E', name: 'Isı Transferi', instructor: 'Z' })));
  const ist = searchFields({ code: 'IST 102E', name: 'İstatistik', instructor: 'Z' });
  assert.ok(matchRow(['ist'], ist), '"İST" araması "ist" koduyla bulur');
});

test('matchRow: "ma" kelime başı verir, Ovatman\'ı vermez', () => {
  assert.ok(matchRow(['ma'], searchFields({ code: 'MAT 101E', name: 'Matematik', instructor: 'A' })), '"ma" Matematikte kelime başı');
  assert.ok(matchRow(['ma'], searchFields({ code: 'MAL 201', name: 'Malzeme Bilimi', instructor: 'B' })), '"ma" Malzemede kelime başı');
  assert.equal(matchRow(['ma'], searchFields({ code: 'BLG 411E', name: 'Software Engineering', instructor: 'Tolga Ovatman' })), null, '"ma" Ovatman içinde ortada');
});

test('markField: kod alanında boşluk geri eşlemesi', () => {
  assert.equal(markField('BLG 411E', 'code', [{ at: 0, len: 6 }]), '<mark>BLG 411</mark>E');
  assert.equal(markField('BLG 411E', 'code', [{ at: 3, len: 3 }]), 'BLG <mark>411</mark>E');
  assert.equal(markField('Software Engineering', 'name', [{ at: 0, len: 8 }]), '<mark>Software</mark> Engineering');
  // Örtüşen aralıklar birleşir; vuruş yoksa metin aynen kalır.
  assert.equal(markField('BLG 411E', 'code', [{ at: 0, len: 6 }, { at: 0, len: 3 }]), '<mark>BLG 411</mark>E');
  assert.equal(markField('BLG 411E', 'code', null), 'BLG 411E');
});

test('suggestDrop en kesin terimi önerir (engineering ma → engineering)', () => {
  // "ma" düşünce "engineering" az sonuç verir (kesin); "engineering" düşünce
  // "ma" çok sonuç verir (gürültü). En az sonuç bırakanı düşür → 'engineering' öner.
  const countFor = (sub) => (sub.length === 1 && sub[0] === 'engineering' ? 1 : 50);
  assert.equal(suggestDrop(['engineering', 'ma'], countFor), 1); // 'ma' düşer
  // Hiçbir alt küme sonuç vermiyorsa öneri yok.
  assert.equal(suggestDrop(['x', 'y'], () => 0), -1);
  // Tek terimde düşürme anlamsız.
  assert.equal(suggestDrop(['engineering'], countFor), -1);
});

test('trNum Türkçe sayı biçimi: virgül, tam sayıda ,0 yok', () => {
  assert.equal(trNum(15), '15');
  assert.equal(trNum(15.0), '15');
  assert.equal(trNum(12.5), '12,5');
  assert.equal(trNum(3), '3');
  assert.equal(trNum(3.5), '3,5');
  assert.equal(trNum(null), '');
  assert.equal(trNum(undefined), '');
});

test('termLabel dönem slug kısaltır', () => {
  assert.equal(termLabel('2025-2026-guz'), '2025-26 Güz');
  assert.equal(termLabel('2024-2025-yaz'), '2024-25 Yaz');
  assert.equal(termLabel('2023-2024-bahar'), '2023-24 Bahar');
});

test('buildingOf yer alanından bina ayıklar', () => {
  assert.equal(buildingOf('Ayazağa/İnşaat Binası-D100'), 'İnşaat Binası');
  assert.equal(buildingOf('Süleyman Demirel Kültür Merkezi'), 'Süleyman Demirel Kültür Merkezi');
  assert.equal(buildingOf(''), '');
  assert.equal(buildingOf(undefined), '');
});

test('buildingName kodu resmî adla değiştirir', () => {
  const buildings = [
    { code: 'BBB', name: 'Bilgisayar ve Bilişim Binası' },
    { code: 'undeclared', name: 'İlgili Bölümce Açıklanacak' },
  ];
  assert.equal(buildingName('BBB', buildings), 'Bilgisayar ve Bilişim Binası');
  assert.equal(buildingName('undeclared', buildings), 'İlgili Bölümce Açıklanacak');
  // Eşleşme yoksa kod aynen döner (eski davranış).
  assert.equal(buildingName('XXX', buildings), 'XXX');
  assert.equal(buildingName('', buildings), '');
  assert.equal(buildingName('BBB', null), 'BBB');
});

test('parseTurkishDate Türkçe ay adını Date yapar', () => {
  assert.deepEqual(parseTurkishDate('09 Temmuz 2026'), new Date(2026, 6, 9));
  assert.deepEqual(parseTurkishDate('1 Ocak 2024'), new Date(2024, 0, 1));
  assert.deepEqual(parseTurkishDate('31 Aralık 2025'), new Date(2025, 11, 31));
});

test('parseTurkishDate bozuk girdide null döner', () => {
  assert.equal(parseTurkishDate(''), null);
  assert.equal(parseTurkishDate('foo'), null);
  assert.equal(parseTurkishDate('32 Ocak 2026'), null);
  assert.equal(parseTurkishDate('09 Bogus 2026'), null);
  assert.equal(parseTurkishDate(null), null);
});

test('parseTurkishDateRange aralıkları ve tek tarihi çözer', () => {
  assert.deepEqual(parseTurkishDateRange('24 - 26 Ağustos 2026'),
    { start: new Date(2026, 7, 24), end: new Date(2026, 7, 26) });
  assert.deepEqual(parseTurkishDateRange('28 Ağustos - 01 Eylül 2023'),
    { start: new Date(2023, 7, 28), end: new Date(2023, 8, 1) });
  assert.deepEqual(parseTurkishDateRange('29 Aralık 2025 - 02 Ocak 2026'),
    { start: new Date(2025, 11, 29), end: new Date(2026, 0, 2) });
  const one = parseTurkishDateRange('09 Temmuz 2026');
  assert.deepEqual(one, { start: new Date(2026, 6, 9), end: new Date(2026, 6, 9) });
  assert.equal(parseTurkishDateRange('Bilinmiyor'), null);
  assert.equal(parseTurkishDateRange(''), null);
});

test('calendarDayState tek tarihte geçmiş/bugün/gelecek sınıflandırır', () => {
  const today = new Date(2026, 7, 13); // 13 Ağustos 2026
  assert.deepEqual(calendarDayState('09 Temmuz 2026', today), { past: true, now: false, label: '35 gün geçti' });
  assert.deepEqual(calendarDayState('13 Ağustos 2026', today), { past: false, now: true, label: 'Bugün' });
  const future = calendarDayState('09 Aralık 2026', today);
  assert.equal(future.past, false);
  assert.equal(future.now, false);
  assert.ok(future.label.endsWith('gün kaldı'));
});

test('calendarDayState aralıkta devam/geçmiş/gelecek sınıflandırır', () => {
  const today = new Date(2026, 7, 13); // 13 Ağustos 2026
  // Bitmemiş, bugün içinde sürüyor.
  assert.deepEqual(calendarDayState('10 - 15 Ağustos 2026', today), { past: false, now: true, label: 'Devam ediyor' });
  // Bitiş bugünden önce -> geçmiş (bitişe göre).
  assert.equal(calendarDayState('01 - 05 Ağustos 2026', today).past, true);
  // Başlangıç bugünden sonra -> gelecek (başlangıca göre).
  assert.equal(calendarDayState('24 - 26 Ağustos 2026', today).past, false);
  assert.ok(calendarDayState('24 - 26 Ağustos 2026', today).label.includes('11 gün kaldı'));
});

test('calendarDayState çözümlenemeyen tarihi "gelecek" sayar', () => {
  assert.deepEqual(calendarDayState('Belirsiz', new Date(2026, 7, 13)), { past: false, now: false, label: '' });
});

test('calendarDayState ISO start/end varsa Türkçe metne tercih eder', () => {
  const today = new Date(2026, 7, 13); // 13 Ağustos 2026
  // JS'in çözemediği gömülü saatli aralık, ISO ile doğru sınıflandırılır.
  const iso = { start: '2026-08-10', end: '2026-08-15' };
  assert.deepEqual(calendarDayState('28 Eylül 10:00 - 02 Ekim 2026 17:00', today, iso),
    { past: false, now: true, label: 'Devam ediyor' });
  // ISO gelecekte: Türkçe metin çözülmese bile doğru.
  const future = calendarDayState('çözülemez', today, { start: '2026-09-10', end: '2026-09-11' });
  assert.equal(future.past, false);
  assert.ok(future.label.includes('gün kaldı'));
  // Bozuk ISO geri Türkçe metne düşer.
  assert.equal(calendarDayState('Belirsiz', today, { start: 'xx', end: '' }).label, '');
});

test('timeAgo kısa "ne kadar önce" metni üretir', () => {
  const now = Date.UTC(2026, 7, 13, 12, 0, 0);
  assert.equal(timeAgo('2026-08-13T12:00:00Z', now), 'şimdi');
  assert.equal(timeAgo('2026-08-13T11:56:00Z', now), '4 dk önce');
  assert.equal(timeAgo('2026-08-13T06:00:00Z', now), '6 sa önce');
  assert.equal(timeAgo('2026-08-10T12:00:00Z', now), '3 gün önce');
  assert.equal(timeAgo('bozuk', now), '');
});

test('fillMeasured ölçüm zamanı etiketi üretir; zamansız boş', () => {
  const now = Date.UTC(2026, 7, 13, 12, 0, 0);
  assert.equal(fillMeasured('2026-08-13T06:00:00Z', now), 'en son 6 sa önce ölçüldü');
  assert.equal(fillMeasured('2026-08-10T12:00:00Z', now), 'en son 3 gün önce ölçüldü');
  assert.equal(fillMeasured('', now), '');
  assert.equal(fillMeasured(null, now), '');
  assert.equal(fillMeasured('bozuk', now), '');
});

test('splitInstructors çoklu hocayı ayırır', () => {
  assert.deepEqual(splitInstructors('Burak Berk Üstündağ, Gökhan İnce'), ['Burak Berk Üstündağ', 'Gökhan İnce']);
  assert.deepEqual(splitInstructors('A; B | C'), ['A', 'B', 'C']);
  assert.deepEqual(splitInstructors('Tek Hoca'), ['Tek Hoca']);
  assert.deepEqual(splitInstructors(''), []);
  assert.deepEqual(splitInstructors(null), []);
  assert.deepEqual(splitInstructors('  '), []);
});

test('obsDeepLink koddan OBS katalog formu bağlantısı üretir', () => {
  assert.equal(obsDeepLink('BLG 102E'),
    'https://obs.itu.edu.tr/public/DersKatalog/DersKatalogBilgiBransDersKodu?bransKodu=BLG&dersNo=102');
  assert.ok(obsDeepLink('MAT 101').includes('bransKodu=MAT&dersNo=101'));
  assert.equal(obsDeepLink(''), '');
  assert.equal(obsDeepLink('ders'), '');
});

test('gradePassPct ≥CC+ geçme oranını yüzde yapar', () => {
  // AKM 204: AA 42, BA+ 33, BB+ 32, CB+ 34, CC+ 16, FF 19 — toplam 633
  const g = { AA: 42, 'BA+': 33, 'BB+': 32, 'CB+': 34, 'CC+': 16, FF: 19 };
  const pct = gradePassPct(g, 633);
  assert.ok(pct > 0 && pct <= 100);
  assert.equal(gradePassPct(g, 0), 0);
  assert.equal(gradePassPct({}, 10), 0);
});

test('gradeMode en sık harf notunu ve yüzdesini verir', () => {
  const g = { AA: 25, 'BA+': 6, VF: 42, FF: 19 };
  const mode = gradeMode(g, 239);
  assert.equal(mode.grade, 'VF');
  assert.equal(mode.pct, Math.round((42 / 239) * 100));
  assert.equal(gradeMode({}, 10).grade, '·');
});

test('sessionHours oturum sürelerini toplar ve yuvarlar', () => {
  assert.equal(sessionHours(['08:30/11:29']), 3);
  assert.equal(sessionHours(['08:30/11:29', '13:00/15:59']), 6);
  assert.equal(sessionHours(['09:00/12:00', '13:00/16:00', '18:00/21:00']), 9);
  assert.equal(sessionHours([]), 0);
  assert.equal(sessionHours(null), 0);
  assert.equal(sessionHours(['Ders saati ilan edilecek']), 0);
});

test('fillBar kapasitesiz şubede çubuk basmaz', () => {
  assert.equal(fillBar(0, 5), '·');
  const html = fillBar(50, 25);
  assert.ok(html.includes('%50'));
  assert.ok(html.includes('bar'));
});

test('fillBar tam ve kritik doluluk sınıflarını verir', () => {
  assert.ok(fillBar(10, 10).includes('full'));
  assert.ok(fillBar(20, 18).includes('tight'));
  assert.ok(fillBar(20, 10).includes('bar '));
});

test('fillBar detail varyantı: yazılan/kapasite · %pct + aynı sınıflar', () => {
  const d = fillBar(60, 40, { detail: true });
  assert.ok(d.includes('40 / 60 · %67'), d);
  assert.ok(d.includes('bar '), 'tight sınıfı eklenmezken bar mevcut');
  const full = fillBar(60, 60, { detail: true });
  assert.ok(full.includes('60 / 60 · %100') && full.includes('full'), full);
  const tight = fillBar(60, 55, { detail: true });
  assert.ok(tight.includes('tight'), tight);
  // Varsayılan davranış değişmez.
  assert.ok(!fillBar(60, 40).includes('40 / 60'));
});

test('quotaState karar için kalan yeri ve durumu hesaplar', () => {
  assert.deepEqual(quotaState(0, 5), { capacity: 0, enrolled: 5, remaining: 0, pct: 0, kind: 'unknown' });
  assert.equal(quotaState(50, 34).kind, 'open');
  assert.deepEqual(quotaState(50, 47), { capacity: 50, enrolled: 47, remaining: 3, pct: 94, kind: 'tight' });
  assert.equal(quotaState(50, 50).kind, 'full');
  assert.equal(quotaState(50, 52).remaining, 0);
});

test('quotaDisplay tek sayısal temsil üretir (fosfor çubuk çıktısı kaldırıldı)', () => {
  const open = quotaDisplay(50, 34);
  assert.ok(open.includes('34 / 50'));
  assert.ok(!open.includes('quota-fosfor'));
  assert.ok(!open.includes('class="fill"'));

  const tight = quotaDisplay(50, 47);
  assert.ok(tight.includes('47 / 50'));
  assert.ok(!tight.includes('quota-state'), 'tight durumda artık ayrı bir "X yer" etiketi gösterilmiyor');
  const full = quotaDisplay(50, 52, { detail: true });
  assert.ok(full.includes('52 kayıtlı · 50 kontenjan'));
  assert.ok(full.includes('quota-state full">dolu'));
  assert.equal(quotaDisplay(0, 5), '·');
});

test('trendChart dönem bazında SVG üretir (iç içe çubuk + tam etiket)', () => {
  const byTerm = new Map([
    ['2025-2026-guz', [{ cap: 50, enr: 30 }, { cap: 50, enr: 40 }]],
    ['2025-2026-bahar', [{ cap: 60, enr: 60 }]],
  ]);
  const svg = trendChart(byTerm);
  assert.ok(svg.startsWith('<figure class="trend">'));
  assert.ok(svg.includes('<svg'));
  // Dönem başına bir iç içe çubuk (kontenjan çerçeve + doluluk dolu).
  assert.equal((svg.match(/<rect /g) || []).length, 4);
  assert.ok(svg.includes('>2026 Güz<'));
  assert.ok(svg.includes('>2026 Bahar<'));
  // 8'den az dönem: "hepsini göster" yok; kronolojik sıra.
  assert.ok(!svg.includes('t-more'));
});

test('trendChart 8+ dönemde "hepsini göster" üretir, limit=0 hepsini çizer', () => {
  const byTerm = new Map();
  for (let i = 0; i < 14; i++) {
    const slug = `20${String(20 + Math.floor(i / 3)).padStart(2, '0')}-20${String(20 + Math.floor(i / 3) + 1).slice(2)}-${['guz', 'bahar', 'yaz'][i % 3]}`;
    byTerm.set(slug, [{ cap: 60, enr: 40 + i }]);
  }
  const svg8 = trendChart(byTerm);
  assert.ok(svg8.includes('t-more')); // >8 dönem → hepsini göster
  assert.equal((svg8.match(/<rect /g) || []).length, 16); // 8 × 2
  const svgAll = trendChart(byTerm, 0);
  assert.ok(!svgAll.includes('t-more'));
  assert.equal((svgAll.match(/<rect /g) || []).length, 28); // 14 × 2
});

test('trendChart boş girdide bozulmaz', () => {
  assert.ok(trendChart(new Map()).includes('<svg'));
});

test('sortValue satır alanlarını ve doluluğu döndürür', () => {
  const row = ['100', 'BLG 101E', 'Algorithms', 'BIL', 'Hoca', 'Pazartesi 09:30/12:29', 50, 25];
  assert.equal(sortValue(row, 'crn'), '100');
  assert.equal(sortValue(row, 'code'), 'BLG 101E');
  assert.equal(sortValue(row, 'cap'), 50);
  assert.equal(sortValue(row, 'enr'), 25);
  assert.equal(sortValue(row, 'fill'), 0.5);
  assert.equal(sortValue(row, 'when'), 'Pazartesi 09:30/12:29');
});

test('sortValue sıfır kapasitede doluluğu -1 verir', () => {
  assert.equal(sortValue(['1', 'X 1', '', '', '', '', 0, 3], 'fill'), -1);
});

test('parseWhen oturumları gün + dakika aralığına çevirir', () => {
  const got = parseWhen('Pazartesi 08:30/12:29 | Çarşamba 13:00/16:59');
  assert.equal(got.length, 2);
  assert.deepEqual(got[0], { day: 'Pazartesi', start: 8 * 60 + 30, end: 12 * 60 + 29 });
  assert.deepEqual(got[1], { day: 'Çarşamba', start: 13 * 60, end: 16 * 60 + 59 });
});

test('parseWhen bozuk/boş girdilerde sessizce geçer', () => {
  assert.equal(parseWhen('').length, 0);
  assert.equal(parseWhen('Pazartesi 08:30/12:29 | ').length, 1);
  assert.equal(parseWhen('Ders saati ilan edilecek').length, 0);
  assert.equal(parseWhen('Pazartesi').length, 0);
  assert.equal(parseWhen('08:30/12:29').length, 0);
});

test('timeBucket saat dilimini doğru kovaya koyar', () => {
  assert.equal(timeBucket(8 * 60 + 30), 'sabah');
  assert.equal(timeBucket(11 * 60 + 59), 'sabah');
  assert.equal(timeBucket(12 * 60), 'ogle');
  assert.equal(timeBucket(16 * 60 + 59), 'ogle');
  assert.equal(timeBucket(17 * 60), 'aksam');
  assert.equal(timeBucket(20 * 60), 'aksam');
});

// Gün filtresi tam-token eşleşmeli; "Pazar", "Pazartesi"yi; "Cuma",
// "Cumartesi"yi eşleştirmemeli.
test('matchesDay Pazar Pazartesi eşleştirmez (eski alt-dize hatası)', () => {
  assert.equal(matchesDay('Pazartesi 08:30/12:29 | Çarşamba 13:00/16:59', 'Pazar'), false);
});
test('matchesDay Cuma Cumartesi eşleştirmez', () => {
  assert.equal(matchesDay('Cumartesi 09:00/12:00', 'Cuma'), false);
});
test('matchesDay tam günü eşleştirir', () => {
  assert.equal(matchesDay('Pazartesi 08:30/12:29', 'Pazartesi'), true);
  assert.equal(matchesDay('Pazar 09:00/12:00', 'Pazar'), true);
  assert.equal(matchesDay('Cuma 08:30/12:29', 'Cuma'), true);
  assert.equal(matchesDay('', 'Pazartesi'), false);
});

// ---- Önşart AND/OR ayrıştırıcısı ----

test('courseProgress: geçti/kaldı, transkript ve seçmeli slot notlarından', () => {
  const all = {
    CEN_LS: {
      grades: { 'MAT 103E': { grade: 'DD', prev: 'FF' }, 'FIZ 101E': { grade: 'FF' }, 'KIM 101E': { grade: 'E' }, 'TUR 101': { grade: 'BL' } },
      elective: { s2i5: { code: 'SNT 102', grade: 'BB' }, s3i4: { code: 'ECN 201', grade: 'VF' } },
      transcript: { entries: [{ code: 'ING 100', grade: 'P' }, { code: 'MAT 103E', grade: 'FF', key: 'g:MAT 103E' }], planKeys: {} },
    },
    BLG_LS: { grades: { 'FIZ 101E': { grade: 'CC' } } },
  };
  const p = courseProgress(all, 'CEN_LS');
  assert.equal(p.any, true);
  assert.equal(p.status.get('MAT 103E'), 'passed');
  assert.equal(p.status.get('FIZ 101E'), 'passed', 'başka programda geçilen ders de geçti sayılır');
  assert.equal(p.status.get('TUR 101'), 'passed');
  assert.equal(p.status.get('ING 100'), 'passed');
  assert.equal(p.status.get('SNT 102'), 'passed');
  assert.equal(p.status.get('ECN 201'), 'failed');
  assert.equal(p.status.has('KIM 101E'), false, 'eksik (E) ne geçti ne kaldı');
  assert.equal(p.slots.get('s2i5'), 'passed');
  assert.equal(p.slots.get('s3i4'), 'failed');
  assert.equal(courseProgress(all, 'BLG_LS').slots.size, 0);
  assert.equal(courseProgress({}, '').any, false);
});

test('reqSatisfied: VE/VEYA ve asgari not', () => {
  const best = new Map([['MAT 102E', 'DD'], ['FIZ 101E', 'BB']]);
  assert.equal(reqSatisfied(parseReq('( MAT 102 MIN. DD Veya MAT 102E MIN. DD )'), best), true);
  assert.equal(reqSatisfied(parseReq('MAT 102E MIN. DD Ve FIZ 101E MIN. DD'), best), true);
  assert.equal(reqSatisfied(parseReq('MAT 102E MIN. CC Ve FIZ 101E MIN. DD'), best), false);
  assert.equal(reqSatisfied(parseReq('MAT 102E MIN. DD Ve KIM 101E MIN. DD'), best), false);
  assert.ok(gradeRank('BL') > gradeRank('AA'));
  assert.equal(gradeRank('E'), -1);
});


test('parseReq VEYA alternatiflerini ayırır, hepsi "biri yeter" olur', () => {
  const tree = parseReq('( MAT 102 MIN. DD Veya MAT 102E MIN. DD ) Veya ( MAT 104 MIN. DD Veya MAT 104E MIN. DD )');
  assert.equal(tree.type, 'or');
  assert.equal(tree.items.length, 2);
  const alts = [...reqAlts(tree)].sort();
  assert.deepEqual(alts, ['MAT 102', 'MAT 102E', 'MAT 104', 'MAT 104E']);
});

test('parseReq VE tümünü gerektirir, alternatif yok', () => {
  const tree = parseReq('MAT 101 MIN. DD Ve MAT 102 MIN. DD');
  assert.equal(tree.type, 'and');
  assert.equal(reqAlts(tree).size, 0);
});

test('parseReq karışık yapı: (A Ve B) Veya C', () => {
  const tree = parseReq('( MAT 101 MIN. DD Ve MAT 102 MIN. DD ) Veya MAT 103 MIN. DD');
  assert.equal(tree.type, 'or');
  const alts = [...reqAlts(tree)].sort();
  // A+B birlikte bir seçenek, C tek başına bir seçenek — hiçbiri bireysel zorunlu değil.
  assert.deepEqual(alts, ['MAT 101', 'MAT 102', 'MAT 103']);
});

test('parseReq tek ders ve boş girdi', () => {
  const tree = parseReq('MAT 101');
  assert.equal(tree.type, 'code');
  assert.equal(tree.code, 'MAT 101');
  assert.equal(reqAlts(tree).size, 0);
  assert.equal(parseReq(''), null);
  assert.equal(parseReq('   '), null);
});

test('parseReq gerçek OBS örneği (AKM 202)', () => {
  const expr = '( MAT 102 MIN. FF Veya MAT 102E MIN. FF ) Veya ( MAT 104 MIN. FF Veya MAT 104E MIN. FF )';
  const alts = [...reqAlts(parseReq(expr))].sort();
  assert.deepEqual(alts, ['MAT 102', 'MAT 102E', 'MAT 104', 'MAT 104E']);
});

// ---- Favoriler / program kaydı (localStorage shim ile) ----

const storeMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
  setItem: (k, v) => storeMap.set(k, v),
  removeItem: (k) => storeMap.delete(k),
};

test('versioned storage eski kaydı taşır, bozuk/engelli depolamada fallback döndürür', () => {
  storeMap.clear();
  storeMap.set('legacy-pref', JSON.stringify({ enabled: true }));
  const migrated = readLocalState('pref', {
    fallback: {}, legacyKey: 'legacy-pref', validate: isPlainObject,
  });
  assert.deepEqual(migrated, { enabled: true });
  assert.ok(storeMap.has(versionedKey('pref')));
  assert.equal(writeLocalState('pref', { enabled: false }, { validate: isPlainObject }), true);
  assert.deepEqual(readLocalState('pref', { fallback: {}, validate: isPlainObject }), { enabled: false });

  storeMap.set(versionedKey('broken'), '{bad json');
  assert.deepEqual(readLocalState('broken', { fallback: { safe: true }, validate: isPlainObject }), { safe: true });
  const originalGet = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = () => { throw new Error('blocked'); };
  assert.equal(readLocalState('blocked', { fallback: 'ok' }), 'ok');
  globalThis.localStorage.getItem = originalGet;
});

test('favori toggle ekler ve kaldırır', () => {
  storeMap.clear();
  assert.equal(fav.toggleFavorite('2025-2026-yaz', 'BLG', '100'), true);
  assert.equal(fav.isFavorite('2025-2026-yaz', 'BLG', '100'), true);
  assert.equal(fav.toggleFavorite('2025-2026-yaz', 'BLG', '100'), false);
  assert.equal(fav.isFavorite('2025-2026-yaz', 'BLG', '100'), false);
});

test('favoriler döneme özeldir', () => {
  storeMap.clear();
  fav.toggleFavorite('2025-2026-yaz', 'BLG', '100');
  assert.equal(fav.isFavorite('2025-2026-bahar', 'BLG', '100'), false);
});

test('program kaydına ekleme tekrar eklemez', () => {
  storeMap.clear();
  assert.equal(fav.addToSchedule('2025-2026-yaz', 'BLG', '100'), true);
  assert.equal(fav.addToSchedule('2025-2026-yaz', 'BLG', '100'), false);
  assert.equal(fav.loadSchedule().length, 1);
  fav.removeFromSchedule('2025-2026-yaz', 'BLG', '100');
  assert.equal(fav.loadSchedule().length, 0);
});

// ---- OBS CRN doldurma snippet'i ----

test('buildSnippet seçilen CRNleri koda gömer', () => {
  const code = buildSnippet(['30263', '30320']);
  assert.ok(code.includes("'30263'"));
  assert.ok(code.includes("'30320'"));
  assert.ok(code.startsWith('!function'));
  assert.ok(code.endsWith('}();'));
});

// ---- Alabilen programlar (r[10]) normalizasyonu ----

// Tarihsel dönemlerde alan tek öğeli virgüllü string olabiliyor; dropdown ve
// filtre her biçimi tekil kod listesine indirgemeli.
test('programList dizi ve virgüllü string girdiyi aynı listeye indirger', () => {
  assert.deepEqual(programList([null, '', '', '', '', '', 0, 0, '', '', ['AIN_LS', 'BIO_LS']]), ['AIN_LS', 'BIO_LS']);
  assert.deepEqual(programList([null, '', '', '', '', '', 0, 0, '', '', ['AIN_LS, BIO_LS, CEV_LS']]), ['AIN_LS', 'BIO_LS', 'CEV_LS']);
  assert.deepEqual(programList([null, '', '', '', '', '', 0, 0, '', '', 'BLG_LS; MAT_LS | TEK_LS']), ['BLG_LS', 'MAT_LS', 'TEK_LS']);
});

test('programList boş/eksik alanda boş liste döndürür', () => {
  assert.deepEqual(programList([null, '', '', '', '', '', 0, 0]), []);
  assert.deepEqual(programList([null, '', '', '', '', '', 0, 0, '', '', []]), []);
  assert.deepEqual(programList([null, '', '', '', '', '', 0, 0, '', '', null]), []);
});

test('groupCourseRows aynı dersin şubelerini sırayı bozmadan tek grupta toplar', () => {
  const rows = [
    ['10001', 'TUR 101', 'Türk Dili I', 'TUR'],
    ['10002', 'TUR 101', 'Türk Dili I', 'TUR'],
    ['20001', 'MAT 101', 'Matematik I', 'MAT'],
  ];
  const groups = groupCourseRows(rows);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].code, 'TUR 101');
  assert.deepEqual(groups[0].rows.map((row) => row[0]), ['10001', '10002']);
  assert.equal(groups[1].rows[0][0], '20001');
});

test('cachedGroupCourseRows aynı filtre sonucunu yeniden gruplamaz, yeni diziyi ayırır', () => {
  const firstRows = [
    ['10001', 'TUR 101', 'Türk Dili I', 'TUR'],
    ['10002', 'TUR 101', 'Türk Dili I', 'TUR'],
  ];
  const first = cachedGroupCourseRows(firstRows);
  assert.equal(cachedGroupCourseRows(firstRows), first, 'aynı filtre dizisi aynı grup sonucunu paylaşır');

  const secondRows = [...firstRows, ['20001', 'MAT 101', 'Matematik I', 'MAT']];
  const second = cachedGroupCourseRows(secondRows);
  assert.notEqual(second, first, 'yeni filtre/sıralama dizisi önbelleği geçersiz kılar');
  assert.equal(second.length, 2);
});

// Row biçimi: [crn, kod, ad, branş, hoca, zaman, kontenjan, yazılan]
const row = (crn, code, when) => [crn, code, code, 'BLG', 'Hoca', when, 10, 0];

test('buildTimetable çakışmayı işaretler', () => {
  const rows = [
    row('1', 'BLG 101', 'Pazartesi 08:30/10:29'),
    row('2', 'BLG 102', 'Pazartesi 09:30/11:29'), // 101 ile 09:30-10:29 arası çakışır
    row('3', 'MAT 101', 'Salı 08:30/10:29'),
  ];
  const t = buildTimetable(rows);
  assert.equal(t.all.length, 3);

  const pzt = 0, sli = 0; // 08:30-08:59 slotu (startSlot 08:30)
  assert.equal(t.grid[pzt][sli].length, 1); // yalnızca BLG 101
  const mid = 2; // 09:30-09:59 slotu: her iki ders de burada
  assert.equal(t.grid[pzt][mid].length, 2);
});

test('buildTimetable çakışmayan derslerde boş hücre bırakır', () => {
  const rows = [row('1', 'BLG 101', 'Pazartesi 08:30/10:29'), row('2', 'MAT 101', 'Salı 08:30/10:29')];
  const t = buildTimetable(rows);
  for (let d = 0; d < 7; d++) {
    for (let si = 0; si < t.nSlots; si++) {
      const codes = [...new Set(t.grid[d][si].map((c) => c.row[1]))];
      assert.ok(codes.length <= 1, `çakışma olmamalı: gün ${d} slot ${si}`);
    }
  }
});

test('buildTimetable "yer" alanını (r[11]) oturumlarla hizalı taşır', () => {
  const withLoc = (crn, code, when, where) => [crn, code, code, 'BLG', 'Hoca', when, 10, 0, '', '', [], where];
  const rows = [
    withLoc('1', 'BLG 101', 'Pazartesi 08:30/10:29 | Çarşamba 13:30/15:29', 'MED B36 | GDB'),
    withLoc('2', 'MAT 101', 'Salı 08:30/10:29', ''), // yer verisi yok — eski dönem
  ];
  const t = buildTimetable(rows);
  assert.equal(t.all.length, 3);
  assert.equal(t.all[0].where, 'MED B36');
  assert.equal(t.all[1].where, 'GDB');
  assert.equal(t.all[2].where, '');
});

test('buildingGapWarnings farklı binada kısa boşluğu yakalar, aynı binada ve yeterli boşlukta susar', () => {
  // İTÜ ders saatleri her zaman 30 dakikalık ızgaraya hizalıdır (…:00/:30
  // başlar, …:29/:59 biter); testler de bu gerçek biçimi kullanır.
  const withLoc = (crn, code, when, where) => [crn, code, code, 'BLG', 'Hoca', when, 10, 0, '', '', [], where];
  // MED 10:29'da biter, GDB 10:30'da başlar: art arda (1 dk), farklı bina — uyarı.
  const tight = buildTimetable([
    withLoc('1', 'BLG 101', 'Pazartesi 08:30/10:29', 'MED B36'),
    withLoc('2', 'BLG 102', 'Pazartesi 10:30/12:29', 'GDB'),
  ]);
  const warn = buildingGapWarnings(tight.all);
  assert.equal(warn.length, 1);
  assert.equal(warn[0].fromCode, 'BLG 101');
  assert.equal(warn[0].toCode, 'BLG 102');
  assert.equal(warn[0].gap, 1);
  assert.equal(warn[0].kind, 'building');
  assert.equal(warn[0].fromCampus, 'Ayazağa');
  assert.equal(warn[0].required, 10);

  // Aynı bina: uyarı yok.
  const sameBuilding = buildTimetable([
    withLoc('1', 'BLG 101', 'Pazartesi 08:30/10:29', 'MED B36'),
    withLoc('2', 'BLG 102', 'Pazartesi 10:30/12:29', 'MED B12'),
  ]);
  assert.equal(buildingGapWarnings(sameBuilding.all).length, 0);

  // Yeterli boşluk (31 dk, eşiğin üstünde): uyarı yok.
  const wideGap = buildTimetable([
    withLoc('1', 'BLG 101', 'Pazartesi 08:30/10:29', 'MED B36'),
    withLoc('2', 'BLG 102', 'Pazartesi 11:00/12:29', 'GDB'),
  ]);
  assert.equal(buildingGapWarnings(wideGap.all).length, 0);

  // Yer verisi olmayan (eski dönem) oturumlar karşılaştırmaya girmez.
  const noLoc = buildTimetable([
    withLoc('1', 'BLG 101', 'Pazartesi 08:30/10:29', ''),
    withLoc('2', 'BLG 102', 'Pazartesi 10:30/12:29', 'GDB'),
  ]);
  assert.equal(buildingGapWarnings(noLoc.all).length, 0);
});

test('kampüs eşlemesi çevrimiçi/açıklanmamış yeri yok sayar, güvenilir bina kodlarını çözer', () => {
  assert.equal(campusForLocation('MED B36'), 'Ayazağa');
  assert.equal(campusForLocation('MKB D318'), 'Gümüşsuyu');
  assert.equal(campusForLocation('DZB-AKD 101'), 'Tuzla');
  assert.equal(campusForLocation('Online/Çevrimiçi'), '');
  assert.equal(campusForLocation('undeclared'), '');
  assert.equal(isRemoteMethod('Sanal (Çevrimiçi/Online)'), true);
  assert.equal(isRemoteMethod('Yüz yüze'), false);
});

test('çevrimiçi dersin OBS tarafından verilen varsayılan binası geçiş uyarısı üretmez', () => {
  const rows = [
    ['1', 'TUR 101', 'Türk Dili', 'TUR', '-', 'Pazartesi 09:00/10:29', 40, 0, 'LS', 'Sanal (Çevrimiçi/Online)', [], 'MED --'],
    ['2', 'MAT 101', 'Matematik', 'MAT', '-', 'Pazartesi 10:30/12:29', 40, 0, 'LS', 'Yüz yüze', [], 'MKB D318'],
  ];
  const timetable = buildTimetable(rows);
  assert.equal(timetable.all[0].where, '');
  assert.equal(buildingGapWarnings(timetable.all).length, 0);
});

test('kampüs geçişi için bina geçişinden daha uzun, Tuzla için en uzun tampon gerekir', () => {
  assert.deepEqual(minimumTransitionMinutes('MED B36', 'GDB 101'), {
    kind: 'building', required: 10, fromBuilding: 'MED', toBuilding: 'GDB', fromCampus: 'Ayazağa', toCampus: 'Ayazağa',
  });
  assert.equal(minimumTransitionMinutes('MED B36', 'MKB D318').required, 60);
  assert.equal(minimumTransitionMinutes('MMB 106', 'MKB D318').required, 30);
  assert.equal(minimumTransitionMinutes('MED B36', 'DZB-AKD 101').required, 90);
  assert.equal(transitionIssue('MED B36', 'MKB D318', 31).kind, 'campus');
  assert.equal(transitionIssue('MED B36', 'MKB D318', 60), null);
});

test('buildingGapWarnings kampüsler arası yetersiz boşluğu 20 dakikayı aşsa da yakalar', () => {
  const withLoc = (crn, code, when, where) => [crn, code, code, 'BLG', 'Hoca', when, 10, 0, '', '', [], where];
  const crossCampus = buildTimetable([
    withLoc('1', 'BLG 101', 'Pazartesi 08:30/10:29', 'MED B36'),
    withLoc('2', 'MAT 101', 'Pazartesi 11:00/12:29', 'MKB D318'),
  ]);
  const warning = buildingGapWarnings(crossCampus.all)[0];
  assert.equal(warning.kind, 'campus');
  assert.equal(warning.gap, 31);
  assert.equal(warning.required, 60);
});

test('parseTimeRange "HH:MM-HH:MM"i dakikaya çevirir', () => {
  assert.deepEqual(parseTimeRange('09:00-11:00'), [540, 660]);
  assert.deepEqual(parseTimeRange('13:30-16:00'), [810, 960]);
  assert.equal(parseTimeRange('09:00'), null);
  assert.equal(parseTimeRange(''), null);
  assert.equal(parseTimeRange(null), null);
});

test('examOverlap aynı gün + örtüşen saatte true', () => {
  const a = { date: '13 Ağustos 2026', time: '09:00-11:00' };
  const b = { date: '13 Ağustos 2026', time: '10:00-12:00' };
  const c = { date: '13 Ağustos 2026', time: '11:00-13:00' }; // bitişik, örtüşme yok
  const d = { date: '14 Ağustos 2026', time: '09:00-11:00' }; // farklı gün
  assert.equal(examOverlap(a, b), true);
  assert.equal(examOverlap(a, c), false);
  assert.equal(examOverlap(a, d), false);
  assert.equal(examOverlap({ date: 'X', time: 'bozuk' }, { date: 'X', time: '09:00-11:00' }), false);
});

test('finalsConflict seçili şubelerde çakışan finalleri bulur', () => {
  const exams = [
    { crn: '10001', code: 'BLG 101', date: '13 Ağustos 2026', time: '09:00-11:00' },
    { crn: '10002', code: 'MAT 101', date: '13 Ağustos 2026', time: '10:00-12:00' },
    { crn: '10003', code: 'BLG 101', date: '13 Ağustos 2026', time: '13:00-15:00' }, // aynı ders — sayılmaz
    { crn: '10004', code: 'FIZ 101', date: '15 Ağustos 2026', time: '09:00-11:00' },
  ];
  const conf = finalsConflict(exams, ['10001', '10002', '10003', '10004']);
  assert.equal(conf.length, 1); // yalnızca BLG 101 × MAT 101
  assert.equal(conf[0][0].code + '×' + conf[0][1].code, 'BLG 101×MAT 101');
  assert.equal(finalsConflict(exams, ['10003', '10004']).length, 0);
  assert.equal(finalsConflict([], ['1']).length, 0);
});

test('icsText VEVENT satırları üretir', () => {
  const out = icsText([
    { uid: 'a', title: 'Ders Başı; Hazırlık', startISO: '2026-09-07', endISO: '2026-09-07' },
    { uid: 'b', title: 'Sınav', startISO: '2026-08-13T09:00:00', endISO: '2026-08-13T11:00:00', desc: 'Final' },
  ], '2026-08-13T00:00:00');
  assert.ok(out.startsWith('BEGIN:VCALENDAR'));
  assert.ok(out.includes('DTSTART:20260907'));
  assert.ok(out.includes('DTSTART:20260813T090000'));
  assert.ok(out.includes('SUMMARY:Ders Başı\\; Hazırlık'));
  assert.ok(out.includes('DESCRIPTION:Final'));
  assert.ok(out.endsWith('END:VCALENDAR'));
});

test('icsText LOCATION satırını yalnız verilmişse ekler', () => {
  const withLoc = icsText([
    { uid: 'a', title: 'Sınav', startISO: '2026-08-13T09:00:00', endISO: '2026-08-13T11:00:00', location: 'https://www.google.com/maps/search/?api=1&query=x' },
  ]);
  assert.ok(withLoc.includes('LOCATION:https://www.google.com/maps/search/?api=1&query=x'));
  const withoutLoc = icsText([{ uid: 'b', title: 'Ders', startISO: '2026-09-07T09:00:00', endISO: '2026-09-07T11:00:00' }]);
  assert.ok(!withoutLoc.includes('LOCATION'));
});

test('icsText RRULE satırını ekler (Faz 4.5 yinelenen oturum)', () => {
  const out = icsText([
    { uid: 'x', title: 'Ders', startISO: '2026-09-07T09:00:00', endISO: '2026-09-07T11:00:00', rrule: 'FREQ=WEEKLY;COUNT=14' },
  ], '2026-08-13T00:00:00');
  assert.ok(out.includes('RRULE:FREQ=WEEKLY;COUNT=14'));
});

test('midtermWeeks katalog haftalık konularından ara sınav haftalarını sayar', () => {
  const recs = [
    { weeklyTopics: ['Hafta 1 · Giriş', 'Hafta 7 · Konular + Ara Sınav I', 'Hafta 8 · Konu'] },
    { weeklyTopics: ['Hafta 7 · Ara Sınav II', 'Hafta 12 · Final öncesi'] },
  ];
  const mw = midtermWeeks(recs);
  assert.equal(mw.get('Hafta 7'), 2);
  assert.equal(mw.get('Hafta 12'), undefined); // "final öncesi" ara sınav değil
  assert.equal(mw.size, 1);
  assert.equal(midtermWeeks([]).size, 0);
  assert.equal(midtermWeeks([{ weeklyTopics: [] }]).size, 0);
  assert.equal(midtermWeeks(null).size, 0);
});

test('hashShort deterministik ve kısa (ics uid)', () => {
  const a = hashShort('854|Ders Başı'), b = hashShort('854|Ders Başı');
  assert.equal(a, b);
  assert.equal(a.length, 8);
  assert.notEqual(a, hashShort('854|Ders Bitiş'));
});

test('foldLine uzun satırı 75 oktette devam satırlarına böler', () => {
  const long = 'x'.repeat(160);
  const folded = foldLine(long);
  const segs = folded.split('\r\n');
  assert.ok(segs.length > 1, 'katlanmalı');
  assert.ok(segs[0].length <= 75, 'ilk satır ≤75');
  for (const s of segs.slice(1)) {
    assert.ok(s.startsWith(' '), 'devam satırı boşlukla başlar');
  }
  assert.equal(foldLine('kısa'), 'kısa');
});

test('topByCount sayısal alana göre azalan sıralar; eşitlikte ad alfabetik', () => {
  const rows = [['A', 'x', 3], ['B', 'y', 9], ['C', 'z', 1]];
  const top = topByCount(rows, 2, 2);
  assert.deepEqual(top.map((r) => r[0]), ['B', 'A']);
  assert.equal(topByCount(rows, 2, 0).length, 0);
  // Eşit sayıda → ad alfabetik (deterministik, diff gürültüsü olmasın).
  const ties = [['Zeynep', 'z', 5], ['Ali', 'a', 5], ['Mehmet', 'm', 5]];
  assert.deepEqual(topByCount(ties, 2, 3).map((r) => r[0]), ['Ali', 'Mehmet', 'Zeynep']);
  // Kart alt satırı için dönem/şube alanları dolu gelmeli (shard harfi değil).
  const people = [['Gülşah Sönmez', 'g', 18, 24]];
  const p = topByCount(people, 3, 1)[0];
  assert.equal(p[2], 18); // dönem
  assert.equal(p[3], 24); // şube
});

test('codeKey kodu büyük/küçük + boşluktan bağımsız tek anahtara indirger', () => {
  assert.equal(codeKey('BLG 102E'), 'BLG102E');
  assert.equal(codeKey('blg 102e'), 'BLG102E');
  assert.equal(codeKey(''), '');
});

// Madde 1-2: OBS çift kod basabilir ("SAO 101E SAO 101"); kanonik kod tek kaynaktır,
// eşleştirme E sonekini iki yönlü esnetir.
test('canonicalCode çift koddan E sonekli tek kanonik kodu üretir', () => {
  assert.equal(canonicalCode('SAO 101E SAO 101'), 'SAO 101E');
  assert.equal(canonicalCode('SAO 103 SAO 103E'), 'SAO 103E'); // sıralama ters
  assert.equal(canonicalCode('SAO 107E SAO 107'), 'SAO 107E');
  assert.equal(canonicalCode('TUR 121'), 'TUR 121');           // tek kod
  assert.equal(canonicalCode('BLG 102E'), 'BLG 102E');
  assert.equal(canonicalCode(''), '');
  assert.equal(canonicalCode('   '), '');
});

test('codesMatch "SAO 101E" ↔ "SAO 101" her iki yönde eşleşir', () => {
  assert.equal(codesMatch('SAO 101E', 'SAO 101'), true);
  assert.equal(codesMatch('SAO 101', 'SAO 101E'), true);
  assert.equal(codesMatch('BLG 411E', 'BLG 411'), true);
  assert.equal(codesMatch('BLG 411', 'BLG 411E'), true);
  assert.equal(codesMatch('BLG 411E', 'BLG 411E'), true);
  assert.equal(codesMatch('BLG 411', 'BLG 411'), true);
  assert.equal(codesMatch('BLG 411E', 'TUR 101'), false);
  assert.equal(codesMatch('BLG 411', 'BLG 411E1'), false);
  assert.equal(codesMatch('', 'BLG 411'), false);
});

// Kök hata regresyonu: çift kodlu plan satırı ("SAO 101E SAO 101") dönem şubesi
// "SAO 101E" ile eşleşmeli — join "eşleşme bulunamadı" dönmemeli.
test('joinCourse çift kodlu plan kalemini dönem şubesiyle eşleştirir', () => {
  const rows = [['10001', 'SAO 101E', 'Fund. Prog I', 'SAO', 'Hoca', 'Pazartesi', 60, 30, 'OL', 'Fiziksel', 'SAO_OL']];
  const st = joinCourse('SAO 101E SAO 101', rows, {});
  assert.equal(st.state, 'open');
  assert.equal(st.sections.length, 1);
  assert.equal(sectionsForCode(rows, 'SAO 101E SAO 101').length, 1);
});

// Madde 7: aynı zaman/kontenjanlı şubeler tek satıra iner.
test('groupSections kopya şubeleri CRN aralığı + sayıyla gruplar', () => {
  const sections = [
    { crn: '10008', when: 'Cuma 08:30/10:29', cap: 60, enr: 10, instructor: '', branch: 'TUR' },
    { crn: '10009', when: 'Cuma 08:30/10:29', cap: 60, enr: 10, instructor: '', branch: 'TUR' },
    { crn: '10010', when: 'Cuma 08:30/10:29', cap: 60, enr: 10, instructor: '', branch: 'TUR' },
    { crn: '20001', when: 'Salı 13:00/15:59', cap: 60, enr: 10, instructor: '', branch: 'TUR' },
  ];
  const groups = groupSections(sections);
  assert.equal(groups.length, 2);
  const g = groups[0];
  assert.equal(g.count, 3);
  assert.deepEqual(g.crns, ['10008', '10009', '10010']);
  assert.equal(g.label, '10008–10010');
  assert.equal(groups[1].count, 1);
  // Farklı kontenjan/saat gruplanmaz.
  assert.equal(groupSections([
    { crn: '1', when: 'Cuma 08:30/10:29', cap: 60, enr: 10 },
    { crn: '2', when: 'Cuma 08:30/10:29', cap: 45, enr: 10 },
  ]).length, 2);
  assert.equal(groupSections([]).length, 0);
});

// Kritik: gruplama YALNIZCA veri döndürür — hiçbir alan HTML ("<") içermez.
// Render tarafı textContent kullanır; HTML string üretimi tamamen bırakıldı.
test('groupSections çıktısında hiçbir alan "<" içermez', () => {
  const groups = groupSections([
    { crn: '10008', when: 'Cuma 08:30/10:29', cap: 60, enr: 10, instructor: 'Hoca A', branch: 'TUR', code: 'TUR 101' },
    { crn: '10009', when: 'Cuma 08:30/10:29', cap: 60, enr: 10, instructor: 'Hoca A', branch: 'TUR', code: 'TUR 101' },
  ]);
  for (const g of groups) {
    for (const [k, v] of Object.entries(g)) {
      assert.ok(!String(v).includes('<'), `${k} alanı "<" içeriyor: ${JSON.stringify(v)}`);
    }
    assert.ok(!g.label.includes('<'), g.label);
    assert.deepEqual(g.crns, ['10008', '10009']);
    assert.equal(g.count, 2);
  }
});

// Hoca bilgisi "-" yedek işaretiyse kolon gizlenmeli (boş sayılır).
test('groupSections "-" hoca işaretini boş sayar', () => {
  const g = groupSections([{ crn: '1', when: 'Cuma', cap: 60, enr: 10, instructor: '-' }]);
  assert.equal(g[0].instructor, '');
  const g2 = groupSections([{ crn: '1', when: 'Cuma', cap: 60, enr: 10, instructor: 'Hoca A' }]);
  assert.equal(g2[0].instructor, 'Hoca A');
});

test('crnRangeText bitişik aralığı tireyle, kopukları virgülle yazar', () => {
  assert.equal(crnRangeText(['10008', '10009', '10010']), '10008–10010');
  assert.equal(crnRangeText(['10008', '10011']), '10008, 10011');
  assert.equal(crnRangeText(['10008']), '10008');
  assert.equal(crnRangeText([]), '');
  assert.equal(crnRangeText(['ABC-1', 'ABC-2']), 'ABC-1, ABC-2'); // sayısal değil
});

// Madde 8: kredisiz derste "0 kr" basılır, birim tek başına kalmaz.
test('courseMetaLabel kredisiz derste "0 kr" yazar', () => {
  assert.equal(courseMetaLabel({ credits: 0, ects: 2, theory: 2, tutorial: 0, lab: 0 }), '2+0+0 · 0 kr · 2 AKTS');
  assert.equal(courseMetaLabel({ credits: 4, ects: 5, theory: 3, tutorial: 2, lab: 0 }), '3+2+0 · 4 kr · 5 AKTS');
  assert.equal(courseMetaLabel({ ects: 2, theory: 2 }), '2+0+0 · 0 kr · 2 AKTS'); // credits eksik
});

test('joinCourse açık/kapalı/eşleşmeyen üç durumu ayırır', () => {
  // search.json satırı: [crn, kod, ad, branş, hoca, zaman, kont, yazılan, seviye, yöntem, programlar]
  const rows = [
    ['10001', 'BLG 101E', 'Intr.', 'BLG', 'Hoca A', 'Pazartesi', 100, 60, 'LS', 'Fiziksel', 'BLG_LS'],
    ['10002', 'BLG 101E', 'Intr.', 'BLG', 'Hoca B', 'Salı', 100, 100, 'LS', 'Fiziksel', 'BLG_LS'],
    ['10003', 'MAT 103E', 'Math I', 'MAT', 'Hoca C', 'Çarşamba', 50, 10, 'LS', 'Fiziksel', 'BLG_LS'],
  ];
  const hist = {
    'BLG 101E': { code: 'BLG 101E', terms: ['2023-2024-guz', '2024-2025-bahar'] },
    'CEN 102': { code: 'CEN 102', terms: ['2022-2023-guz'] },
  };
  // açık: bu dönem iki şubesi var
  const open = joinCourse('BLG 101E', rows, hist);
  assert.equal(open.state, 'open');
  assert.equal(open.sections.length, 2);
  assert.equal(open.sections[0].crn, '10001');
  // kapalı: bu dönem yok ama geçmişte açıldı — son açılış tarihi döner
  const closed = joinCourse('CEN 102', rows, hist);
  assert.equal(closed.state, 'closed');
  assert.equal(closed.lastTerm, '2022-2023-guz');
  // eşleşme yok: ne bu dönem ne geçmişte
  assert.equal(joinCourse('XYZ 999', rows, hist).state, 'missing');
  // E-soneksiz sorgu da açık dersi bulur
  assert.equal(joinCourse('BLG 101', rows, hist).state, 'open');
});

test('sectionsForCode İngilizce-E sonekini esnetir', () => {
  const rows = [['1', 'BLG 102E', 'CS', 'BLG', '', '', 0, 0]];
  assert.equal(sectionsForCode(rows, 'BLG 102').length, 1);
  assert.equal(sectionsForCode(rows, 'BLG 102E').length, 1);
  assert.equal(sectionsForCode(rows, 'BLG 112').length, 0);
});

test('parseRange kredi/AKTS aralığını sayı dizisine çevirir', () => {
  assert.deepEqual(parseRange('4 / 5', [0]), [4, 5]);
  assert.deepEqual(parseRange('3', [0]), [3]);
  assert.deepEqual(parseRange('4,5', [0]), [4.5]); // Türkçe virgül
  assert.deepEqual(parseRange('', [0]), [0]);
  assert.deepEqual(parseRange('', [2]), [2]);
});

test('semesterLoad aralıklı seçmeli slotta toplamı aralık döndürür', () => {
  const sem = {
    title: '1. Yarıyıl',
    items: [
      { course: { code: 'A', credits: 3, ects: 6 } },
      { course: { code: 'B', credits: 2, ects: 4 } },
      // seçmeli slot: kredi aralıklı, AKTS [4,5,6] — tek ders seçilmediği için
      // toplam aralık olarak kalmalı.
      { elective: { title: 'Seçmeli', credits: '4 / 5', ects: [4, 5, 6], options: [] } },
    ],
  };
  const load = semesterLoad(sem);
  assert.deepEqual(load.credits, { min: 9, max: 10 });
  assert.deepEqual(load.ects, { min: 14, max: 16 });
  assert.equal(load.credits.min + load.ects.max, 25);
});

test('semesterLoad tek değerli kalemlerde tek sayı döner', () => {
  const sem = {
    title: '1. Yarıyıl',
    items: [{ course: { code: 'A', credits: 3, ects: 6 } }],
  };
  assert.equal(semesterLoad(sem).credits, 3);
  assert.equal(semesterLoad(sem).ects, 6);
});

test('planSummary açık/kapalı/seçmeli slot özetini hesaplar', () => {
  const plan = {
    programCode: 'BLG_LS', totalCredits: '134', totalEcts: '245',
    semesters: [{
      title: '1. Yarıyıl',
      items: [
        { course: { code: 'BLG 101E', credits: 3 } },
        { course: { code: 'CEN 102', credits: 3 } },
        { course: { code: 'XYZ 999', credits: 3 } },
        { elective: { title: 'ITB', credits: '3 / 4', ects: [5, 6], options: [
          { code: 'BLG 101E' }, { code: 'XYZ 999' },
        ] } },
      ],
    }],
  };
  const rows = [['1', 'BLG 101E', '', 'BLG', '', '', 10, 0]];
  const hist = { 'CEN 102': { code: 'CEN 102', terms: ['2022-2023-guz'] } };
  const s = planSummary(plan, rows, hist);
  assert.equal(s.courses, 3);
  assert.equal(s.open, 1);
  assert.equal(s.closed, 1);
  assert.equal(s.missing, 1);
  assert.equal(s.slots, 1);
  assert.equal(s.slotOpen, 1); // BLG 101E alternatifi açık
  assert.equal(s.totalCredits, '134');
});

test('GRADE_POINTS eksiksiz ölçeği içerir (AA..VF, muaf ayrı)', () => {
  assert.equal(GRADE_POINTS.AA, 4.0);
  assert.equal(GRADE_POINTS.FF, 0.0);
  assert.equal(GRADE_POINTS['BA+'], 3.75);
  assert.equal(GRADE_POINTS.DD, 1.0);
  assert.ok(EXEMPT.has('M') && EXEMPT.has('G') && EXEMPT.has('BL') && EXEMPT.has('E'));
  assert.equal(GRADE_POINTS.M, undefined);
});

test('calcGPA: AA 3 kredi + FF 3 kredi → 2,00 (FF paydada sayılır)', () => {
  const gpa = calcGPA([{ credits: 3, grade: 'AA' }, { credits: 3, grade: 'FF' }]);
  assert.ok(gpa !== null);
  assert.ok(Math.abs(gpa - 2.0) < 1e-9);
  // VF de aynı: katsayı 0, kredi paydada.
  const vf = calcGPA([{ credits: 3, grade: 'AA' }, { credits: 3, grade: 'VF' }]);
  assert.ok(Math.abs(vf - 2.0) < 1e-9);
});

test('calcGPA: 0 kredilik AA ortalamayı değiştirmez', () => {
  const gpa = calcGPA([{ credits: 0, grade: 'AA' }, { credits: 3, grade: 'BB' }]);
  assert.ok(Math.abs(gpa - 3.0) < 1e-9);
});

test('calcGPA: muaf/geçti/kredisiz hem paydan hem payadan çıkar', () => {
  const gpa = calcGPA([
    { credits: 3, grade: 'M' },
    { credits: 3, grade: 'G' },
    { credits: 3, grade: 'BL' },
    { credits: 3, grade: 'E' },
    { credits: 3, grade: 'AA' },
  ]);
  assert.ok(Math.abs(gpa - 4.0) < 1e-9); // yalnızca AA sayılır
});

test('calcGPA: hiç hesaba giren yoksa null', () => {
  assert.equal(calcGPA([]), null);
  assert.equal(calcGPA([{ credits: 3, grade: '' }]), null);
  assert.equal(calcGPA([{ credits: 3, grade: 'M' }]), null);
});

test('latestOnly: tekrarda yalnızca son not sayılır (FF sonra BB)', () => {
  const recs = [
    { code: 'BLG 102E', credits: 3, grade: 'FF', seq: 1 },
    { code: 'MAT 103E', credits: 5, grade: 'AA', seq: 1 },
    { code: 'BLG 102E', credits: 3, grade: 'BB', seq: 2 }, // tekrar — sonraki
  ];
  const entries = latestOnly(recs);
  const blg = entries.find((e) => e.code === 'BLG 102E');
  assert.equal(blg.grade, 'BB');
  const gpa = calcGPA(entries);
  // (BB 3.0×3 + AA 4.0×5) / 8 = 29/8 = 3,625
  assert.ok(Math.abs(gpa - 3.625) < 1e-9);
});

test('targetNeeded: erişilemez hedefte reachable:false ve uygun mesaj verir', () => {
  const r = targetNeeded({ gpa: 1.5, credits: 100 }, 3.0, 10);
  assert.ok(r && r.reachable === false); // 10 kredide 1.5→3.0 imkânsız
  assert.ok(r.needed > 4.0);
  // Ulaşılabilir örnek: 2.0 × 30 + kalan 72'de hedef 3.0 → gerekli ortalama
  const ok = targetNeeded({ gpa: 2.0, credits: 30 }, 3.0, 72);
  assert.ok(ok && ok.reachable === true);
  const need = ((3.0 * (30 + 72)) - (2.0 * 30)) / 72; // = 3,25
  assert.ok(Math.abs(ok.needed - need) < 1e-9);
  assert.equal(targetNeeded({ gpa: 3.0, credits: 30 }, 3.0, 0), null);
});

test('progress: plan toplamına göre tamamlanan kredi/AKTS', () => {
  const p = progress(
    [{ credits: 3, ects: 6, grade: 'AA' }, { credits: 2, ects: 4, grade: '' }, { credits: 4, ects: 7, grade: 'BB' }],
    { credits: '134', ects: '241' },
    { credits: 10, ects: 15 }, // transfer
  );
  assert.deepEqual(p.credits, { done: 17, total: 134 });
  assert.deepEqual(p.ects, { done: 28, total: 241 });
});

test('fmtTr2 Türkçe iki ondalıklı biçim: 2.1 → "2,10"', () => {
  assert.equal(fmtTr2(2.1), '2,10');
  assert.equal(fmtTr2(2.0), '2,00');
  assert.equal(fmtTr2(3.625), '3,63');
  assert.equal(fmtTr2(null), '');
});

const planFixture = () => ({
  programCode: 'BLG_LS',
  semesters: [{
    title: '1. Yarıyıl',
    items: [
      { course: { code: 'BLG 101E', credits: 3, ects: 6 } },
      { elective: { title: '4.yy Seçime Bağlı Ders (ITB)', credits: '3', ects: [4, 5], options: [
        { code: 'SNT 102', name: 'Fotoğraf' }, { code: 'SNT 101', name: 'Heykel' },
      ] } },
    ],
  }],
});

test('setGrade: not yazılır, ikinci not eskiye taşınır (tekrar işareti)', () => {
  let data = {};
  data = setGrade(data, 'BLG 101E', 'FF');
  assert.equal(data.grades['BLG 101E'].grade, 'FF');
  assert.equal(data.grades['BLG 101E'].prev, '');
  data = setGrade(data, 'BLG 101E', 'BB');
  assert.equal(data.grades['BLG 101E'].grade, 'BB');
  assert.equal(data.grades['BLG 101E'].prev, 'FF'); // önceki saklanır
});

test('setElective: ders seçilir, not ayrı yazılır, önceki korunur', () => {
  let data = {};
  data = setElective(data, 's0i1', 'SNT 102', 'CC');
  assert.equal(data.elective['s0i1'].code, 'SNT 102');
  assert.equal(data.elective['s0i1'].grade, 'CC');
  data = setElective(data, 's0i1', 'SNT 102', 'BB');
  assert.equal(data.elective['s0i1'].grade, 'BB');
  assert.equal(data.elective['s0i1'].prev, 'CC');
});

test('buildEntries: seçmeli slotta ders seçilmeden plan kredisi kullanılır, varsayılan işaretli', () => {
  const entries = buildEntries(planFixture(), {});
  assert.equal(entries.length, 2);
  const e = entries[1];
  assert.equal(e.required, false);
  assert.equal(e.credits, 3);         // slot kredisi "3"
  assert.equal(e.ects, 4);            // AKTS aralığından ilk değer
  assert.equal(e.defaultCredit, true);
  assert.equal(e.slot, 's0i1');
  assert.equal(e.grade, '');
});

test('buildEntries: seçilen dersin kredisi katalogdan gelir (yoksa varsayılan)', () => {
  const stored = { elective: { s0i1: { code: 'SNT 102', grade: 'AA' } } };
  const catalog = new Map([['SNT 102', { local: 3, ects: 4.5 }]]);
  const entries = buildEntries(planFixture(), stored, catalog);
  const e = entries[1];
  assert.equal(e.code, 'SNT 102');
  assert.equal(e.credits, 3);
  assert.equal(e.ects, 4.5);
  assert.equal(e.defaultCredit, false);
  // Katalogda yoksa slot varsayılanına düşer + işaretlenir
  const noCat = buildEntries(planFixture(), stored);
  assert.equal(noCat[1].defaultCredit, true);
  assert.equal(noCat[1].credits, 3);
});

test('buildEntries + calcGPA: zorunlu + seçmeli notları GANO\'ya girer', () => {
  const stored = {
    grades: { 'BLG 101E': { grade: 'AA' } },
    elective: { s0i1: { code: 'SNT 102', grade: 'BB' } },
  };
  const catalog = new Map([['SNT 102', { local: 3, ects: 4.5 }]]);
  const entries = buildEntries(planFixture(), stored, catalog);
  const gpa = calcGPA(entries);
  assert.ok(Math.abs(gpa - ((4 * 3 + 3 * 3) / 6)) < 1e-9); // = 3,5
});

// Madde 6: tür kovaları yalnızca gerçek türleri sayar; Z/S (zorunlu/seçmeli
// işareti) kovalara sızmaz.
test('typeBuckets Z/S tür kovalarına sızmaz, yalnızca gerçek türleri sayar', () => {
  const plan = {
    semesters: [{
      items: [
        { course: { code: 'SAO 101E', type: 'Z', credits: 4 } },      // tür değil
        { course: { code: 'SAO 109E', type: 'TM', credits: 2 } },
        { course: { code: 'TUR 121', type: 'ITB', credits: 0 } },
        { course: { code: 'BLG 411E', type: '', credits: 3 } },        // türsüz
      ],
    }],
  };
  const entries = [
    { code: 'SAO 109E', credits: 2, grade: 'BB' },
    { code: 'TUR 121', credits: 0, grade: 'CC' },
  ];
  const buckets = typeBuckets(plan, entries);
  assert.equal(buckets.has('Z'), false);
  assert.deepEqual(buckets.get('TM'), { done: 2, total: 2 });
  assert.deepEqual(buckets.get('ITB'), { done: 0, total: 0 });
  assert.equal(buckets.has('TB'), false);
  // Çift kodlu plan satırı da kanonik kodla eşleşir.
  const plan2 = {
    semesters: [{ items: [{ course: { code: 'SAO 109 SAO 109E', type: 'TM', credits: 2 } }] }],
  };
  assert.deepEqual(typeBuckets(plan2, entries).get('TM'), { done: 2, total: 2 });
});

test('exportJSON/importJSON yuvarlak döner', () => {
  const data = { grades: { 'BLG 101E': { grade: 'AA' } }, elective: {}, requiredSlots: { s0i1: 'FIZ 101EL' }, transfer: { credits: 20, gpa: 2.8 }, targetGpa: 3.25 };
  const json = exportJSON('BLG_LS', data);
  const back = importJSON(json);
  assert.equal(back.program, 'BLG_LS');
  assert.deepEqual(back.data.grades['BLG 101E'], { grade: 'AA' });
  assert.deepEqual(back.data.requiredSlots, { s0i1: 'FIZ 101EL' });
  assert.equal(back.data.transfer.credits, 20);
  assert.equal(back.data.targetGpa, 3.25);
  assert.equal(importJSON('bozuk'), null);
});

test('setRepeat işareti açar/kapatır, grade/prev korunur', () => {
  let data = setGrade({}, 'BLG 101E', 'FF');
  data = setGrade(data, 'BLG 101E', 'BB'); // prev: FF
  data = setRepeat(data, 'BLG 101E', true);
  assert.equal(data.grades['BLG 101E'].repeat, true);
  assert.equal(data.grades['BLG 101E'].grade, 'BB');
  assert.equal(data.grades['BLG 101E'].prev, 'FF');
  data = setRepeat(data, 'BLG 101E', false);
  assert.equal(data.grades['BLG 101E'].repeat, false);
});

test('setGrade mevcut repeat işaretini korur', () => {
  let data = setRepeat({}, 'MAT 101', true);
  data = setGrade(data, 'MAT 101', 'CB');
  assert.equal(data.grades['MAT 101'].repeat, true);
});

test('repeat işareti GANO hesabına girmez (buildEntries+calcGPA)', () => {
  const plan = { semesters: [{ items: [{ course: { code: 'BLG 101E', credits: 3, ects: 6 } }] }] };
  const withRep = buildEntries(plan, { grades: { 'BLG 101E': { grade: 'AA', repeat: true } } });
  const without = buildEntries(plan, { grades: { 'BLG 101E': { grade: 'AA' } } });
  assert.deepEqual(withRep, without);
  assert.ok(Math.abs(calcGPA(withRep) - 4.0) < 1e-9);
});

test('creditBadge kredi değerini Türkçe yazar, sıfır/eksikte "0"', () => {
  assert.equal(creditBadge({ credits: 3 }), '3');
  assert.equal(creditBadge({ credits: 1.5 }), '1,5');
  assert.equal(creditBadge({ credits: 0 }), '0');
  assert.equal(creditBadge({}), '0');
});

test('examToIcs Türkçe tarih + saat aralığını ISO zamanlı etkinliğe çevirir', () => {
  const ev = examToIcs({
    crn: '30054', code: 'SSI 518', name: 'Pazarlama Yönetimi', type: 'Final Sınavı',
    instructor: 'Elif Karaosmanoğlu', place: 'A101', date: '13 Ağustos 2026', time: '09:00-11:00',
  });
  assert.ok(ev);
  assert.equal(ev.startISO, '2026-08-13T09:00:00');
  assert.equal(ev.endISO, '2026-08-13T11:00:00');
  assert.ok(ev.title.includes('SSI 518'));
  assert.equal(examToIcs({ date: 'çözülemez', time: '09:00-11:00' }), null);
  assert.equal(examToIcs({ date: '13 Ağustos 2026', time: 'bozuk' }), null);
});

test('examToIcs konumu düz metin yerine Google Maps arama linki olarak yazar', () => {
  const ev = examToIcs({
    crn: '30054', code: 'SSI 518', name: 'Pazarlama Yönetimi', type: 'Final Sınavı',
    place: 'Ayazağa/İnşaat Binası-B101 Ayazağa/İnşaat Binası-B103',
    date: '13 Ağustos 2026', time: '09:00-11:00',
  });
  assert.ok(ev.location.startsWith('https://www.google.com/maps/search/?api=1&query='));
  assert.ok(decodeURIComponent(ev.location).includes('İTÜ Ayazağa İnşaat Binası'));
  assert.ok(ev.desc.includes('Ayazağa/İnşaat Binası-B101'), 'ham yer metni açıklamada da kalmalı');
});

test('examToIcs yer bilgisi yoksa/açıklanacaksa konum linki üretmez', () => {
  assert.equal(examToIcs({ date: '13 Ağustos 2026', time: '09:00-11:00', place: 'İlgili Bölümce Açıklanacak' }).location, '');
  assert.equal(examToIcs({ date: '13 Ağustos 2026', time: '09:00-11:00', place: '-' }).location, '');
  assert.equal(examToIcs({ date: '13 Ağustos 2026', time: '09:00-11:00' }).location, '');
});

test('examMapsQuery oda numarasını atar, yalnız kampüs/bina kalır', () => {
  assert.equal(examMapsQuery('Taşkışla/Mimarlık Binası-303'), 'İTÜ Taşkışla Mimarlık Binası');
  assert.equal(examMapsQuery(''), '');
  assert.equal(examMapsQuery(null), '');
});

test('examScheduleMatchesTerm geçen dönemin cachelenmiş sınavlarını reddeder', () => {
  const currentRows = [
    ['10001', 'TUR 101'],
    ['10002', 'TUR 101'],
    ['10003', 'TUR 101'],
    ['10004', 'TUR 101'],
  ];
  const current = { exams: [
    { crn: '10001', code: 'TUR 101', date: '10 Ocak 2027' },
    { crn: '10002', code: 'TUR 101', date: '11 Ocak 2027' },
    { crn: '10003', code: 'TUR 101', date: '12 Ocak 2027' },
    { crn: '99999', code: 'TUR 101', date: '13 Ocak 2027' },
  ] };
  const staleSummer = { exams: [
    { crn: '10001', code: 'TUR 101', date: '13 Ağustos 2026' },
    { crn: '10002', code: 'TUR 101', date: '11 Ağustos 2026' },
    { crn: '10003', code: 'TUR 101', date: '12 Ağustos 2026' },
    { crn: '10004', code: 'TUR 101', date: '10 Ağustos 2026' },
  ] };

  assert.equal(examScheduleMatchesTerm(current, currentRows, '2026-2027-guz'), true);
  assert.equal(examScheduleMatchesTerm(staleSummer, currentRows, '2026-2027-guz'), false);
  assert.equal(examScheduleMatchesTerm({ exams: [] }, currentRows, '2026-2027-guz'), false);
});

test('examDateMatchesTerm Güz, Bahar ve Yaz tarih sınırlarını ayırır', () => {
  assert.equal(examDateMatchesTerm('13 Ağustos 2026', '2026-2027-guz'), false);
  assert.equal(examDateMatchesTerm('15 Ocak 2027', '2026-2027-guz'), true);
  assert.equal(examDateMatchesTerm('20 Haziran 2027', '2026-2027-bahar'), true);
  assert.equal(examDateMatchesTerm('13 Ağustos 2027', '2026-2027-yaz'), true);
});

test('buildBalancedPlan önşart zincirini bozmaz: B, A tamamlanmadan bir dönem önce gelmez', () => {
  const remaining = [
    { code: 'MAT 101', name: 'Matematik I', credits: 4 },
    { code: 'MAT 102', name: 'Matematik II', credits: 4 },
    { code: 'FIZ 101', name: 'Fizik I', credits: 3 },
  ];
  const edges = [{ from: 'MAT 101', to: 'MAT 102' }];
  const result = buildBalancedPlan({ remaining, edges });
  const termOf = (code) => result.terms.find((t) => t.courses.some((c) => c.code === code)).index;
  assert.ok(termOf('MAT 102') > termOf('MAT 101'), 'MAT 102, MAT 101 dönemi geçmeden yerleşemez');
  assert.equal(result.cyclic.length, 0);
});

test('buildBalancedPlan tasarım dersleri gibi ardışık çiftleri (önşart üzerinden) ayrı dönemlere koyar', () => {
  const remaining = [
    { code: 'MMD 301', name: 'Tasarım I', credits: 4 },
    { code: 'MMD 302', name: 'Tasarım II', credits: 4 },
  ];
  const edges = [{ from: 'MMD 301', to: 'MMD 302' }];
  const result = buildBalancedPlan({ remaining, edges });
  const termOf = (code) => result.terms.find((t) => t.courses.some((c) => c.code === code)).index;
  assert.notEqual(termOf('MMD 301'), termOf('MMD 302'));
});

test('buildBalancedPlan tekrar dersini olabildiğince erken ve hafif bir döneme koyar', () => {
  const remaining = [
    { code: 'BLG 101', name: 'Ders 1', credits: 4 },
    { code: 'BLG 102', name: 'Ders 2', credits: 4 },
    { code: 'BLG 103', name: 'Ders 3 (tekrar)', credits: 3 },
    { code: 'BLG 104', name: 'Ders 4', credits: 4 },
    { code: 'BLG 105', name: 'Ders 5', credits: 3 },
  ];
  const result = buildBalancedPlan({
    remaining, failedCodes: new Set(['BLG 103']), minCredits: 10, maxCredits: 14,
  });
  const term0 = result.terms[0];
  assert.ok(term0.courses.some((c) => c.code === 'BLG 103'), 'tekrar dersi ilk dönemde olmalı');
  assert.ok(term0.totalCredits <= 10, `ilk dönem hafif olmalı, ${term0.totalCredits} kredi çıktı`);
  const repeatCourse = term0.courses.find((c) => c.code === 'BLG 103');
  assert.match(repeatCourse.reason, /tekrar dersi/);
});

test('buildBalancedPlan aynı dönemde iki zor dersi yan yana koymaz', () => {
  const remaining = [
    { code: 'BLG 201', name: 'Zor A', credits: 3 },
    { code: 'BLG 202', name: 'Zor B', credits: 3 },
    { code: 'BLG 203', name: 'Kolay C', credits: 3 },
    { code: 'BLG 204', name: 'Kolay D', credits: 3 },
  ];
  const difficulty = new Map([
    ['BLG 201', { failRate: 0.35 }],
    ['BLG 202', { failRate: 0.30 }],
  ]);
  const result = buildBalancedPlan({ remaining, difficulty, minCredits: 10, maxCredits: 14 });
  for (const term of result.terms) {
    const hardCount = term.courses.filter((c) => difficulty.get(c.code)?.failRate >= 0.15).length;
    assert.ok(hardCount <= 1, `${term.index}. dönemde ${hardCount} zor ders var`);
  }
  assert.ok(result.terms.some((t) => t.courses.some((c) => c.code === 'BLG 201')));
  assert.ok(result.terms.some((t) => t.courses.some((c) => c.code === 'BLG 202')));
});

test('buildBalancedPlan dönem kredisini hedef aralığa (varsayılan 10-14) yaklaştırır', () => {
  const remaining = Array.from({ length: 8 }, (_, i) => ({
    code: `BLG ${100 + i}`, name: `Ders ${i}`, credits: 3,
  }));
  const result = buildBalancedPlan({ remaining, minCredits: 10, maxCredits: 14 });
  for (const term of result.terms) {
    assert.ok(term.totalCredits <= 14, `${term.index}. dönem ${term.totalCredits} kredi — tavanı aşıyor`);
  }
  // 8 ders × 3 kredi = 24 kredi; 10-14 hedefiyle 2 döneme sığmalı (12+12).
  assert.equal(result.terms.length, 2);
});

test('buildBalancedPlan devirli önşart verisinde sonsuz döngüye girmez, cyclic işaretler', () => {
  const remaining = [
    { code: 'X 101', name: 'X', credits: 3 },
    { code: 'X 102', name: 'Y', credits: 3 },
  ];
  const edges = [{ from: 'X 101', to: 'X 102' }, { from: 'X 102', to: 'X 101' }];
  const result = buildBalancedPlan({ remaining, edges });
  assert.ok(result.cyclic.length > 0);
  assert.equal(result.terms.reduce((n, t) => n + t.courses.length, 0), 2);
});

test('buildBalancedPlan boş girdide boş sonuç döner', () => {
  assert.deepEqual(buildBalancedPlan({ remaining: [] }), { terms: [], cyclic: [] });
  assert.deepEqual(buildBalancedPlan({}), { terms: [], cyclic: [] });
});

test('buildBalancedPlan 0 kredili dersi (ör. ATA) yüksek VF oranına rağmen zor saymaz', () => {
  // Yaşanmış hata: ATA/TUR gibi idari zorunlu derslerde VF oranı yüksek
  // olabiliyor (ders çakışması vb. idari sebepler) ama 0 kredi olduğundan
  // GANO/iş yükü riski yok — "tek zor ders" kısıtı yüzünden kendine özel
  // dönem harcamamalı.
  const remaining = [
    { code: 'ATA 121', name: 'Atatürk İlkeleri I', credits: 0 },
    { code: 'CEN 112E', name: 'Ayrık Matematik', credits: 3 },
    { code: 'FIZ 101E', name: 'Fizik I', credits: 3 },
  ];
  const difficulty = new Map([
    ['ATA 121', { failRate: 0.35 }], // yüksek VF ama 0 kredi
    ['FIZ 101E', { failRate: 0.28 }],
  ]);
  const result = buildBalancedPlan({ remaining, difficulty });
  assert.equal(result.terms.length, 1, 'hepsi tek dönemde toplanabilmeli');
  const ata = result.terms[0].courses.find((c) => c.code === 'ATA 121');
  assert.doesNotMatch(ata.reason, /zor ders/);
});

// --- altfind: Program → "Alternatif Bul" ---

test('parseSessions "Gün BB:BB/BB:BB" biçimini dakikaya çevirir, boş/ters aralığı atar', () => {
  assert.deepEqual(parseSessions('Pazartesi 09:00/10:29'), [{ day: 'Pazartesi', start: 540, end: 629, where: '' }]);
  assert.deepEqual(parseSessions('Pazartesi 09:00/10:29 | Salı 11:00/12:29', 'MED B36 | GDB 101'), [
    { day: 'Pazartesi', start: 540, end: 629, where: 'MED B36' },
    { day: 'Salı', start: 660, end: 749, where: 'GDB 101' },
  ]);
  assert.equal(parseSessions('').length, 0);
  assert.equal(parseSessions('Pazartesi 10:00/10:00').length, 0); // end>start değil
});

const AF_ROWS = [
  ['A1', 'AAA 100', 'A dersi', 'AAA', '-', 'Pazartesi 09:00/10:29', 40, 0, 'LS', 'Fiziksel'],
  ['A2', 'AAA 100', 'A dersi', 'AAA', '-', 'Salı 09:00/10:29', 40, 0, 'LS', 'Fiziksel'],
  ['B1', 'BBB 200', 'B dersi', 'BBB', '-', 'Pazartesi 09:30/10:59', 40, 0, 'LS', 'Fiziksel'],
  ['B2', 'BBB 200', 'B dersi', 'BBB', '-', 'Çarşamba 09:00/10:29', 40, 0, 'LS', 'Fiziksel'],
];

test('candidatesByCode yalnız istenen kodları gruplar', () => {
  const map = candidatesByCode(AF_ROWS, new Set(['AAA 100']));
  assert.equal(map.size, 1);
  assert.equal(map.get('AAA 100').length, 2);
});

test('findAlternatives mevcut çakışan seçimden çakışmasız bir kombinasyona geçer', () => {
  const codes = new Set(['AAA 100', 'BBB 200']);
  const currentByCode = new Map([['AAA 100', 'A1'], ['BBB 200', 'B1']]); // A1+B1 Pazartesi'de çakışır
  const { combos } = findAlternatives(AF_ROWS, codes, presetPrefs(null), { currentByCode, limit: 10 });
  assert.ok(combos.length > 0, 'çakışmasız en az bir kombinasyon bulunmalı');
  for (const c of combos) {
    const aCrn = c.sections.find((s) => s.code === 'AAA 100').crn;
    const bCrn = c.sections.find((s) => s.code === 'BBB 200').crn;
    assert.ok(!(aCrn === 'A1' && bCrn === 'B1'), 'A1+B1 çakışan kombinasyon sonuçta olmamalı');
  }
});

// AAA 100'ün tek şubesi var (A1); BBB 200'ün Çarşamba-dışı tek şubesi (B1)
// A1 ile çakışır — Çarşamba boş kilitliyken hiçbir kombinasyon geçerli olamaz.
const AF_ROWS_LOCKED = [
  ['A1', 'AAA 100', 'A dersi', 'AAA', '-', 'Pazartesi 09:00/10:29', 40, 0, 'LS', 'Fiziksel'],
  ['B1', 'BBB 200', 'B dersi', 'BBB', '-', 'Pazartesi 09:30/10:59', 40, 0, 'LS', 'Fiziksel'],
  ['B2', 'BBB 200', 'B dersi', 'BBB', '-', 'Çarşamba 09:00/10:29', 40, 0, 'LS', 'Fiziksel'],
];

test('findAlternatives kilitli "gunler" tercihini gevşetmez — eşleşme yoksa boş döner', () => {
  const codes = new Set(['AAA 100', 'BBB 200']);
  const prefs = { ...presetPrefs(null), days: { ...presetPrefs(null).days, Çarşamba: 'free' } };
  const { combos, relaxed } = findAlternatives(AF_ROWS_LOCKED, codes, prefs, { locked: new Set(['day:Çarşamba']), limit: 10 });
  assert.equal(combos.length, 0);
  assert.ok(!relaxed.includes('day:Çarşamba'), 'kilitli tercih gevşetme listesinde görünmemeli');
});

test('findAlternatives kilitsizken aynı durumda tercihi gevşetip sonuç bulur', () => {
  const codes = new Set(['AAA 100', 'BBB 200']);
  const prefs = { ...presetPrefs(null), days: { ...presetPrefs(null).days, Çarşamba: 'free' } };
  const { combos, relaxed } = findAlternatives(AF_ROWS_LOCKED, codes, prefs, { limit: 10 });
  assert.ok(combos.length > 0);
  assert.ok(relaxed.includes('day:Çarşamba'));
});

test('presetPrefs "fridayFree" Cuma\'yı boş, diğer günleri farketmez bırakır', () => {
  const p = presetPrefs('fridayFree');
  assert.equal(p.days.Cuma, 'free');
  for (const d of WEEKDAYS) if (d !== 'Cuma') assert.equal(p.days[d], 'any');
});

test('findAlternatives yetersiz kampüs geçişli kombinasyonu sonuçlara almaz', () => {
  const rows = [
    ['A1', 'AAA 100', 'A', 'AAA', '-', 'Pazartesi 09:00/10:29', 40, 0, 'LS', 'Fiziksel', [], 'MED B36'],
    ['B1', 'BBB 200', 'B', 'BBB', '-', 'Pazartesi 11:00/12:29', 40, 0, 'LS', 'Fiziksel', [], 'MKB D318'],
    ['B2', 'BBB 200', 'B', 'BBB', '-', 'Pazartesi 11:00/12:29', 40, 0, 'LS', 'Fiziksel', [], 'GDB 101'],
  ];
  const { combos } = findAlternatives(rows, new Set(['AAA 100', 'BBB 200']), presetPrefs(null), { limit: 10 });
  assert.ok(combos.length > 0);
  assert.ok(combos.every((combo) => combo.sections.find((s) => s.code === 'BBB 200').crn === 'B2'));
});

test('Kampüs günlerini birleştir ayarı aynı güne farklı kampüs yığmak yerine kampüs değişimini azaltır', () => {
  const rows = [
    ['A1', 'AAA 100', 'A', 'AAA', '-', 'Pazartesi 09:00/10:29', 40, 0, 'LS', 'Fiziksel', [], 'MED B36'],
    ['B1', 'BBB 200', 'B', 'BBB', '-', 'Pazartesi 12:00/13:29', 40, 0, 'LS', 'Fiziksel', [], 'MKB D318'],
    ['B2', 'BBB 200', 'B', 'BBB', '-', 'Salı 09:00/10:29', 40, 0, 'LS', 'Fiziksel', [], 'GDB 101'],
  ];
  const prefs = presetPrefs('mergeCampusDays');
  assert.equal(prefs.campusDayReduce, true);
  const { combos } = findAlternatives(rows, new Set(['AAA 100', 'BBB 200']), prefs, { limit: 10 });
  assert.equal(combos[0].sections.find((s) => s.code === 'BBB 200').crn, 'B2');
});

test('evaluate: "en fazla 1 saat boşluk" aşan günü elemeli', () => {
  const combo = [
    { code: 'X', sessions: [{ day: 'Pazartesi', start: 540, end: 629 }] },
    { code: 'Y', sessions: [{ day: 'Pazartesi', start: 720, end: 809 }] }, // 91dk boşluk
  ];
  const { pass, failed } = evaluate(combo, { gap: 60 });
  assert.equal(pass, false);
  assert.ok(failed.has('gap'));
});

// Kabuk derin bağlantısı (?code= / ?branch=) statik sayfaya canonical verir;
// slug kuralı internal/site courseSlug ile aynı olmalı.
test('staticPageFor: ders kodu ve branş statik sayfaya eşlenir', () => {
  assert.equal(staticPageFor('?term=2026-2027-guz&code=MIM 346'), '/ders/mim-346/');
  assert.equal(staticPageFor('?code=GEM+482'), '/ders/gem-482/');
  assert.equal(staticPageFor('?code=BLG%20102E&branch=BLG'), '/ders/blg-102e/');
  assert.equal(staticPageFor('?code=TUR121'), '/ders/tur-121/');
  assert.equal(staticPageFor('?code=MIM 4031E'), '/ders/mim-4031e/');
  assert.equal(staticPageFor('?branch=CAB'), '/brans/CAB/');
  assert.equal(staticPageFor('?branch=kor&term=2026-2027-guz'), '/brans/KOR/');
  assert.equal(staticPageFor('?q=13724'), '');
  assert.equal(staticPageFor('?term=2020-2021-yaz'), '');
  assert.equal(staticPageFor('?code=../../etc'), '');
  assert.equal(staticPageFor('?branch=<x>'), '');
  assert.equal(staticPageFor(''), '');
  assert.equal(canonicalCourseSlug('EHB 222E'), 'ehb-222e');
});

test('hasAppQuery: uygulama durumu taşıyan sorguyu dil/izleme eklerinden ayırır', () => {
  assert.equal(hasAppQuery('?code=BLG+242E'), true);
  assert.equal(hasAppQuery('?term=2026-2027-guz&code=CHZ 434'), true);
  assert.equal(hasAppQuery('?q=13724'), true);
  assert.equal(hasAppQuery('?lang=en&term=2026-2027-guz'), true);
  assert.equal(hasAppQuery(''), false);
  assert.equal(hasAppQuery('?lang=en'), false);
  assert.equal(hasAppQuery('?utm_source=x&gclid=1&fbclid=2'), false);
});

// Kabuğun <head>'inin canonical.js'in dokunduğu kadarı: canonical, robots
// meta'sı ve üç hreflang alternatifi.
function fakeHead({ robots = true } = {}) {
  const nodes = [];
  const el = (tag, attrs) => {
    const n = { tag, attrs: { ...attrs }, removed: false };
    n.getAttribute = (k) => n.attrs[k] ?? null;
    n.setAttribute = (k, v) => { n.attrs[k] = String(v); };
    n.remove = () => { n.removed = true; };
    Object.defineProperty(n, 'href', { get: () => n.attrs.href, set: (v) => { n.attrs.href = v; } });
    return n;
  };
  const live = () => nodes.filter((n) => !n.removed);
  nodes.push(el('link', { rel: 'canonical', href: 'https://itu-ders.com/' }));
  if (robots) nodes.push(el('meta', { name: 'robots', content: 'index, follow' }));
  for (const [l, h] of [['tr', '/'], ['en', '/en/'], ['x-default', '/']]) {
    nodes.push(el('link', { rel: 'alternate', hreflang: l, href: 'https://itu-ders.com' + h }));
  }
  const doc = {
    head: { appendChild: (n) => { nodes.push(n); } },
    createElement: (tag) => el(tag, {}),
    querySelector: (sel) => doc.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => live().filter((n) => {
      if (sel === 'link[rel="canonical"]') return n.tag === 'link' && n.attrs.rel === 'canonical';
      if (sel === 'meta[name="robots"]') return n.tag === 'meta' && n.attrs.name === 'robots';
      if (sel === 'link[rel="alternate"][hreflang]') return n.tag === 'link' && n.attrs.rel === 'alternate' && n.attrs.hreflang;
      throw new Error('beklenmeyen seçici: ' + sel);
    }),
  };
  const robotsMeta = () => doc.querySelectorAll('meta[name="robots"]');
  return { doc, robotsMeta, canonical: () => doc.querySelector('link[rel="canonical"]').href, alternates: () => doc.querySelectorAll('link[rel="alternate"][hreflang]').length };
}
const loc = (search) => ({ protocol: 'https:', search });
const headFetch = (status, calls = []) => (url, opts) => { calls.push([url, opts && opts.method]); return Promise.resolve({ status, ok: status >= 200 && status < 300, redirected: false }); };

test('syncStaticCanonical: statik ders sayfası varsa canonical ona döner, noindex verilmez', async () => {
  const h = fakeHead();
  const calls = [];
  assert.equal(await syncStaticCanonical(h.doc, loc('?code=BLG+102E'), headFetch(200, calls)), 'canonical');
  assert.deepEqual(calls, [['/ders/blg-102e/', 'HEAD']]);
  assert.equal(h.canonical(), 'https://itu-ders.com/ders/blg-102e/');
  assert.equal(h.robotsMeta()[0].getAttribute('content'), 'index, follow');
  assert.equal(h.alternates(), 0);
});

test('syncStaticCanonical: statik karşılık yoksa (HEAD 404) noindex, follow; canonical değişmez', async () => {
  const h = fakeHead();
  assert.equal(await syncStaticCanonical(h.doc, loc('?term=2026-2027-guz&code=CHZ 434'), headFetch(404)), 'noindex');
  assert.equal(h.canonical(), 'https://itu-ders.com/');
  assert.equal(h.robotsMeta().length, 1);
  assert.equal(h.robotsMeta()[0].getAttribute('content'), 'noindex, follow');
  assert.equal(h.alternates(), 0);
});

test('syncStaticCanonical: yönlendirilen HEAD de karşılık sayılmaz', async () => {
  const h = fakeHead();
  const redirected = () => Promise.resolve({ status: 200, ok: true, redirected: true });
  assert.equal(await syncStaticCanonical(h.doc, loc('?branch=XYZ'), redirected), 'noindex');
  assert.equal(h.canonical(), 'https://itu-ders.com/');
  assert.equal(h.robotsMeta()[0].getAttribute('content'), 'noindex, follow');
});

test('syncStaticCanonical: statik sayfaya eşlenmeyen sorgu HEAD atmadan noindex alır; meta yoksa eklenir', async () => {
  const h = fakeHead({ robots: false });
  const calls = [];
  assert.equal(await syncStaticCanonical(h.doc, loc('?q=13724'), headFetch(200, calls)), 'noindex');
  assert.deepEqual(calls, []);
  assert.equal(h.robotsMeta().length, 1);
  assert.equal(h.robotsMeta()[0].getAttribute('content'), 'noindex, follow');
});

test('syncStaticCanonical: sorgusuz, yalnız ?lang=, file: ve ağ hatası hiçbir şeyi değiştirmez', async () => {
  for (const [l, f] of [
    [loc(''), headFetch(404)],
    [loc('?lang=en'), headFetch(404)],
    [{ protocol: 'file:', search: '?code=BLG+102E' }, headFetch(404)],
    [loc('?code=BLG+102E'), () => Promise.reject(new Error('ağ yok'))],
  ]) {
    const h = fakeHead();
    assert.equal(await syncStaticCanonical(h.doc, l, f), '');
    assert.equal(h.canonical(), 'https://itu-ders.com/');
    assert.equal(h.robotsMeta()[0].getAttribute('content'), 'index, follow');
    assert.equal(h.alternates(), 3);
  }
});

// Sözlükler dil başına ayrı dosyadır; yalnız etkin dilinki yüklenir. Eski tek
// dosyadaki düşüş `en[k] || tr[k] || k` idi: derlenen en.js bu düşüşü taşır.
test('i18n: her Türkçe anahtar derlenen İngilizce sözlükte var ve eski düşüşle aynı çözülür', async () => {
  const srcEn = (await import('../../assets-src/i18n/en.js')).default;
  const srcTr = (await import('../../assets-src/i18n/tr.js')).default;
  assert.deepEqual(trDict, srcTr, 'derlenen tr.js kaynakla aynı olmalı');
  // Bilinçli düşüş: kaynakta İngilizcesi boş bırakılan anahtarlar Türkçe metni alır.
  const fallback = Object.keys(srcTr).filter((k) => !srcEn[k]);
  assert.deepEqual(fallback, [], 'bilinçli Türkçe düşüş listesi değişti');
  for (const key of Object.keys(trDict)) {
    assert.ok(Object.hasOwn(enDict, key), `${key} İngilizce sözlükte yok`);
    const old = srcEn[key] || srcTr[key] || key;
    assert.equal(enDict[key] || key, old, `${key} İngilizcede eski düşüşle aynı çözülmeli`);
    if (trDict[key]) assert.ok(enDict[key], `${key} İngilizcede boş kaldı`);
  }
  for (const key of Object.keys(enDict)) assert.ok(Object.hasOwn(trDict, key), `${key} yalnız İngilizcede var`);
});

test('i18n: Node\'da dil Türkçe; t() değişkenleri doldurur, bilinmeyen anahtarı aynen döndürür', () => {
  assert.equal(I18N.lang, 'tr');
  assert.equal(I18N.t('tabDersler'), trDict.tabDersler);
  assert.equal(I18N.t('selCount', { n: 3 }), trDict.selCount.replace('{n}', '3'));
  assert.equal(I18N.t('yokBoyleBirAnahtar'), 'yokBoyleBirAnahtar');
  assert.equal(typeof I18N.setLang, 'function');
  assert.equal(typeof I18N.translateDOM, 'function');
});

// Ders detay paneli (tek sayfa) ve düz şube tablosu yardımcıları.
test('fillSpeedLabel dolma süresini dakika/saat/gün olarak adlandırır', () => {
  const tr = (k, p) => (p ? `${k}:${p.n}` : k);
  assert.equal(fillSpeedLabel(null, tr), '');
  assert.equal(fillSpeedLabel(0, tr), 'cdFillPrefilled');
  assert.equal(fillSpeedLabel(25, tr), 'cdFillMinutes:25');
  assert.equal(fillSpeedLabel(60, tr), 'cdFillOneHour');
  assert.equal(fillSpeedLabel(5 * 60, tr), 'cdFillHours:5');
  assert.equal(fillSpeedLabel(1440, tr), 'cdFillOneDay');
  assert.equal(fillSpeedLabel(15 * 1440, tr), 'cdFillDays:15');
});

test('commonFields yalnızca tüm şubelerde aynı olan alanları ortak sayar', () => {
  const a = { days: ['Salı'], times: ['11:30/13:29'], method: 'Yüz yüze', buildings: ['MED'], rooms: ['A12'] };
  const b = { ...a, rooms: ['A13'] };
  const c = { ...a, days: ['Cuma'] };
  assert.deepEqual(commonFields([a, b]), { time: true, method: true, place: false, building: true, hours: true });
  assert.equal(commonFields([a, c]).time, false);
  assert.equal(commonFields([]).time, false);
});

test('quotaParts kontenjan hücresini çubuk, sayı ve haptan kurar', () => {
  assert.equal(quotaParts(0, 5).kind, 'unknown');
  const full = quotaParts(75, 103);
  assert.equal(full.kind, 'full');
  assert.equal(full.counts, '103/75');
  assert.equal(full.pct, 100);
  assert.match(full.pill, /28/);
  const tight = quotaParts(50, 47);
  assert.equal(tight.kind, 'tight');
  assert.match(tight.pill, /3/);
  assert.equal(quotaParts(70, 20).pill, '');
});

test('whereText çevrimiçi şubeyi Sanal, diğerlerini bina ve derslikle yazar', () => {
  // Satır dizisi: [9] öğretim yöntemi, [11] "bina derslik | ..." konumları.
  const row = (method, loc) => Object.assign([], { 9: method, 11: loc });
  assert.equal(whereText(row('Sanal (Çevrimiçi/Online)', 'MED --')), I18N.t('courseOnline'));
  assert.equal(whereText(row('Yüz yüze', 'MED A12 | MED A12')), 'MED A12');
  assert.equal(whereText(row('Yüz yüze', 'MED -- | EEB 5202')), 'MED, EEB 5202');
  assert.equal(whereText(row('Yüz yüze', '--')), '');
});

test('grade-picker: ölçek sırası, renk tonu ve radiogroup işaretlemesi', async () => {
  const { PICKER_GRADES, gradeTone, gradePickerHTML } = await import('../../docs/assets/core/grade-picker.js');
  assert.deepEqual(PICKER_GRADES, ['AA', 'BA+', 'BA', 'BB+', 'BB', 'CB+', 'CB', 'CC+', 'CC', 'DC+', 'DC', 'DD+', 'DD', 'FF', 'VF']);
  assert.equal(gradeTone('AA'), 100);
  assert.equal(gradeTone('BB+'), 81);
  assert.equal(gradeTone('DD'), 25);
  assert.equal(gradeTone('FF'), 0);
  assert.equal(gradeTone('VF'), 0);
  assert.equal(gradeTone('M'), null);
  const h = gradePickerHTML({ cls: 'x', value: 'CB', label: 'A "B" notu', grades: [...PICKER_GRADES, 'M'] });
  assert.match(h, /^<span class="x" role="radiogroup" data-gp aria-label="A &quot;B&quot; notu">/);
  assert.equal((h.match(/role="radio"/g) || []).length, 16);
  assert.equal((h.match(/aria-checked="true"/g) || []).length, 1);
  assert.equal((h.match(/tabindex="0"/g) || []).length, 1);
  assert.match(h, /aria-checked="true" tabindex="0" data-grade="CB" style="--gp-w:63%">CB</);
  assert.match(h, /data-grade="M" data-kind="x">M</);
  // Seçim yoksa Tab durağı ilk hapta.
  assert.match(gradePickerHTML({ cls: 'x' }), /aria-checked="false" tabindex="0" data-grade="AA"/);
});

test('taken-marks: son not belirler, FF/VF tekrar, notsuz aldığım ders geçti sayılır', async () => {
  const { buildTakenMarks, normCode } = await import('../../docs/assets/core/taken-marks.js');
  assert.equal(normCode(' blg  223e '), 'BLG 223E');
  const store = {
    BLG_LS: {
      updatedAt: 2,
      grades: { 'BLG 223E': { grade: 'BB', prev: 'FF' }, 'MAT 103E': { grade: 'FF', prev: '' }, 'FIZ 101E': { grade: '' } },
      elective: { s1i2: { code: 'SNT 102', grade: 'VF' } },
      transcript: { entries: [{ code: 'FIZ 101E', grade: 'CC' }, { code: 'KIM 101E', grade: 'DD' }, { code: 'KIM 101E', grade: 'FF' }], planKeys: {} },
    },
    ESKI_LS: { updatedAt: 1, grades: { 'MAT 103E': { grade: 'AA' } } },
  };
  const m = buildTakenMarks(store, ['ING 112A', 'BLG 223E']);
  assert.deepEqual(m.get('BLG 223E'), { status: 'passed', grade: 'BB' });
  assert.deepEqual(m.get('MAT 103E'), { status: 'retake', grade: 'FF' }); // daha yeni program kazanır
  assert.deepEqual(m.get('FIZ 101E'), { status: 'passed', grade: 'CC' }); // boş plan notu transkripti silmez
  assert.deepEqual(m.get('KIM 101E'), { status: 'retake', grade: 'FF' });
  assert.deepEqual(m.get('SNT 102'), { status: 'retake', grade: 'VF' });
  assert.deepEqual(m.get('ING 112A'), { status: 'passed', grade: '' });
  assert.equal(buildTakenMarks(null, []).size, 0);
});

test('palette: kod boşluksuz, Türkçe katlamalı eşleşir; CRN ve sayfa grupları', async () => {
  const { buildPaletteIndex, searchPalette, paletteNorm } = await import('../../docs/assets/core/palette.js');
  assert.equal(paletteNorm('İŞLETİM  Sistemleri'), 'isletim sistemleri');
  const rows = [
    ['21001', 'BLG 223E', 'Veri Yapıları', 'BLG', 'Gülşen Eryiğit , Ali Veli', '', 60, 50],
    ['21002', 'BLG 223E', 'Veri Yapıları', 'BLG', 'Gülşen Eryiğit', '', 60, 50],
    ['22001', 'BLG 231E', 'Sayısal Devreler', 'BLG', 'Işıl Ünal', '', 60, 50],
    ['23001', 'MAT 223', 'Olasılık', 'MAT', '-', '', 60, 50],
  ];
  const ix = buildPaletteIndex(rows);
  assert.equal(ix.courses.length, 3);
  assert.equal(ix.instructors.length, 3);
  const pages = [{ view: 'dersler', label: 'Dersler' }, { href: '/gano-hesaplama/', label: 'GANO Hesaplama', kw: 'gpa' }];
  const g = (q) => Object.fromEntries(searchPalette(ix, q, pages).map((x) => [x.id, x.items]));
  assert.equal(g('blg223').courses[0].course.code, 'BLG 223E');
  assert.equal(g('BLG 223E').courses[0].course.code, 'BLG 223E');
  assert.equal(g('veri yap').courses[0].course.code, 'BLG 223E');
  assert.equal(g('isil').instructors[0].instructor.name, 'Işıl Ünal');
  assert.equal(g('ERYIGIT').instructors[0].instructor.sections, 2);
  assert.equal(g('21002').crn[0].row[0], '21002');
  assert.equal(g('gpa').pages[0].page.href, '/gano-hesaplama/');
  assert.equal(g('').pages.length, 2);
  assert.equal(g('zzzz').courses, undefined);
});

test('looseIncludes: boşluk esnek arama', async () => {
  const { looseIncludes } = await import('../../docs/assets/core/utils.js');
  const hay = 'cen 411e software engineering';
  assert.equal(looseIncludes(hay, 'cen  411'), true);
  assert.equal(looseIncludes(hay, 'cen411'), true);
  assert.equal(looseIncludes(hay, ' cen 411e '), true);
  assert.equal(looseIncludes(hay, 'cen 412'), false);
});

test('transkript: OBS kırpılmış ders adı plandaki tam adla eşleşir', async () => {
  const { abbreviatedNameMatch, parseOBSTranscript, matchTranscriptToPlan } = await import('../../docs/assets/core/transcript.js');
  assert.equal(abbreviatedNameMatch('linear algebra and applicat', 'linear algebra and applications'), true);
  assert.equal(abbreviatedNameMatch('linear algebra and applications', 'linear algebra and applications'), false);
  assert.equal(abbreviatedNameMatch('lin algebra and applications', 'linear algebra and applications'), false);
  assert.equal(abbreviatedNameMatch('physics', 'physics laboratory'), false);
  const text = `2023-2024 / Güz Dönemi
XYZ 281E Linear Algebra and Applicat. 3,00 DC
Toplam 3,00 3,00 3,00 4,50 1,50`;
  const plan = { semesters: [{ items: [
    { course: { code: 'ABC 104E', name: 'Linear Algebra and Applications', credits: 3 } },
    { course: { code: 'ABC 105E', name: 'Linear Algebra and Applied Physics', credits: 3 } },
  ] }] };
  const parsed = parseOBSTranscript(text);
  const m = matchTranscriptToPlan(plan, parsed.records);
  const json = JSON.stringify(m);
  assert.match(json, /"targetSlot":"s0i0"/);
  assert.match(json, /"grade":"DC"/);
});

// -- Mezuniyete ne kaldı · akademik durum · tekrar önerisi (sentetik veri) --

test('akademik durum: sınıf tamamlanan krediden (md. 15), gözetim eşiği sınıfa göre (md. 21)', async () => {
  const { classYear, watchThreshold, academicStanding, STANDING } = await import('../../docs/assets/core/grades.js');
  assert.equal(classYear(0), 1);
  assert.equal(classYear(29.5), 1);
  assert.equal(classYear(30), 2);
  assert.equal(classYear(59), 2);
  assert.equal(classYear(60), 3);
  assert.equal(classYear(94.5), 3);
  assert.equal(classYear(95), 4);
  assert.equal(classYear(140), 4);
  assert.equal(watchThreshold(1), 1.8);
  assert.equal(watchThreshold(2), 1.8);
  assert.equal(watchThreshold(3), 1.9);
  assert.equal(watchThreshold(4), 2.0);
  assert.match(STANDING.source, /^https:\/\/www\.sis\.itu\.edu\.tr\//);

  // 2. sınıf, 1,85 → gözetimde değil; 3. sınıf, 1,85 → gözetimde (eşik 1,90).
  assert.equal(academicStanding({ gpa: 1.85, completedCredits: 45 }).watch.on, false);
  const s3 = academicStanding({ gpa: 1.85, completedCredits: 70 });
  assert.equal(s3.year, 3);
  assert.equal(s3.watch.on, true);
  assert.equal(s3.watch.threshold, 1.9);
  assert.equal(s3.watch.gap, 0.05);
  // Belge iki ondalık gösterir: 1,7996 → 1,80 eşikte, gözetim yok.
  assert.equal(academicStanding({ gpa: 1.7996, completedCredits: 10 }).watch.on, false);
  assert.equal(academicStanding({ gpa: 1.794, completedCredits: 10 }).watch.on, true);
  // 4. sınıfta 2,00 altı gözetim; mezuniyet de 2,00 ister.
  const s4 = academicStanding({ gpa: 1.99, completedCredits: 100 });
  assert.equal(s4.watch.on, true);
  assert.equal(s4.graduationOk, false);
  assert.equal(academicStanding({ gpa: null, completedCredits: 10 }), null);
});

test('onur: yarıyıl ortalaması 3,00/3,50, 18 kredi, FF/VF yok, GANO ≥ 2,00 (md. 23)', async () => {
  const { termHonor, academicStanding } = await import('../../docs/assets/core/grades.js');
  assert.deepEqual(termHonor({ gpa: 3.2, passedCredits: 18, hasFail: false }, 2.5), { level: 'honor', reason: '' });
  assert.deepEqual(termHonor({ gpa: 3.5, passedCredits: 20, hasFail: false }, 3.1), { level: 'high', reason: '' });
  assert.deepEqual(termHonor({ gpa: 3.495, passedCredits: 20, hasFail: false }, 3.1), { level: 'high', reason: '' });
  assert.deepEqual(termHonor({ gpa: 3.6, passedCredits: 17.5, hasFail: false }, 3.1), { level: 'none', reason: 'credits' });
  assert.deepEqual(termHonor({ gpa: 3.6, passedCredits: 21, hasFail: true }, 3.1), { level: 'none', reason: 'fail' });
  assert.deepEqual(termHonor({ gpa: 3.6, passedCredits: 21, hasFail: false }, 1.95), { level: 'none', reason: 'gano' });
  assert.deepEqual(termHonor({ gpa: 2.9, passedCredits: 21, hasFail: false }, 2.5), { level: 'none', reason: '' });
  const st = academicStanding({ gpa: 2.88, completedCredits: 40, lastTerm: { term: 'X', gpa: 3.1, passedCredits: 19, hasFail: false } });
  assert.equal(st.honor.toHonor, 0.12);
  assert.equal(st.honor.toHigh, 0.62);
  assert.equal(st.honor.term.level, 'honor');
  assert.equal(academicStanding({ gpa: 3.7, completedCredits: 40 }).honor.toHonor, 0);
});

test('tekrar önerisi: kredi ağırlıklı GANO kazancına göre sıralanır, hedef değiştirilebilir', async () => {
  const { retakeCandidates, fmtGain, RETAKE_GRADES, calcGPA, GRADE_POINTS } = await import('../../docs/assets/core/grades.js');
  assert.deepEqual(RETAKE_GRADES, ['FF', 'VF', 'DD', 'DD+', 'DC', 'DC+']);
  const entries = [
    { code: 'AAA 101', credits: 4, grade: 'FF' },
    { code: 'BBB 102', credits: 2, grade: 'FF' },
    { code: 'CCC 103', credits: 4, grade: 'DD' },
    { code: 'DDD 104', credits: 3, grade: 'DC+' },
    { code: 'EEE 105', credits: 3, grade: 'AA' },
    { code: 'FFF 106', credits: 0, grade: 'FF' },
    { code: 'GGG 107', credits: 3, grade: 'VF' },
    { code: 'HHH 108', credits: 2, grade: 'BL' },
  ];
  const list = retakeCandidates(entries, { target: 'BB' });
  assert.deepEqual(list.map((c) => c.code), ['AAA 101', 'GGG 107', 'CCC 103', 'BBB 102', 'DDD 104']);
  // Kazanç: yalnız o dersin notu değişince GANO farkı (payda değişmez).
  const den = 4 + 2 + 4 + 3 + 3 + 3;
  assert.ok(Math.abs(list[0].gain - (3 * 4) / den) < 1e-12);
  const before = calcGPA(entries);
  const after = calcGPA(entries.map((e) => (e.code === 'CCC 103' ? { ...e, grade: 'BB' } : e)));
  assert.ok(Math.abs(list.find((c) => c.code === 'CCC 103').gain - (after - before)) < 1e-12);
  assert.equal(fmtGain(list[0].gain), '+0,63');
  assert.equal(fmtGain(0.0849), '+0,08');
  // Hedef CC: DC+ (1,75) → CC (2,00) hâlâ kazanç; hedef DD ise DD/DC+ listeden düşer.
  assert.ok(retakeCandidates(entries, { target: 'CC' }).some((c) => c.code === 'DDD 104'));
  assert.deepEqual(retakeCandidates(entries, { target: 'DD' }).map((c) => c.code), ['AAA 101', 'GGG 107', 'BBB 102']);
  // Devir kredisi paydayı büyütür, kazancı küçültür.
  const withBase = retakeCandidates(entries, { target: 'BB', base: { credits: 30, gpa: 2.5 } });
  assert.ok(withBase[0].gain < list[0].gain);
  // Aynı kod iki kez gelirse son kayıt geçerli (tekrarda son not).
  const repeated = retakeCandidates([{ code: 'X 1', credits: 3, grade: 'FF' }, { code: 'X 1', credits: 3, grade: 'BA' }], { target: 'BB' });
  assert.deepEqual(repeated, []);
  assert.equal(GRADE_POINTS['DD+'], 1.25);
});

test('mezuniyete ne kaldı: kalan zorunlu ve seçmeli havuzlar, kalan kredi ve tahmini dönem', async () => {
  const { remainingPlan, electiveGroup, estimateGraduation, nextRegularTerm, termSlugFromLabel, transcriptTerms } = await import('../../docs/assets/core/planstore.js');
  assert.equal(electiveGroup({ title: '7.yy Seçime Bağlı Ders (ITB)' }), 'ITB');
  assert.equal(electiveGroup({ title: 'Elective Course (Functional-MT)' }), 'MT');
  assert.equal(electiveGroup({ title: 'TM Elective I' }), 'TM');
  assert.equal(electiveGroup({ title: 'Seçmeli', options: [{ code: 'SNT 101' }, { code: 'ITB 201' }] }), 'ITB');
  assert.equal(electiveGroup({ title: 'Humanities Elective', options: [{ code: 'MAT 101' }] }), 'other');

  const plan = { totalCredits: '24', semesters: [
    { items: [
      { course: { code: 'AAA 101', name: 'A', credits: 4, ects: 6, required: 'Z' } },
      { course: { code: 'BBB 102', name: 'B', credits: 3, ects: 5, required: 'Z' } },
      { elective: { title: 'Seçmeli (ITB)', credits: '3', ects: [4], options: [{ code: 'ITB 201' }] } },
    ] },
    { items: [
      { course: { code: 'CCC 201', name: 'C', credits: 4, ects: 6, required: 'Z' } },
      { elective: { title: 'MT Elective I', credits: '3', ects: [5], options: [{ code: 'XYZ 401' }] } },
      { elective: { title: 'MT Elective II', credits: '3', ects: [5], options: [{ code: 'XYZ 402' }] } },
    ] },
  ] };
  const stored = { grades: { 'AAA 101': { grade: 'BB' }, 'BBB 102': { grade: 'FF' } }, elective: { s0i2: { code: 'ITB 201', grade: 'CC' } } };
  const entries = buildEntries(plan, stored);
  const rem = remainingPlan(plan, entries);
  // FF kalmış sayılır; geçilen zorunlu ve doldurulmuş seçmeli listeden düşer.
  assert.deepEqual(rem.required.map((r) => r.code), ['BBB 102', 'CCC 201']);
  assert.deepEqual(rem.electives.map((g) => [g.group, g.slots.length, g.credits]), [['MT', 2, 6]]);
  // Transkriptten geçildiği bilinen kod da düşer.
  assert.deepEqual(remainingPlan(plan, entries, new Set(['CCC 201'])).required.map((r) => r.code), ['BBB 102']);
  const p = progress(entries, { credits: 24, ects: 36 });
  assert.equal(p.credits.done, 7);
  assert.equal(24 - p.credits.done, 17);

  assert.equal(nextRegularTerm('2026-2027-guz'), '2026-2027-bahar');
  assert.equal(nextRegularTerm('2026-2027-bahar'), '2027-2028-guz');
  assert.equal(nextRegularTerm('2026-2027-yaz'), '2027-2028-guz');
  assert.equal(termSlugFromLabel('2025-2026 / Bahar'), '2025-2026-bahar');
  assert.equal(termSlugFromLabel('2025-2026 / Güz Dönemi'), '2025-2026-guz');
  // 17 kredi, yarıyılda 12 → 2 yarıyıl: sürmekte olan Güz + Bahar.
  assert.deepEqual(estimateGraduation({ remainingCredits: 17, normalLoad: 12, startSlug: '2026-2027-guz' }), { semesters: 2, slug: '2026-2027-bahar' });
  assert.deepEqual(estimateGraduation({ remainingCredits: 48, normalLoad: 16.25, startSlug: '2026-2027-bahar' }), { semesters: 3, slug: '2027-2028-bahar' });
  assert.deepEqual(estimateGraduation({ remainingCredits: 5, normalLoad: 16, startSlug: '2026-2027-yaz' }), { semesters: 1, slug: '2027-2028-guz' });
  assert.deepEqual(estimateGraduation({ remainingCredits: 0, normalLoad: 16, startSlug: '2026-2027-guz' }), { semesters: 0, slug: '' });

  assert.equal(transcriptTerms({}), null);
  const tt = transcriptTerms({ transcript: { terms: [
    { term: '2025-2026 / Güz', gpa: 3.1 }, { term: '2025-2026 / Bahar', gpa: 2.4 }, { term: '2025-2026 / Yaz', gpa: 4 },
  ] } });
  assert.equal(tt.count, 2);
  assert.equal(tt.last.term, '2025-2026 / Bahar');
  assert.equal(tt.lastAny.term, '2025-2026 / Yaz');
});

test('transkript dönem özeti: yarıyıl ortalaması tüm denemelerden, FF/VF işareti, ad/kod saklanmaz', async () => {
  const { transcriptTermSummary } = await import('../../docs/assets/core/transcript.js');
  const parsed = parseOBSTranscript(`2024-2025 / Güz Dönemi
AAA 101 Synthetic One 4,00 BA
BBB 102 Synthetic Two 3,00 FF *
CCC 103 Synthetic Three 0,00 BL
2024-2025 / Bahar Dönemi
BBB 102 Synthetic Two 3,00 CC
DDD 104 Synthetic Four 4,00 AA`);
  const terms = transcriptTermSummary(parsed.records);
  assert.equal(terms.length, 2);
  assert.equal(terms[0].term, '2024-2025 / Güz');
  assert.equal(terms[0].hasFail, true);
  assert.equal(terms[0].credits, 7);
  assert.equal(terms[0].passedCredits, 4);
  assert.ok(Math.abs(terms[0].gpa - (3.5 * 4) / 7) < 1e-12);
  assert.equal(terms[1].hasFail, false);
  assert.ok(Math.abs(terms[1].gpa - (2 * 3 + 4 * 4) / 7) < 1e-12);
  const plan = { semesters: [{ items: [{ course: { code: 'AAA 101', name: 'Synthetic One', credits: 4 } }] }] };
  const merged = mergeTranscriptMatch({}, matchTranscriptToPlan(plan, parsed.records), { officialGpa: 2.9 });
  assert.equal(merged.transcript.terms.length, 2);
  assert.equal(JSON.stringify(merged.transcript.terms).includes('Synthetic'), false);
  assert.equal(JSON.stringify(merged.transcript.terms).includes('AAA'), false);
});

test('transkript resmî akademik durumu dönem başına okur; devam eden dersler notlu kayıt olmaz', async () => {
  const { officialStanding } = await import('../../docs/assets/core/planstore.js');
  const parsed = parseOBSTranscript(`Öğrenci Numarası : 000000000
Adı : ÖRNEK KİŞİ
2024-2025 / Güz Dönemi
AAA 101 Synthetic One 4,00 DD
BBB 102 Synthetic Two 3,00 FF
A.Krd. B.Krd. O.K.Krd. B.Puan Ort.
Sentetik Program
Dönem 7,00 4,00 7,00 4,00 0,57
Toplam 7,00 4,00 7,00 4,00 0,57
Akd. Durum Gözetim Listesi ÖN İZLEME
2024-2025 / Bahar Dönemi
BBB 102 Synthetic Two 3,00 BB
Dönem 3,00 3,00 3,00 9,00 3,00
Toplam 7,00 7,00 7,00 13,00 1,86
Akd. Durum İyi Durum
Akd. Durum Gizli Bilgi 12345
2025-2026 / Güz Dönemi - Devam Eden Dersler
CCC 201 Synthetic Three 3,00
DDD 202 Synthetic AA 3,00 AA`);
  assert.deepEqual(parsed.standing, [
    { term: '2024-2025 / Güz', status: 'Gözetim Listesi' },
    { term: '2024-2025 / Bahar', status: 'İyi Durum' },
  ]);
  // Devam eden bölümdeki satırlar (notlu görünse bile) kayıt sayılmaz.
  assert.deepEqual(parsed.records.map((r) => r.code), ['AAA 101', 'BBB 102', 'BBB 102']);
  assert.equal(JSON.stringify(parsed).includes('ÖRNEK'), false);
  assert.equal(JSON.stringify(parsed).includes('Gizli'), false);
  const plan = { semesters: [{ items: [{ course: { code: 'AAA 101', name: 'Synthetic One', credits: 4 } }] }] };
  const merged = mergeTranscriptMatch({}, matchTranscriptToPlan(plan, parsed.records), { officialGpa: parsed.officialGpa, standing: parsed.standing });
  assert.deepEqual(officialStanding(merged), { term: '2024-2025 / Bahar', status: 'İyi Durum' });
  assert.equal(officialStanding({}), null);
  // Bilinmeyen durum adı saklanmaz.
  const odd = mergeTranscriptMatch({}, matchTranscriptToPlan(plan, parsed.records), { standing: [{ term: 'X', status: 'Bilinmeyen' }] });
  assert.equal(odd.transcript.standing, undefined);
});

// Plan sürümleri (core/planversions.js): sentetik, CEN_LS biçimli sürüm listesi.
const SYNTH_VERSIONS = [
  { planId: 1635, label: 'Örnek 2021-2022 / Güz ile 2026-2027/ Güz Dönemleri Arası', validFrom: '2021-2022 Güz', validUntil: '2026-2027 Güz', file: 'data/curriculum/versions/CEN_LS-1635.json' },
  { planId: 2729, label: 'Örnek 2026-2027/ Güz Dönemi Sonrası', validFrom: '2026-2027 Güz', file: 'data/curriculum/versions/CEN_LS-2729.json', latest: true },
];

test('plan sürümü: dönem anahtarı Güz < Bahar < Yaz ve EN/TR dönem biçimleri', () => {
  assert.ok(termKey('2023-2024 / Güz') < termKey('2023-2024 / Bahar'));
  assert.ok(termKey('2023-2024 Bahar') < termKey('2023-2024 Yaz'));
  assert.ok(termKey('2023-2024 Yaz') < termKey('2024-2025 Fall'));
  assert.equal(termKey('2023-2024 / Güz'), termKey('2023-2024 Fall'));
  assert.equal(termKey('dönem yok'), null);
  assert.equal(termText('2023-2024 / Bahar', 'en'), 'Spring 2023-2024');
  assert.equal(termText('2023-2024 / Bahar', 'tr'), '2023-2024 Bahar');
});

test('plan sürümü: ilk transkript dönemi kayıt sırasından bağımsız en erken dönemdir', () => {
  const records = [
    { code: 'A 1', term: '2024-2025 / Bahar' },
    { code: 'B 1', term: '2023-2024 / Güz' },
    { code: 'C 1', term: '2023-2024 / Yaz' },
    { code: 'D 1', term: '' },
  ];
  assert.equal(firstTranscriptTerm(records), '2023-2024 / Güz');
  assert.equal(firstTranscriptTerm([]), '');
});

test('plan sürümü: ilk döneme göre aralığı kapsayan sürüm seçilir (başlangıç dahil, bitiş hariç)', () => {
  const vs = planVersions({ planId: 2729, versions: SYNTH_VERSIONS });
  assert.equal(vs[0].planId, 2729, 'güncel sürüm listede önce');
  assert.equal(pickPlanVersion(vs, '2023-2024 / Güz').planId, 1635);
  assert.equal(pickPlanVersion(vs, '2021-2022 / Güz').planId, 1635);
  assert.equal(pickPlanVersion(vs, '2025-2026 / Bahar').planId, 1635);
  assert.equal(pickPlanVersion(vs, '2026-2027 / Güz').planId, 2729, 'bitiş dönemi bir sonraki sürüme aittir');
  assert.equal(pickPlanVersion(vs, '2027-2028 / Güz').planId, 2729);
  // Tüm sürümlerden önce başlayan öğrenci en erken sürüme düşer.
  assert.equal(pickPlanVersion(vs, '2015-2016 / Güz').planId, 1635);
  assert.equal(pickPlanVersion(vs, ''), null);
  // Sürüm listesi olmayan eski dosya: seçici gizli kalsın diye tek satır.
  assert.equal(planVersions({ planId: 7, planLabel: 'X' }).length, 1);
  assert.equal(versionFile('CEN_LS', vs[0]), 'data/curriculum/CEN_LS.json');
  assert.equal(versionFile('CEN_LS', vs[1]), 'data/curriculum/versions/CEN_LS-1635.json');
  const t = (k, vars) => ({ planVerRange: `${vars.from} ile ${vars.until} arası`, planVerFrom: `${vars.from} sonrası`, planVerLatest: 'güncel' })[k];
  assert.equal(versionLabel(vs[1], t), '2021-2022 Güz ile 2026-2027 Güz arası');
  assert.equal(versionLabel(vs[0], t), '2026-2027 Güz sonrası · güncel');
  // Üst üste binen aralıklarda en geç başlayan (en özgül) sürüm kazanır.
  const overlap = [
    { planId: 1, validFrom: '2017-2018 Güz' },
    { planId: 2, validFrom: '2021-2022 Güz', latest: true },
  ];
  assert.equal(pickPlanVersion(overlap, '2022-2023 / Güz').planId, 2);
  assert.equal(pickPlanVersion(overlap, '2019-2020 / Güz').planId, 1);
});

test('plan sürümü: 2023 girişli transkript eski sürümde kimya ve lineer cebir slotlarına yerleşir', () => {
  const oldPlan = { planId: 1635, semesters: [{ title: '1. Yarıyıl', items: [
    { course: { code: 'MAT 281E', name: 'Linear Algebra and Applicat.' } },
    { course: { code: 'CEN 113E', name: 'Intr.toComp.Eng.and Ethics' } },
    { course: { code: 'KIM 101E', name: 'General Chemistry I' } },
    { course: { code: '', name: 'General Chemistry I Lab' } },
  ] }] };
  const latestPlan = { planId: 2729, versions: SYNTH_VERSIONS, semesters: [{ title: '1. Yarıyıl', items: [
    { course: { code: 'MAT 103E', name: 'Mathematics I' } },
    { course: { code: 'CEN 113E', name: 'Intr.toComp.Eng.and Ethics' } },
  ] }] };
  const parsed = parseOBSTranscript(`2023-2024 / Güz Dönemi
MAT 281E Linear Algebra and Applicat. 3,00 BB
CEN 113E Intr.toComp.Eng.and Ethics 3,00 AA
KIM 101E General Chemistry I 3,00 CB
KIM 101EL General Chemistry I Lab 1,00 BA
2023-2024 / Bahar Dönemi
MAT 103E Mathematics I 4,00 CC`);
  const v = pickPlanVersion(planVersions(latestPlan), firstTranscriptTerm(parsed.records));
  assert.equal(v.planId, 1635);
  const onLatest = matchTranscriptToPlan(latestPlan, parsed.records);
  assert.ok(onLatest.unmatched.some((r) => r.code === 'KIM 101E'), 'güncel sürümde kimya yerleşmez');
  const onOld = matchTranscriptToPlan(oldPlan, parsed.records);
  const slots = Object.fromEntries(onOld.courseAssignments.map((a) => [a.targetSlot, a.sourceCode]));
  assert.equal(slots.s0i0, 'MAT 281E');
  assert.equal(slots.s0i1, 'CEN 113E');
  assert.equal(slots.s0i2, 'KIM 101E');
  assert.equal(slots.s0i3, 'KIM 101EL');
  assert.deepEqual(onOld.unmatched.map((r) => r.code), ['MAT 103E']);
});

test('plan sürümü JSON içe aktarımında korunur; eski kayıt sürümsüz yüklenir', () => {
  const withVer = importJSON(JSON.stringify({ program: 'CEN_LS', grades: {}, planVersion: 1635 }));
  assert.equal(withVer.data.planVersion, 1635);
  const legacy = importJSON(JSON.stringify({ program: 'CEN_LS', grades: { 'MAT 103E': { grade: 'BB' } } }));
  assert.equal(legacy.data.planVersion, undefined);
  assert.equal(legacy.data.grades['MAT 103E'].grade, 'BB');
  assert.equal(importJSON(JSON.stringify({ program: 'X', planVersion: 'kötü' })).data.planVersion, undefined);
});

test('transkript: seçmeli listesindeki numarasız branş (CIN) o branşın her dersini kapsar', async () => {
  const { parseOBSTranscript, matchTranscriptToPlan } = await import('../../docs/assets/core/transcript.js');
  const text = `2024-2025 / Bahar Dönemi
CIN 101 Chinese I 3,00 AA
Toplam 3,00 3,00 3,00 12,00 4,00`;
  const plan = { semesters: [{ items: [
    { elective: { title: 'Elect. Course (ITB)', options: [{ code: 'ITB 211', name: 'Bilim Tarihi' }, { code: 'CIN', name: 'Çince I' }] } },
  ] }] };
  const m = matchTranscriptToPlan(plan, parseOBSTranscript(text).records);
  assert.match(JSON.stringify(m), /"slot":"s0i0"/);
  assert.match(JSON.stringify(m), /"code":"CIN 101"/);
});

test('önşart eşdeğerliği: eski kod, aynı İngilizce ad ve krediyle tek plan dersine eşlenir', async () => {
  const { planEquivalents, normCourseName } = await import('../../docs/assets/core/prereq-equiv.js');
  assert.equal(normCourseName('  Intr.to  Electronics-LAB '), 'intr to electronics lab');
  // Sentetik katalog: XYZ 222E yeni plandaki ABC 225E ile aynı ders.
  const catalog = {
    'XYZ 222E': { name: 'Elektroniğe Giriş', nameEn: 'Introduction to Electronics', credits: { local: 3 } },
    'XYZ 222': { name: 'Elektroniğe Giriş', nameEn: 'Introduction to Electronics', credits: { local: 3 } },
    'XYZ 300E': { name: 'Devreler', nameEn: 'Circuits', credits: { local: 4 } },
    'XYZ 400E': { name: 'Sinyaller', nameEn: 'Signals', credits: { local: 3 } },
    'XYZ 500E': { name: 'Ölçme', nameEn: '', credits: { local: 2 } },
    'ABC 410E': { name: 'Sistem', nameEn: 'Signals', credits: { local: 3 } },
    'QQQ 999': { name: 'Measurement', credits: {} },
  };
  const plan = [
    { code: 'ABC 225E', name: 'Introduction to Electronics', credits: 3 },
    { code: 'ABC 301E', name: 'Circuits', credits: 3 }, // kredi farklı → eşleşmez
    { code: 'ABC 400E', name: 'Signals', credits: 3 },
    { code: 'ABC 410E', name: 'Signal Systems', credits: 3 }, // katalog adı "Signals" → belirsiz
    { code: 'ABC 500E', name: 'Measurement' }, // kredi bilinmiyor
  ];
  const eq = planEquivalents(['XYZ 222E', 'XYZ 222', 'XYZ 300E', 'XYZ 400E', 'XYZ 500E', 'QQQ 999', 'NOP 101', 'ABC 225E'],
    plan, (c) => catalog[c] || null);
  assert.equal(eq.get('XYZ 222E'), 'ABC 225E');
  assert.equal(eq.get('XYZ 222'), 'ABC 225E');
  assert.equal(eq.has('XYZ 300E'), false, 'kredi uyuşmazlığı');
  assert.equal(eq.has('XYZ 400E'), false, 'birden çok aday');
  assert.equal(eq.has('XYZ 500E'), false, 'İngilizce ad boş, Türkçe ad farklı');
  assert.equal(eq.get('QQQ 999'), 'ABC 500E', 'nameEn yoksa ad; kredi bilinmiyorsa ad yeter');
  assert.equal(eq.has('NOP 101'), false, 'katalogda yok');
  assert.equal(eq.has('ABC 225E'), false, 'zaten planda');
});

test('önşart eşdeğerliği: plandaki eşdeğerden geçilen not eski kodlu önşartı sağlar', () => {
  const tree = parseReq('XYZ 262E MIN. DD Veya XYZ 222E MIN. DD');
  const best = new Map([['ABC 225E', 'CC']]);
  assert.equal(reqSatisfied(tree, best), false);
  const withEq = new Map(best);
  withEq.set('XYZ 222E', best.get('ABC 225E'));
  assert.equal(reqSatisfied(tree, withEq), true);
});
