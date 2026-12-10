import { db } from './db.js';
import { summarize, summaryToSections, buildCopyPrompt, formatDate } from './summarize.js';
import { localSummarize } from './local-summary.js';
import { parseAiAnswer } from './ai-paste.js';
import { buildCardHwpx, prayersFromText, applicantFromFamily, hasCardContent, FAMILY_ROWS, PRAYER_ROWS } from './card-hwpx.js';

const $ = (id) => document.getElementById(id);
// 찬송과 말씀(설교)을 맨 위에 둡니다.
const SECTION_KEYS = ['hymns', 'scripture', 'oneLine', 'household', 'prayerRequests', 'prayer', 'followUp'];
const SECTION_LABELS = {
  oneLine: '한 줄 요약', household: '🏠 가정 상황', prayerRequests: '🙏 기도제목', hymns: '🎵 찬송',
  scripture: '📖 말씀 본문', prayer: '🕊 기도', followUp: '📌 후속 돌봄',
};
// 찬송과 말씀은 심방 전에 미리 적어 둘 수 있어, 자동 정리가 직접 쓴 내용을 지우지 않습니다.
const PRE_FILLABLE = ['hymns', 'scripture'];
function fillSections(sections) {
  for (const k of SECTION_KEYS) {
    const el = $('s-' + k);
    if (PRE_FILLABLE.includes(k) && el.value.trim()) continue;
    el.value = sections[k] || '';
  }
}
const VISIT_FIELDS = ['family', 'date', 'district', 'cell', 'place', 'visitors', 'memo', 'transcript'];

// ---------- 설정 ----------
const settings = {
  get apiKey() { return localStorage.getItem('apiKey') || ''; },
  set apiKey(v) { localStorage.setItem('apiKey', v.trim()); },
  get model() { return localStorage.getItem('model') || 'claude-opus-5-5'; },
  set model(v) { localStorage.setItem('model', v); },
  get speech() { return localStorage.getItem('optSpeech') !== '0'; },
  set speech(v) { localStorage.setItem('optSpeech', v ? '1' : '0'); },
  get audio() { return localStorage.getItem('optAudio') !== '0'; },
  set audio(v) { localStorage.setItem('optAudio', v ? '1' : '0'); },
  get backupAudio() { return localStorage.getItem('optBackupAudio') !== '0'; },
  set backupAudio(v) { localStorage.setItem('optBackupAudio', v ? '1' : '0'); },
  get lastBackupAt() { return Number(localStorage.getItem('lastBackupAt') || 0); },
  set lastBackupAt(v) { localStorage.setItem('lastBackupAt', String(v)); },
  get backupSnoozeUntil() { return Number(localStorage.getItem('backupSnoozeUntil') || 0); },
  set backupSnoozeUntil(v) { localStorage.setItem('backupSnoozeUntil', String(v)); },
};

const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const DAY = 24 * 60 * 60 * 1000;

// ---------- 공통 ----------
function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD (현지 시간)
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let current = null; // 지금 열려 있는 심방 기록
let saveTimer;

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveCurrent, 600);
}
async function saveCurrent() {
  if (!current) return;
  clearTimeout(saveTimer);
  for (const f of VISIT_FIELDS) current[f] = $('f-' + f).value;
  current.sections = Object.fromEntries(SECTION_KEYS.map((k) => [k, $('s-' + k).value]));
  current.card = readCard();
  current.updatedAt = Date.now();
  await db.putVisit(current);
}

// ---------- 화면 전환 ----------
async function route() {
  if (recorder.active) {
    toast('녹음 중에는 화면을 바꿀 수 없습니다. 먼저 녹음을 멈춰 주세요.');
    history.replaceState(null, '', '#/visit/' + current.id);
    return;
  }
  await saveCurrent();
  const hash = location.hash || '#/';
  for (const v of document.querySelectorAll('.view')) v.hidden = true;
  $('backBtn').hidden = hash === '#/';
  $('settingsBtn').hidden = hash === '#/settings';

  if (hash.startsWith('#/visit/')) {
    const visit = await db.getVisit(hash.slice(8));
    if (!visit) { location.hash = '#/'; return; }
    await openVisit(visit);
  } else if (hash === '#/settings') {
    current = null;
    $('title').textContent = '설정';
    $('apiKey').value = settings.apiKey;
    $('model').value = settings.model;
    $('optSpeech').checked = settings.speech;
    $('optAudio').checked = settings.audio;
    $('optBackupAudio').checked = settings.backupAudio;
    $('lastBackupInfo').textContent = settings.lastBackupAt
      ? `마지막 백업: ${new Date(settings.lastBackupAt).toLocaleDateString('ko-KR')}`
      : '아직 백업한 적이 없습니다.';
    $('view-settings').hidden = false;
  } else {
    current = null;
    $('title').textContent = '심방 노트';
    $('view-list').hidden = false;
    await renderList();
  }
  window.scrollTo(0, 0);
}

