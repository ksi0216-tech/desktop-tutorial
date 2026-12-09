import { db } from './db.js';
import { summarize, summaryToSections, buildCopyPrompt } from './summarize.js';

const $ = (id) => document.getElementById(id);
const SECTION_KEYS = ['oneLine', 'household', 'prayerRequests', 'hymns', 'scripture', 'prayer', 'followUp'];
const SECTION_LABELS = {
  oneLine: '한 줄 요약', household: '🏠 가정 상황', prayerRequests: '🙏 기도제목', hymns: '🎵 찬송',
  scripture: '📖 말씀', prayer: '🕊 기도', followUp: '📌 후속 돌봄',
};
const VISIT_FIELDS = ['family', 'date', 'place', 'visitors', 'memo', 'transcript'];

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
};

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
    .filter((v) => !q || [v.family, v.place, v.transcript, ...Object.values(v.sections || {})]
      .join(' ').toLowerCase().includes(q));

  $('emptyMsg').hidden = visits.length > 0 || !!q;
  $('visitList').innerHTML = visits.map((v) => `
    <li data-id="${escapeHtml(v.id)}">
      <div class="name">${escapeHtml(v.family || '(이름 없음)')}${v.sections?.prayerRequests ? '<span class="badge">정리됨</span>' : ''}</div>
      <div class="meta">${escapeHtml(v.date || '')}${v.place ? ' · ' + escapeHtml(v.place) : ''}</div>
      ${v.sections?.oneLine ? `<div class="sum">${escapeHtml(v.sections.oneLine)}</div>` : ''}
    </li>`).join('');
}

// ---------- 심방 기록 ----------
async function openVisit(visit) {
  current = visit;
  $('title').textContent = visit.family || '새 심방';
  for (const f of VISIT_FIELDS) $('f-' + f).value = visit[f] || '';
  for (const k of SECTION_KEYS) $('s-' + k).value = visit.sections?.[k] || '';
  $('summaryStatus').textContent = '';
  $('interim').textContent = '';
  $('recTime').textContent = '00:00';
  $('recStatus').textContent = '버튼을 누르면 녹음과 받아쓰기가 시작됩니다.';

  const audio = await db.getAudio(visit.id);
  showAudio(audio ? audio.blob : null);
  $('view-visit').hidden = false;
}

function showAudio(blob) {
  const player = $('player');
  if (player.src) URL.revokeObjectURL(player.src);
  if (blob) {
    player.src = URL.createObjectURL(blob);
    player.hidden = false;
    $('downloadAudioBtn').hidden = false;
  } else {
    player.removeAttribute('src');
    player.hidden = true;
    $('downloadAudioBtn').hidden = true;
  }
}

async function newVisit() {
  const visit = { id: newId(), date: today(), createdAt: Date.now(), updatedAt: Date.now(), sections: {} };
  await db.putVisit(visit);
  location.hash = '#/visit/' + visit.id;
}

