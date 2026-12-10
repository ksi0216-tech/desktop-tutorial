// 가정축복기도 신청서(한글 HWPX) 만들기
// 교회 양식(docs/card/)의 빈칸에 값을 채워 넣고, 한 쪽에 2장씩 이어 붙여 .hwpx 파일로 묶습니다.
// 인터넷·서버 없이 휴대폰 안에서 만들어집니다.

const BASE = new URL('./card/', import.meta.url);
export const FAMILY_ROWS = 7;
export const PRAYER_ROWS = 6;

let cache;
async function loadTemplate() {
  if (cache) return cache;
  const get = async (p) => {
    const r = await fetch(new URL(p, BASE));
    if (!r.ok) throw new Error('신청서 양식을 불러오지 못했습니다. 인터넷 연결 후 한 번 다시 시도해 주세요.');
    return r;
  };
  const manifest = await (await get('manifest.json')).json();
  const [head, first, rest, tail] = await Promise.all(
    ['section-head.xml', 'page-first.xml', 'page-rest.xml', 'section-tail.xml'].map(async (p) => (await get(p)).text()));
  const parts = await Promise.all(manifest.entries.map(async (e) =>
    (e.section ? null : new Uint8Array(await (await get(e.path)).arrayBuffer()))));
  cache = { manifest, head, first, rest, tail, parts };
  return cache;
}

const xmlEscape = (s) => String(s ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/\s*\n\s*/g, ' ')
  .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  .trim();

function cardValues(c = {}) {
  const v = { A: c.applicant, PH: c.phone, D: c.district, C: c.cell };
  for (let i = 0; i < FAMILY_ROWS; i++) {
    v['R' + (i + 1)] = c.family?.[i]?.rel;
    v['N' + (i + 1)] = c.family?.[i]?.name;
  }
  for (let i = 0; i < PRAYER_ROWS; i++) v['P' + (i + 1)] = c.prayers?.[i];
  return v;
}

function fillPage(xml, pair, pageIndex) {
  const vals = pair.map(cardValues);
  return xml
    .replace(/\{\{([01])\.(\w+)\}\}/g, (_, k, f) => xmlEscape(vals[k]?.[f]))
    .replace(/\{\{ID([01])\}\}/g, (_, k) => String(1900000000 + pageIndex * 2 + Number(k)));
}

/** cards: [{ applicant, phone, district, cell, family:[{rel,name}], prayers:[...] }] → Blob(.hwpx) */
export async function buildCardHwpx(cards) {
  if (!cards.length) throw new Error('신청서에 넣을 가정이 없습니다.');
  const t = await loadTemplate();
  let body = '';
  for (let i = 0; i < cards.length; i += 2) {
    const pair = [cards[i], cards[i + 1]];
    body += fillPage(i === 0 ? t.first : t.rest, pair, i / 2);
  }
  const section = new TextEncoder().encode(t.head + body + t.tail);
  const files = t.manifest.entries.map((e, i) => ({ name: e.name, data: e.section ? section : t.parts[i] }));
  return new Blob([await zip(files)], { type: 'application/hwp+zip' });
}

// ---------- ZIP 만들기 (mimetype은 맨 앞, 압축 없이) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

async function deflateRaw(data) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }
}

async function zip(files) {
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    // 그림·mimetype은 그대로, 글(XML)은 압축합니다.
    const compressible = f.name !== 'mimetype' && !/\.(jpe?g|png|gif)$/i.test(f.name);
    let method = 0;
    let out = f.data;
    if (compressible) {
      const d = await deflateRaw(f.data);
      if (d && d.length < f.data.length) { method = 8; out = d; }
    }
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // 파일 이름 UTF-8
    local.setUint16(8, method, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, out.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, out);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, method, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, out.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + out.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)]);
}

// ---------- 심방 기록 → 신청서 값 ----------
/** 심방 기록의 '기도제목' 글을 신청서 6줄로 나눕니다. */
export function prayersFromText(text = '') {
  return text.split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-•·*▪◦●○■□]|\d+[.)]|[①-⑩])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, PRAYER_ROWS);
}

/** "김OO 집사 가정" → "김OO" 처럼 신청자 이름 후보를 만듭니다. */
export function applicantFromFamily(family = '') {
  return family.replace(/\s*(가정|댁|님)\s*$/, '').replace(/\s+(성도|집사|권사|장로|안수집사|청년|목사|전도사)$/, '').trim();
}

export function hasCardContent(c) {
  if (!c) return false;
  return !!(c.applicant?.trim() || c.prayers?.some((p) => p?.trim()) || c.family?.some((f) => f?.name?.trim()));
}