// ---------- 목록 ----------
async function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const visits = (await db.listVisits())
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt)
    .filter((v) => !q || [v.family, v.district, v.cell, v.place, v.transcript, ...Object.values(v.sections || {})]
      .join(' ').toLowerCase().includes(q));

  $('emptyMsg').hidden = visits.length > 0 || !!q;
  await renderBanners();
  $('visitList').innerHTML = visits.map((v) => `
    <li data-id="${escapeHtml(v.id)}">
      <div class="name">${escapeHtml(v.family || '(이름 없음)')}${v.sections?.prayerRequests ? '<span class="badge">정리됨</span>' : ''}</div>
      <div class="meta">${escapeHtml(formatDate(v.date))}${v.district || v.cell ? ' · ' + escapeHtml([v.district, v.cell].filter(Boolean).join(' ')) : ''}${v.place ? ' · ' + escapeHtml(v.place) : ''}</div>
      ${v.sections?.oneLine ? `<div class="sum">${escapeHtml(v.sections.oneLine)}</div>` : ''}
    </li>`).join('');
}

async function renderBanners() {
  $('installBanner').hidden = !(isIOS && !isStandalone && !localStorage.getItem('installDismissed'));

  const all = await db.listVisits();
  const last = settings.lastBackupAt;
  const changedSince = all.some((v) => (v.updatedAt || 0) > last);
  const due = all.length > 0 && changedSince && (!last || Date.now() - last > 14 * DAY) && Date.now() > settings.backupSnoozeUntil;
  $('backupBanner').hidden = !due;
  if (due) {
    $('backupMsg').textContent = last
      ? `마지막 백업 후 ${Math.floor((Date.now() - last) / DAY)}일이 지났습니다`
      : `심방 기록 ${all.length}건이 아직 백업되지 않았습니다`;
  }
}

// ---------- 심방 기록 ----------
async function openVisit(visit) {
  current = visit;
  $('title').textContent = visit.family || '새 심방';
  for (const f of VISIT_FIELDS) $('f-' + f).value = visit[f] || '';
  $('dateLabel').textContent = formatDate(visit.date, true);
  for (const k of SECTION_KEYS) $('s-' + k).value = visit.sections?.[k] || '';
  writeCard(visit.card);
  fillDatalists();
  $('summaryStatus').textContent = '';
  $('interim').textContent = '';
  $('recTime').textContent = '00:00';
  $('recStatus').textContent = '버튼을 누르면 녹음과 받아쓰기가 시작됩니다.';

  showAudio(await db.getSegments(visit.id));
  $('view-visit').hidden = false;
}

let audioUrls = [];
function showAudio(segments) {
  audioUrls.forEach((u) => URL.revokeObjectURL(u));
  audioUrls = segments.map((seg) => URL.createObjectURL(seg.blob));
  $('audioList').innerHTML = segments.map((seg, i) => `
    <div class="seg">
      <div class="seg-label">녹음 ${i + 1}${seg.createdAt ? ' · ' + new Date(seg.createdAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : ''}</div>
      <audio controls preload="metadata" src="${audioUrls[i]}"></audio>
    </div>`).join('');
  $('downloadAudioBtn').hidden = segments.length === 0;
}

const extFor = (mime = '') => (mime.includes('mp4') || mime.includes('aac') ? 'm4a' : 'webm');

async function newVisit() {
  const visit = { id: newId(), date: today(), createdAt: Date.now(), updatedAt: Date.now(), sections: {} };
  await db.putVisit(visit);
  location.hash = '#/visit/' + visit.id;
}

function buildReport() {
  const v = current;
  const head = [`[심방 기록] ${v.family || ''}`, `날짜: ${formatDate(v.date)}`];
  if (v.district || v.cell) head.push(`교구/구역: ${[v.district, v.cell].filter(Boolean).join(' ')}`);
  if (v.place) head.push(`장소: ${v.place}`);
  if (v.visitors) head.push(`심방자: ${v.visitors}`);
  if (v.memo?.trim()) head.push(`메모: ${v.memo.trim()}`);
  const body = SECTION_KEYS
    .filter((k) => v.sections?.[k]?.trim())
    .map((k) => `\n■ ${SECTION_LABELS[k]}\n${v.sections[k].trim()}`);
  return head.join('\n') + '\n' + body.join('\n');
}

