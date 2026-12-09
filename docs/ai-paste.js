// ChatGPT, Claude, Gemini 등 AI 앱에서 받은 정리 답변을 앱의 각 칸으로 나눕니다.
// "1. 찬송", "## 말씀·설교", "**기도제목**", "■ 가정 상황:" 같은 제목 줄을 찾아 그 아래 내용을 해당 칸에 넣습니다.

// 위에서부터 차례로 확인합니다 ('기도제목'을 '기도'보다 먼저, '한 줄 요약'을 다른 것보다 먼저).
const HEADINGS = [
  ['oneLine', /^(한\s*줄\s*요약|한줄\s*요약|요약)/],
  ['hymns', /^(찬송가?|찬양)/],
  ['scripture', /^(말씀|설교|본문|성경)/],
  ['prayerRequests', /^(기도\s*제목|기도\s*요청)/],
  ['household', /^(가정\s*(의\s*)?상황|가정\s*형편|가족\s*상황|근황)/],
  ['prayer', /^(기도|중보\s*기도|드린\s*기도)/],
  ['followUp', /^(후속|돌봄|다음\s*심방|참고할\s*점|참고\s*사항|목회\s*참고|향후)/],
];

// 제목 줄 앞뒤의 꾸밈(번호, #, **, ■, 이모지, 괄호 설명)을 걷어 냅니다.
function headingText(line) {
  return line
    .replace(/^[\s#>*_■□▶●○◆◇\-–—•·]+/, '')
    .replace(/^(\d{1,2}|[①-⑩]|[가-하])\s*[.)．、]\s*/, '')
    .replace(/^[\s*_]+/, '')
    .replace(/^[\p{Extended_Pictographic}️\s]+/u, '')
    .trim();
}

function matchHeading(line) {
  const text = headingText(line);
  if (!text || text.length > 40) return null;
  for (const [key, re] of HEADINGS) {
    const m = re.exec(text);
    if (!m) continue;
    const after = text.slice(m[0].length);
    // "기도제목: 남편 건강" 처럼 같은 줄에 내용이 붙은 경우
    const colon = /^[^:：]{0,15}[:：]\s*(.*)$/.exec(after);
    if (colon) return { key, rest: colon[1].replace(/^[*_\s]+|[*_\s]+$/g, '').trim(), label: text };
    // "**기도제목**", "말씀 (본문과 요지)", "말씀·설교" 처럼 제목만 있는 줄
    const tail = after.replace(/[*_]/g, '').trim();
    if (!tail || /^\([^)]*\)$/.test(tail) || /^[·/,&및]/.test(tail)
        || (tail.length <= 12 && !/(요|다|까|죠|[.?!])$/.test(tail))) { // "후속 돌봄", "다음 심방 때 참고할 점"
      return { key, rest: '' };
    }
    // 그 밖(예: "기도해 주세요")은 제목이 아닌 문장입니다.
  }
  return null;
}

const cleanLine = (line) => line
  .replace(/\*\*(.+?)\*\*/g, '$1')
  .replace(/^\s*[-*+]\s+/, '• ')
  .replace(/^\s*#+\s*/, '')
  .trimEnd();

export function parseAiAnswer(text) {
  const out = {};
  let key = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    if (/^\s*(---+|\*\*\*+)\s*$/.test(raw)) continue;
    const h = matchHeading(raw);
    // 같은 칸 안의 "본문: 이사야 40:31" 같은 줄은 제목이 아니라 내용으로 둡니다.
    if (h && h.key === key && h.rest) { out[key].push(cleanLine(raw).replace(/\*/g, '')); continue; }
    if (h) {
      key = h.key;
      out[key] = out[key] || [];
      if (h.rest) out[key].push(h.rest);
      continue;
    }
    if (key) out[key].push(cleanLine(raw));
  }
  const result = {};
  for (const [k, lines] of Object.entries(out)) {
    const v = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (v) result[k] = result[k] ? `${result[k]}\n${v}` : v;
  }
  return result;
}
