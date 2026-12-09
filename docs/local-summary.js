// AI 없이 휴대폰 안에서 바로 하는 '기본 정리'.
// 녹취록에서 찬송 번호, 성경 본문, 기도제목, 가정 상황에 해당하는 문장을 찾아 항목별로 나눕니다.
// 인터넷도, API 키도 필요 없지만 문장을 새로 쓰지는 않으므로 결과를 조금 다듬어 쓰시면 좋습니다.

const BOOKS = [
  '창세기', '출애굽기', '레위기', '민수기', '신명기', '여호수아', '사사기', '룻기', '사무엘상', '사무엘하',
  '열왕기상', '열왕기하', '역대상', '역대하', '에스라', '느헤미야', '에스더', '욥기', '시편', '잠언',
  '전도서', '아가', '이사야', '예레미야애가', '예레미야', '에스겔', '다니엘', '호세아', '요엘', '아모스',
  '오바댜', '요나', '미가', '나훔', '하박국', '스바냐', '학개', '스가랴', '말라기',
  '마태복음', '마가복음', '누가복음', '요한복음', '사도행전', '로마서', '고린도전서', '고린도후서',
  '갈라디아서', '에베소서', '빌립보서', '골로새서', '데살로니가전서', '데살로니가후서', '디모데전서',
  '디모데후서', '디도서', '빌레몬서', '히브리서', '야고보서', '베드로전서', '베드로후서',
  '요한일서', '요한이서', '요한삼서', '요한1서', '요한2서', '요한3서', '유다서', '요한계시록', '계시록',
];
// 긴 이름부터 찾아야 '요한복음'이 '요한'으로 잘리지 않습니다.
const BOOK_RE = BOOKS.slice().sort((a, b) => b.length - a.length).join('|');
const SCRIPTURE_RE = new RegExp(
  `(${BOOK_RE})\\s*(\\d{1,3})\\s*(?:장|편|:)\\s*(?:(\\d{1,3})\\s*(?:절)?\\s*(?:[-~에서부터]+\\s*(\\d{1,3})\\s*절?)?)?`, 'g');
const HYMN_RE = /(\d{1,3})\s*장/g;

// 한 문장이 여러 항목에 해당하면 위에 있는 항목에 넣습니다.
const CATEGORIES = {
  members: ['남편', '아내', '아들', '딸', '자녀', '아이', '손주', '손자', '손녀', '어머니', '아버지', '어머님', '아버님',
    '부모', '며느리', '사위', '형제', '자매', '시어머니', '시아버지', '장모', '장인', '결혼', '식구', '가족'],
};
const CATEGORY_ORDER = ['health', 'work_school', 'faith', 'needs', 'members'];
Object.assign(CATEGORIES, {
  health: ['수술', '병원', '아프', '아파', '통증', '치료', '입원', '퇴원', '약을', '약 ', '검사', '암', '건강', '허리',
    '무릎', '혈압', '당뇨', '재활', '항암', '진단', '몸이', '잠을', '불면', '우울'],
  work_school: ['회사', '직장', '출근', '사업', '가게', '장사', '취업', '퇴사', '이직', '은퇴', '학교', '공부', '시험',
    '수능', '대학', '입시', '학원', '졸업', '입학', '군대', '월급', '일자리'],
  faith: ['예배', '교회', '주일', '큐티', '신앙', '봉사', '구역', '셀모임', '목장', '성경', '새벽기도', '찬양대', '헌금', '세례'],
  needs: ['힘들', '힘드', '어렵', '어려', '걱정', '외로', '경제', '빚', '대출', '이사를', '이사 가', '이사했', '도움', '필요', '고민', '불안', '두렵', '속상'],
});
const ASKING_RE = /있으시면|있으세요|있으신가요|말씀해\s*주|나눠\s*주/; // 인도자가 묻는 말
const PRAYER_REQUEST_RE = /기도\s*(?:제목|부탁|해\s*주|해주|해\s*달|좀)|위해(?:서)?\s*기도|기도가\s*필요|기도\s*해\s*주세요/;
const PRAYED_RE = /(?:하나님|주님|아버지|예수님)[^]*?(?:옵소서|주시옵|주옵|원합니다|드립니다|기도합니다|감사합니다)|(?:옵소서|주시옵소서)/;
const FOLLOW_UP_RE = /다음\s*(?:주|달|번|에)|다시\s*(?:오|찾아|방문|연락)|연락\s*(?:드리|주세요|할게)|전화\s*(?:드리|할게|주세요)|챙겨|심방\s*(?:오|가)|병원\s*(?:같이|동행)|모시고/;
const SCRIPTURE_TALK_RE = /말씀|본문|읽겠|읽어|하셨습니다|하신\s*말씀|약속/;