// ---------- 가정축복기도 신청서 ----------
$('c-family').innerHTML = Array.from({ length: FAMILY_ROWS }, (_, i) => `
  <div class="fam-row"><input data-rel="${i}" placeholder="${i === 0 ? '예: 본인' : ''}" aria-label="가족관계 ${i + 1}">
  <input data-name="${i}" aria-label="이름 ${i + 1}"></div>`).join('');
$('c-prayers').innerHTML = Array.from({ length: PRAYER_ROWS }, (_, i) => `
  <div class="prayer-row"><span>${i + 1}.</span><input data-prayer="${i}" aria-label="기도제목 ${i + 1}"></div>`).join('');

function readCard() {
  const q = (sel) => [...document.querySelectorAll(sel)].map((el) => el.value);
  const rels = q('#c-family [data-rel]');
  const names = q('#c-family [data-name]');
  return {
    applicant: $('c-applicant').value,
    phone: $('c-phone').value,
    family: rels.map((rel, i) => ({ rel, name: names[i] })),
    prayers: q('#c-prayers [data-prayer]'),
  };
}
function writeCard(c = {}) {
  $('c-applicant').value = c.applicant || '';
  $('c-phone').value = c.phone || '';
  document.querySelectorAll('#c-family [data-rel]').forEach((el, i) => { el.value = c.family?.[i]?.rel || ''; });
  document.querySelectorAll('#c-family [data-name]').forEach((el, i) => { el.value = c.family?.[i]?.name || ''; });
  document.querySelectorAll('#c-prayers [data-prayer]').forEach((el, i) => { el.value = c.prayers?.[i] || ''; });
  $('cardDetails').open = hasCardContent(c);
}
const cardForFile = (v) => ({ ...(v.card || {}), district: v.district || '', cell: v.cell || '' });
const safeName = (s) => s.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '_');