function buildReport() {
  const v = current;
  const head = [`[심방 기록] ${v.family || ''}`, `날짜: ${v.date || ''}${v.place ? ' / 장소: ' + v.place : ''}`];
  if (v.visitors) head.push(`심방자: ${v.visitors}`);
  const body = SECTION_KEYS
    .filter((k) => v.sections?.[k]?.trim())
    .map((k) => `\n■ ${SECTION_LABELS[k]}\n${v.sections[k].trim()}`);
  return head.join('\n') + '\n' + body.join('\n');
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
    const hasOldAudio = !$('player').hidden;
    if (useAudio && hasOldAudio && !confirm('이미 저장된 녹음이 있습니다. 새로 녹음하면 이전 음성 파일은 바뀝니다. (녹취록은 이어서 적힙니다) 계속할까요?')) return;

    try {
      if (useAudio) {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        this.mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac']
          .find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
        this.media = new MediaRecorder(this.stream, this.mime ? { mimeType: this.mime } : undefined);
        this.chunks = [];
        this.media.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
        this.media.onstop = () => this.saveAudio();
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
    if (!$('f-transcript').value.trim()) appendTranscript(`[${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 녹음 시작]`);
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

  async stop() {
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
    $('recStatus').textContent = '녹음이 끝났습니다. 녹취록을 확인한 뒤 "AI로 자동 정리"를 눌러 주세요.';
    await saveCurrent();
  },

  async saveAudio() {
    if (!this.chunks.length || !current) return;
    const type = this.media?.mimeType || this.mime || 'audio/webm';
    const blob = new Blob(this.chunks, { type });
    await db.putAudio(current.id, blob, type);
    showAudio(blob);
    this.media = null;
    this.stream = null;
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
$('f-family').addEventListener('input', () => { $('title').textContent = $('f-family').value || '새 심방'; });

$('recBtn').onclick = () => (recorder.active ? recorder.stop() : recorder.start());

$('downloadAudioBtn').onclick = async () => {
  const a = await db.getAudio(current.id);
  if (!a) return;
  const ext = a.mime.includes('mp4') || a.mime.includes('aac') ? 'm4a' : 'webm';
  const file = new File([a.blob], `심방_${current.family || ''}_${current.date || ''}.${ext}`, { type: a.mime });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch { /* 취소 시 아래로 */ }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};

$('summarizeBtn').onclick = async () => {
  if (recorder.active) await recorder.stop();
  await saveCurrent();
  const hasSummary = SECTION_KEYS.some((k) => current.sections?.[k]?.trim());
  if (hasSummary && !confirm('이미 정리된 내용이 있습니다. 새로 정리하면 지금 내용이 바뀝니다. 계속할까요?')) return;

  const btn = $('summarizeBtn');
  btn.disabled = true;
  $('summaryStatus').textContent = 'AI가 정리하고 있습니다… (보통 20초~1분)';
  try {
    const result = await summarize(current, { apiKey: settings.apiKey, model: settings.model });
    const sections = summaryToSections(result);
    for (const k of SECTION_KEYS) $('s-' + k).value = sections[k] || '';
    current.summaryRaw = result;
    current.summarizedAt = Date.now();
    await saveCurrent();
    $('summaryStatus').textContent = '정리가 끝났습니다. 아래 내용을 확인하고 필요하면 고쳐 주세요.';
    $('summaryCard').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    console.error(err);
    $('summaryStatus').textContent = err.message || String(err);
    if (!settings.apiKey) setTimeout(() => { location.hash = '#/settings'; }, 1200);
  } finally {
    btn.disabled = false;
  }
};

async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); }
  catch { prompt('아래 내용을 길게 눌러 복사해 주세요.', text); }
}

$('copyPromptBtn').onclick = async () => {
  await saveCurrent();
  await copyText(buildCopyPrompt(current), '복사했습니다. Claude 앱에 붙여넣어 정리를 요청하세요.');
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

$('exportBtn').onclick = async () => {
  const visits = await db.listVisits();
  const blob = new Blob([JSON.stringify({ app: 'simbang-note', version: 1, exportedAt: new Date().toISOString(), visits }, null, 2)], { type: 'application/json' });
  const file = new File([blob], `심방노트_백업_${today()}.json`, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch { /* 취소 시 다운로드 */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('importBtn').onclick = () => $('importFile').click();
$('importFile').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.visits)) throw new Error('형식 오류');
    for (const v of data.visits) if (v && v.id) await db.putVisit(v);
    toast(`${data.visits.length}건의 기록을 불러왔습니다.`);
  } catch {
    toast('백업 파일을 읽을 수 없습니다.');
  }
  e.target.value = '';
};

// 앱을 백그라운드로 보낼 때도 저장
document.addEventListener('visibilitychange', () => { if (document.hidden) saveCurrent(); });
window.addEventListener('hashchange', route);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
route();