const MAX_LEN = 90;
const clip = (s) => (s.length > MAX_LEN ? s.slice(0, MAX_LEN - 1) + '…' : s);
const uniq = (arr) => [...new Set(arr)];

// 음성 인식 결과는 마침표가 없는 경우가 많아 '~요', '~니다' 같은 말끝으로도 문장을 나눕니다.
export function splitSentences(text) {
  return text
    .replace(/\[[^\]]*녹음[^\]]*\]/g, '\n') // [오전 10:30 녹음 시작] 같은 표시 제거
    .split(/\n+|(?<=[.?!。])\s+|(?<=(?:요|니다|죠|까|네|세요))\s+(?=\S{2,})/)
    .map((s) => s.replace(/^[\s\-–·•]*(?:[가-힣]{1,6}\s*:\s*)?/, '') // "목사님:" 같은 화자 표시 제거
      .replace(/^(?:그리고|그래서|그런데|그리고요|또|근데)\s+/, '').trim())
    .filter((s) => s.length >= 4);
}

export function localSummarize(visit) {
  const transcript = visit.transcript || '';
  const sentences = splitSentences(transcript);

  // 성경 본문
  const refs = [];
  for (const m of transcript.matchAll(SCRIPTURE_RE)) {
    const [, book, ch, v1, v2] = m;
    refs.push(`${book} ${ch}${v1 ? ':' + v1 : ''}${v2 ? '-' + v2 : ''}`);
  }
  const references = uniq(refs);

  // 찬송 (성경 장 번호와 헷갈리지 않도록 성경 이름 바로 뒤의 'N장'은 뺍니다)
  const hymns = [];
  for (const s of sentences) {
    const scriptureSpans = [...s.matchAll(SCRIPTURE_RE)].map((m) => [m.index, m.index + m[0].length]);
    for (const m of s.matchAll(HYMN_RE)) {
      if (scriptureSpans.some(([a, b]) => m.index >= a && m.index < b)) continue;
      const n = Number(m[1]);
      const hymnContext = /찬송|찬양|부르|불러|부릅/.test(s);
      if (n >= 1 && n <= 645 && (hymnContext || !references.length)) hymns.push(`${n}장`);
    }
  }

  // 문장마다 가장 알맞은 항목 하나에만 넣습니다.
  const isScripture = (x) => new RegExp(SCRIPTURE_RE.source).test(x) || /찬송|찬양/.test(x);
  const buckets = { prayed: [], prayerRequests: [], followUp: [], scriptureTalk: [],
    ...Object.fromEntries(CATEGORY_ORDER.map((k) => [k, []])) };
  for (const s of uniq(sentences)) {
    if (PRAYED_RE.test(s)) buckets.prayed.push(s);
    else if (PRAYER_REQUEST_RE.test(s) && !ASKING_RE.test(s)) buckets.prayerRequests.push(s);
    else if (ASKING_RE.test(s)) continue;
    else if (FOLLOW_UP_RE.test(s)) buckets.followUp.push(s);
    else if (isScripture(s) || (references.length && SCRIPTURE_TALK_RE.test(s))) {
      if (SCRIPTURE_TALK_RE.test(s)) buckets.scriptureTalk.push(s);
    } else {
      const cat = CATEGORY_ORDER.find((k) => CATEGORIES[k].some((w) => s.includes(w)));
      if (cat) buckets[cat].push(s);
    }
  }
  const take = (arr, n) => arr.slice(0, n).map(clip);
  const prayerRequests = take(buckets.prayerRequests, 6);
  const prayed = take(buckets.prayed, 4);
  const scriptureTalk = take(buckets.scriptureTalk, 3);
  const followUp = take(buckets.followUp, 4);
  const household = Object.fromEntries(CATEGORY_ORDER.map((k) => [k, take(buckets[k], 4)]));

  const lines = (arr) => arr.map((s) => `• ${s}`).join('\n');
  const labeled = [
    ['가족', household.members], ['건강', household.health], ['직장·학업', household.work_school],
    ['신앙', household.faith], ['어려움·필요', household.needs],
  ].filter(([, arr]) => arr.length)
    .map(([label, arr]) => `[${label}]\n${lines(arr)}`).join('\n');

  const oneLineParts = [visit.family ? `${visit.family} 심방` : '심방'];
  if (hymns.length) oneLineParts.push(`찬송 ${uniq(hymns).join(', ')}`);
  if (references.length) oneLineParts.push(`말씀 ${references[0]}`);
  if (prayerRequests.length) oneLineParts.push(`기도제목 ${prayerRequests.length}가지`);

  return {
    oneLine: oneLineParts.join(' · '),
    household: labeled,
    prayerRequests: lines(prayerRequests),
    hymns: lines(uniq(hymns)),
    scripture: [references.join(', '), lines(scriptureTalk)].filter(Boolean).join('\n'),
    prayer: lines(prayed),
    followUp: lines(followUp),
  };
}