async function fillDatalists() {
  const all = await db.listVisits();
  const uniq = (k) => [...new Set(all.map((v) => v[k]?.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  $('districtList').innerHTML = uniq('district').map((d) => `<option value="${escapeHtml(d)}">`).join('');
  $('cellList').innerHTML = uniq('cell').map((d) => `<option value="${escapeHtml(d)}">`).join('');
}

async function saveHwpx(cards, name) {
  toast('신청서를 만드는 중입니다…');
  try {
    const blob = await buildCardHwpx(cards);
    const file = new File([blob], safeName(name) + '.hwpx', { type: 'application/hwp+zip' });
    if (await shareOrDownload([file])) toast('신청서 한글파일을 만들었습니다. 아이폰은 "파일에 저장"을 고르세요.', 4000);
  } catch (err) {
    console.error(err);
    toast(err.message || '신청서를 만들지 못했습니다.', 4000);
  }
}

// ---------- 녹음 + 받아쓰기 ----------
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

const recorder = {
  active: false,
  stream: null,
  media: null,
  chunks: [],
  mime: '',
  recog: null,
  startedAt: 0,
  timer: null,
  wakeLock: null,

  async start() {
    const useAudio = settings.audio && 'MediaRecorder' in window;
    const useSpeech = settings.speech && !!SpeechRecognition;
    if (!useAudio && !useSpeech) {
      toast('이 기기에서는 녹음 기능을 쓸 수 없습니다. 설정을 확인하거나 키보드 음성 입력을 이용해 주세요.', 4500);
      return;
    }
    this.visitId = current.id;
    this.segIndex = (await db.getSegments(current.id)).length; // 이전 녹음 뒤에 이어서 저장
    this.segCreatedAt = Date.now();

    try {
      if (useAudio) {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        this.mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac']
          .find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
        this.media = new MediaRecorder(this.stream, this.mime ? { mimeType: this.mime } : undefined);
        this.chunks = [];
        this.media.ondataavailable = (e) => {
          if (!e.data.size) return;
          this.chunks.push(e.data);
          // 몇 초마다 중간 저장: 전화가 오거나 앱이 꺼져도 그때까지의 녹음은 남습니다.
          if (Date.now() - this.lastPartialSave > 5000) { this.lastPartialSave = Date.now(); this.saveAudio(false); }
        };
        this.media.onstop = () => this.saveAudio(true);
        this.lastPartialSave = Date.now();
        this.media.start(1000);
      }
    } catch (err) {
      toast('마이크 사용을 허용해 주세요. (휴대폰 설정 > 브라우저 > 마이크)', 5000);
      console.error(err);
      return;
    }

    this.active = true;
    if (useSpeech) this.startSpeech();
    this.startedAt = Date.now();
    this.timer = setInterval(() => this.tick(), 500);
    $('recBtn').classList.add('recording');
    $('recBtn').textContent = '■';
    $('recBtn').setAttribute('aria-label', '녹음 멈춤');
    $('recStatus').textContent = useSpeech ? '녹음 중 · 받아쓰는 중…' : '녹음 중… (받아쓰기 꺼짐)';
    try { this.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* 지원하지 않는 기기 */ }
    const time = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    appendTranscript(this.segIndex > 0 ? `[${time} 이어서 녹음]` : `[${time} 녹음 시작]`);
  },

  startSpeech() {
    const r = new SpeechRecognition();
    r.lang = 'ko-KR';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) appendTranscript(res[0].transcript.trim());
        else interim += res[0].transcript;
      }
      $('interim').textContent = interim;
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        $('recStatus').textContent = '받아쓰기 권한이 없습니다. 녹음만 진행됩니다.';
        this.recog = null;
      }
    };
    // 휴대폰 받아쓰기는 잠시 조용하면 저절로 멈추므로, 녹음 중에는 다시 켭니다.
    r.onend = () => {
      if (this.active && this.recog === r) {
        setTimeout(() => { try { r.start(); } catch { /* 이미 실행 중 */ } }, 250);
      }
    };
    this.recog = r;
    try { r.start(); } catch (err) { console.error(err); }
  },

  async stop(reason) {
    if (!this.active) return;
    this.active = false;
    clearInterval(this.timer);
    if (this.recog) { const r = this.recog; this.recog = null; try { r.stop(); } catch { /* 무시 */ } }
    if (this.media && this.media.state !== 'inactive') this.media.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
    try { await this.wakeLock?.release(); } catch { /* 무시 */ }
    this.wakeLock = null;
    $('interim').textContent = '';
    $('recBtn').classList.remove('recording');
    $('recBtn').textContent = '●';
    $('recBtn').setAttribute('aria-label', '녹음 시작');
    $('recStatus').textContent = reason === 'interrupted'
      ? '녹음이 중간에 멈췄습니다(전화, 화면 꺼짐 등). 여기까지는 저장되었습니다. ● 버튼을 누르면 이어서 녹음합니다.'
      : '녹음이 끝났습니다.';
    if (navigator.vibrate) navigator.vibrate(200);
    await saveCurrent();
    // 아직 정리된 내용이 없으면 AI 없이 휴대폰 안에서 바로 기본 정리를 해 둡니다.
    if (reason !== 'interrupted' && current && !SECTION_KEYS.some((k) => !PRE_FILLABLE.includes(k) && $('s-' + k).value.trim())
        && splitWords(current.transcript) >= 5) {
      await applyLocalSummary();
      $('recStatus').textContent = '녹음이 끝나 기본 정리를 해 두었습니다. 아래 "심방 정리"를 확인해 주세요.';
    }
  },

  async saveAudio(final) {
    if (!this.chunks.length || !this.visitId) return;
    const type = this.media?.mimeType || this.mime || 'audio/webm';
    const blob = new Blob(this.chunks, { type });
    // 중간 저장과 마지막 저장이 순서대로 실행되도록 줄을 세웁니다.
    this.saveChain = (this.saveChain || Promise.resolve())
      .then(() => db.putSegment(this.visitId, this.segIndex, { blob, mime: type, createdAt: this.segCreatedAt }))
      .catch((err) => console.error(err));
    await this.saveChain;
    if (final) {
      if (current && current.id === this.visitId) showAudio(await db.getSegments(this.visitId));
      this.media = null;
      this.stream = null;
    }
  },

  tick() {
    const s = Math.floor((Date.now() - this.startedAt) / 1000);
    $('recTime').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  },
};

function appendTranscript(text) {
  if (!text) return;
  const ta = $('f-transcript');
  ta.value = ta.value ? ta.value.replace(/\s*$/, '') + '\n' + text : text;
  ta.scrollTop = ta.scrollHeight;
  scheduleSave();
}

// ---------- 이벤트 연결 ----------
$('backBtn').onclick = () => { location.hash = '#/'; };
$('settingsBtn').onclick = () => { location.hash = '#/settings'; };
$('newBtn').onclick = newVisit;
$('search').oninput = renderList;
$('visitList').onclick = (e) => {
  const li = e.target.closest('li[data-id]');
  if (li) location.hash = '#/visit/' + li.dataset.id;
};

for (const f of VISIT_FIELDS) $('f-' + f).addEventListener('input', scheduleSave);
for (const k of SECTION_KEYS) $('s-' + k).addEventListener('input', scheduleSave);
$('cardCard').addEventListener('input', scheduleSave);

$('cardImportBtn').onclick = () => {
  const prayers = prayersFromText($('s-prayerRequests').value);
  if (!prayers.length) { toast('아래 심방 정리의 "기도제목" 칸이 비어 있습니다. 먼저 자동 정리를 하거나 직접 적어 주세요.', 4000); return; }
  const inputs = [...document.querySelectorAll('#c-prayers [data-prayer]')];
  if (inputs.some((el) => el.value.trim()) && !confirm('신청서 기도제목을 심방 기도제목으로 바꿀까요?')) return;
  inputs.forEach((el, i) => { el.value = prayers[i] || ''; });
  if (!$('c-applicant').value.trim()) $('c-applicant').value = applicantFromFamily($('f-family').value);
  scheduleSave();
  toast(`기도제목 ${prayers.length}개를 넣었습니다. 신청서에 맞게 짧게 다듬어 주세요.`, 3500);
};

$('cardHwpxBtn').onclick = async () => {
  await saveCurrent();
  if (!hasCardContent(current.card)) { toast('신청자나 기도제목을 먼저 적어 주세요.'); return; }
  const who = current.card.applicant || current.family || '가정';
  await saveHwpx([cardForFile(current)], `가정축복기도신청서_${who}`);
};

// 목록 화면: 교구·구역별로 신청서 모아 받기
let cardPool = [];
function cardSheetTargets() {
  const d = $('cs-district').value;
  const c = $('cs-cell').value;
  return cardPool.filter((v) => (!d || (v.district || '').trim() === d) && (!c || (v.cell || '').trim() === c));
}
function updateCardSheet() {
  const n = cardSheetTargets().length;
  $('cs-count').textContent = n ? `${n}가정 · ${Math.ceil(n / 2)}쪽` : '조건에 맞는 신청서가 없습니다.';
  $('cs-make').disabled = !n;
}
function fillSelect(sel, values, allLabel) {
  const prev = sel.value;
  sel.innerHTML = `<option value="">${allLabel}</option>` + values.map((v) => `<option>${escapeHtml(v)}</option>`).join('');
  sel.value = values.includes(prev) ? prev : '';
}
$('cardsAllBtn').onclick = async () => {
  const visits = (await db.listVisits()).filter((v) => hasCardContent(v.card))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.updatedAt - a.updatedAt);
  const seen = new Set();
  cardPool = visits.filter((v) => {
    const key = (v.card.applicant || v.family || v.id).trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => [a.district, a.cell, a.card.applicant || a.family].join('|')
    .localeCompare([b.district, b.cell, b.card.applicant || b.family].join('|'), 'ko', { numeric: true }));
  if (!cardPool.length) { toast('아직 신청서를 적은 가정이 없습니다. 심방 기록 아래 "가정축복기도 신청서"에서 적어 주세요.', 4500); return; }
  const uniq = (k) => [...new Set(cardPool.map((v) => (v[k] || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  fillSelect($('cs-district'), uniq('district'), '전체 교구');
  fillSelect($('cs-cell'), uniq('cell'), '전체 구역');
  updateCardSheet();
  $('cardSheet').hidden = false;
};
$('cs-district').onchange = updateCardSheet;
$('cs-cell').onchange = updateCardSheet;
$('cs-cancel').onclick = () => { $('cardSheet').hidden = true; };
$('cs-make').onclick = async () => {
  const targets = cardSheetTargets();
  const label = [$('cs-district').value, $('cs-cell').value].filter(Boolean).join('_') || '전체';
  $('cardSheet').hidden = true;
  await saveHwpx(targets.map(cardForFile), `가정축복기도신청서_${label}_${targets.length}가정`);
};
$('f-family').addEventListener('input', () => { $('title').textContent = $('f-family').value || '새 심방'; });
$('f-date').addEventListener('input', () => { $('dateLabel').textContent = formatDate($('f-date').value, true); });

$('recBtn').onclick = () => (recorder.active ? recorder.stop() : recorder.start());

async function shareOrDownload(files) {
  if (navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return true; }
    catch (err) { if (err.name === 'AbortError') return false; }
  }
  for (const file of files) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  return true;
}

$('downloadAudioBtn').onclick = async () => {
  const segments = await db.getSegments(current.id);
  const base = `심방_${current.family || ''}_${current.date || ''}`.replace(/[\\/:*?"<>|]/g, '');
  const files = segments.map((seg, i) => new File([seg.blob],
    `${base}${segments.length > 1 ? '_' + (i + 1) : ''}.${extFor(seg.mime)}`, { type: seg.mime }));
  if (files.length) await shareOrDownload(files);
};

const splitWords = (t = '') => t.replace(/\[[^\]]*\]/g, '').trim().split(/\s+/).filter(Boolean).length;

async function applyLocalSummary() {
  const sections = localSummarize(current);
  fillSections(sections);
  current.summaryMode = 'local';
  current.summarizedAt = Date.now();
  await saveCurrent();
  $('summaryStatus').textContent = '휴대폰 안에서 기본 정리를 했습니다 (인터넷·AI 없이). 녹취록에서 골라 옮긴 문장이니 필요한 부분을 다듬어 주세요.';
}

$('summarizeBtn').onclick = async () => {
  if (recorder.active) await recorder.stop();
  await saveCurrent();
  if (splitWords(current.transcript) < 5) {
    $('summaryStatus').textContent = '정리할 녹취록이 없습니다. 먼저 녹음하거나 내용을 붙여넣어 주세요.';
    return;
  }
  const hasSummary = SECTION_KEYS.some((k) => !PRE_FILLABLE.includes(k) && current.sections?.[k]?.trim());
  if (hasSummary && !confirm('이미 정리된 내용이 있습니다. 새로 정리하면 지금 내용이 바뀝니다. 계속할까요?')) return;

  // API 키가 없으면 휴대폰 안에서 기본 정리
  if (!settings.apiKey) {
    await applyLocalSummary();
    $('summaryCard').scrollIntoView({ behavior: 'smooth' });
    return;
  }

  const btn = $('summarizeBtn');
  btn.disabled = true;
  $('summaryStatus').textContent = 'AI가 정리하고 있습니다… (보통 20초~1분)';
  try {
    const result = await summarize(current, { apiKey: settings.apiKey, model: settings.model });
    const sections = summaryToSections(result);
    fillSections(sections);
    current.summaryRaw = result;
    current.summaryMode = 'ai';
    current.summarizedAt = Date.now();
    await saveCurrent();
    $('summaryStatus').textContent = '정리가 끝났습니다. 아래 내용을 확인하고 필요하면 고쳐 주세요.';
    $('summaryCard').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    console.error(err);
    $('summaryStatus').textContent = (err.message || String(err)) + ' (API 키를 지우면 AI 없이 기본 정리를 합니다)';
  } finally {
    btn.disabled = false;
  }
};

async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); }
  catch { prompt('아래 내용을 길게 눌러 복사해 주세요.', text); }
}

// ---------- AI 앱으로 보내기 (ChatGPT, Claude, Gemini 등) ----------
let aiText = '';
$('copyPromptBtn').onclick = () => {
  for (const f of VISIT_FIELDS) current[f] = $('f-' + f).value;
  if (!current.transcript.trim()) { toast('먼저 녹음하거나 녹취록을 입력해 주세요.'); return; }
  current.sections = Object.fromEntries(SECTION_KEYS.map((k) => [k, $('s-' + k).value]));
  aiText = buildCopyPrompt(current);
  scheduleSave();
  // 다른 앱의 입력칸에 글을 자동으로 넣어 주는 통로는 휴대폰 '공유 창'뿐이라 바로 엽니다.
  // 공유 창에서 ChatGPT·Claude·Gemini 등을 고르면 글이 담긴 채로 그 앱이 열립니다.
  if (navigator.share) {
    // 공유 창을 먼저 엽니다 (아이폰은 버튼 한 번에 한 가지만 허락하는 경우가 있어 복사는 그 다음에).
    navigator.share({ text: aiText }).catch((err) => { if (err.name !== 'AbortError') $('aiSheet').hidden = false; });
    navigator.clipboard?.writeText(aiText).catch(() => {}); // 혹시 몰라 복사도 해 둡니다
    toast('공유 창에서 AI 앱(ChatGPT·Claude·Gemini)을 고르세요. 목록에 없으면 오른쪽 끝 "더 보기"를 누르세요.', 8000);
    return;
  }
  $('aiSheet').hidden = false;
};

$('aiMoreBtn').onclick = () => {
  for (const f of VISIT_FIELDS) current[f] = $('f-' + f).value;
  if (!current.transcript.trim()) { toast('먼저 녹음하거나 녹취록을 입력해 주세요.'); return; }
  current.sections = Object.fromEntries(SECTION_KEYS.map((k) => [k, $('s-' + k).value]));
  aiText = buildCopyPrompt(current);
  $('aiSheet').hidden = false;
};

const AI_SITES = {
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/', prefill: (t) => `https://chatgpt.com/?q=${encodeURIComponent(t)}` },
  claude: { name: 'Claude', url: 'https://claude.ai/new' },
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/app' },
};

// 아이폰은 버튼을 누른 그 순간에만 공유 창·새 창을 허락하므로 기다리지 않고 바로 엽니다.
$('aiSheet').onclick = (e) => {
  const btn = e.target.closest('[data-ai]');
  if (!btn && e.target !== $('aiSheet')) return;
  $('aiSheet').hidden = true;
  const ai = btn?.dataset.ai || 'cancel';
  if (ai === 'cancel') return;

  if (ai === 'share') {
    if (!navigator.share) { copyThen(null, '공유 창을 쓸 수 없는 기기입니다. 복사했으니 AI 앱에 붙여넣어 주세요.'); return; }
    navigator.share({ text: aiText }).catch((err) => { if (err.name !== 'AbortError') copyThen(null); });
    toast('공유 창에서 ChatGPT, Claude, Gemini 등을 고르세요. 안 보이면 "더 보기"를 누르세요.', 7000);
    return;
  }
  if (ai === 'copy') { copyThen(null, '복사했습니다. 원하시는 AI 앱 입력칸에 붙여넣어 주세요.'); return; }

  const site = AI_SITES[ai];
  // ChatGPT는 주소에 글을 실어 보내면 입력칸에 바로 들어갑니다 (글이 너무 길면 복사로 대신합니다).
  if (site.prefill) {
    const url = site.prefill(aiText);
    if (url.length < 7000) {
      navigator.clipboard?.writeText(aiText).catch(() => {});
      window.open(url, '_blank', 'noopener');
      toast(`${site.name}이 열립니다. 글이 안 들어가 있으면 입력칸에 붙여넣어 주세요.`, 6000);
      return;
    }
  }
  copyThen(site.url, `복사했습니다. ${site.name} 입력칸을 길게 눌러 "붙여넣기" 하세요.`);
};

function copyThen(url, okMsg = '복사했습니다. AI 앱 입력칸에 붙여넣어 주세요.') {
  const open = () => { if (url) window.open(url, '_blank', 'noopener'); };
  if (!navigator.clipboard) {
    prompt('아래 내용을 길게 눌러 복사한 뒤 AI 앱에 붙여넣어 주세요.', aiText);
    open();
    return;
  }
  // 새 창은 지금 바로 열어야 아이폰이 막지 않으므로, 복사와 동시에 엽니다.
  navigator.clipboard.writeText(aiText).then(
    () => toast(okMsg, 6000),
    () => prompt('자동 복사가 되지 않았습니다. 아래 내용을 길게 눌러 복사해 주세요.', aiText),
  );
  open();
}

// ---------- AI 답변 붙여넣기 → 각 칸으로 나누기 ----------
$('pasteAiBtn').onclick = () => {
  $('pasteText').value = '';
  $('pasteSheet').hidden = false;
  // 가능하면 복사해 둔 답변을 바로 불러옵니다 (아이폰은 '붙여넣기' 확인이 한 번 뜰 수 있습니다).
  navigator.clipboard?.readText?.().then((t) => { if (t && !$('pasteText').value) $('pasteText').value = t; }).catch(() => {});
};
$('pasteCancel').onclick = () => { $('pasteSheet').hidden = true; };
$('pasteApply').onclick = async () => {
  const parsed = parseAiAnswer($('pasteText').value);
  const keys = Object.keys(parsed);
  if (!keys.length) {
    toast('항목(찬송, 말씀, 기도제목 등)을 찾지 못했습니다. AI 답변 전체를 붙여넣었는지 확인해 주세요.', 5000);
    return;
  }
  let filled = 0;
  for (const k of keys) {
    if (!SECTION_KEYS.includes(k)) continue;
    if (PRE_FILLABLE.includes(k) && $('s-' + k).value.trim()) continue; // 미리 입력한 찬송·본문은 그대로 둠
    $('s-' + k).value = parsed[k];
    filled++;
  }
  current.summaryMode = 'ai-app';
  current.summarizedAt = Date.now();
  await saveCurrent();
  $('pasteSheet').hidden = true;
  toast(`${filled}개 항목을 채웠습니다. 확인하고 필요하면 고쳐 주세요.`, 4000);
  $('summaryCard').scrollIntoView({ behavior: 'smooth' });
};

// 심방 정리와 녹취록을 텍스트(.txt) 파일 하나로 받습니다.
$('txtBtn').onclick = async () => {
  await saveCurrent();
  const parts = [buildReport().trim()];
  if (current.transcript?.trim()) parts.push(`\n■ 녹취록\n${current.transcript.trim()}`);
  const name = `심방_${current.family || '기록'}_${current.date || today()}`.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '_');
  // 앞의 BOM(\uFEFF)은 컴퓨터 메모장에서도 한글이 깨지지 않게 해 줍니다.
  const file = new File(['\uFEFF' + parts.join('\n') + '\n'], `${name}.txt`, { type: 'text/plain' });
  if (await shareOrDownload([file])) toast('텍스트 파일을 만들었습니다. 아이폰은 "파일에 저장"을 고르세요.');
};

$('shareBtn').onclick = async () => {
  await saveCurrent();
  const text = buildReport();
  if (navigator.share) {
    try { await navigator.share({ title: `심방 기록 - ${current.family || ''}`, text }); return; }
    catch (err) { if (err.name === 'AbortError') return; }
  }
  await copyText(text, '심방 정리를 복사했습니다.');
};

$('deleteBtn').onclick = async () => {
  if (!confirm('이 심방 기록과 녹음을 삭제할까요? 되돌릴 수 없습니다.')) return;
  const id = current.id;
  current = null;
  await db.deleteVisit(id);
  location.hash = '#/';
};

// 설정
$('apiKey').onchange = (e) => { settings.apiKey = e.target.value; toast('API 키를 저장했습니다.'); };
$('model').onchange = (e) => { settings.model = e.target.value; };
$('optSpeech').onchange = (e) => { settings.speech = e.target.checked; };
$('optAudio').onchange = (e) => { settings.audio = e.target.checked; };
$('optBackupAudio').onchange = (e) => { settings.backupAudio = e.target.checked; };

const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

async function exportBackup() {
  toast('백업 파일을 만드는 중입니다…');
  const visits = await db.listVisits();
  const audio = {};
  if (settings.backupAudio) {
    for (const v of visits) {
      const segments = await db.getSegments(v.id);
      if (segments.length) {
        audio[v.id] = await Promise.all(segments.map(async (seg) => ({
          mime: seg.mime, createdAt: seg.createdAt, data: await blobToDataUrl(seg.blob),
        })));
      }
    }
  }
  const json = JSON.stringify({ app: 'simbang-note', version: 2, exportedAt: new Date().toISOString(), visits, audio });
  const file = new File([json], `심방노트_백업_${today()}.json`, { type: 'application/json' });
  if (await shareOrDownload([file])) {
    settings.lastBackupAt = Date.now();
    toast(`백업 완료 (${visits.length}건, ${(file.size / 1048576).toFixed(1)}MB)`);
  }
}

$('exportBtn').onclick = async () => { await exportBackup(); route(); };
$('backupNowBtn').onclick = async () => { await exportBackup(); renderBanners(); };
$('backupLaterBtn').onclick = () => { settings.backupSnoozeUntil = Date.now() + 3 * DAY; renderBanners(); };
$('installDismiss').onclick = () => { localStorage.setItem('installDismissed', '1'); renderBanners(); };

$('importBtn').onclick = () => $('importFile').click();
$('importFile').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.visits)) throw new Error('형식 오류');
    for (const v of data.visits) if (v && v.id) await db.putVisit(v);
    let audioCount = 0;
    for (const [id, segs] of Object.entries(data.audio || {})) {
      const segments = await Promise.all(segs.map(async (s) => ({
        mime: s.mime, createdAt: s.createdAt, blob: await (await fetch(s.data)).blob(),
      })));
      await db.putSegments(id, segments);
      audioCount += segments.length;
    }
    toast(`기록 ${data.visits.length}건${audioCount ? `, 녹음 ${audioCount}개` : ''}를 불러왔습니다.`);
  } catch (err) {
    console.error(err);
    toast('백업 파일을 읽을 수 없습니다.');
  }
  e.target.value = '';
};

// 앱을 백그라운드로 보낼 때도 저장
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    saveCurrent();
    if (recorder.active && recorder.media) recorder.saveAudio(false);
  } else if (recorder.active && isIOS) {
    // 아이폰은 앱이 화면 밖으로 나가면 마이크가 끊기므로, 돌아오면 녹음을 정리해 저장합니다.
    recorder.stop('interrupted');
  }
});
window.addEventListener('pagehide', () => { if (recorder.active) recorder.saveAudio(false); });

// 아이폰이 저장 공간을 정리할 때 이 앱의 기록을 지우지 않도록 요청합니다.
navigator.storage?.persist?.().catch(() => {});
window.addEventListener('hashchange', route);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
route();
