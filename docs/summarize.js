// 녹취록을 Claude에게 보내 심방 내용을 항목별로 정리합니다.
// API 키는 이 휴대폰의 브라우저 저장소에만 보관되고, Anthropic API로만 전송됩니다.

const SDK_URL = 'https://esm.sh/@anthropic-ai/sdk';

export const SYSTEM_PROMPT = `당신은 교회 목회자의 심방 기록을 돕는 비서입니다.
심방 중 녹음된 대화의 녹취록(음성 인식 결과라 오타·끊김이 있을 수 있음)을 읽고, 목회자가 나중에 다시 보고 돌볼 수 있도록 정리합니다.

원칙:
- 녹취록에 실제로 나온 내용만 정리합니다. 추측하거나 지어내지 않습니다. 언급되지 않은 항목은 빈 문자열이나 빈 배열로 둡니다.
- 음성 인식 오류로 보이는 단어는 문맥상 분명할 때만 바로잡습니다 (예: 성경 책 이름, 찬송가 제목).
- 찬송가 번호와 성경 장절은 대화에 나온 대로 적습니다. 번호를 모르면 제목만 적습니다.
- 기도제목은 누구를 위한 것인지(가족 중 누구인지) 함께 적고, 기도할 수 있는 문장으로 간결하게 씁니다.
- 건강, 경제, 가정 문제 등 민감한 내용은 사실 위주로 담담하고 존중하는 말투로 씁니다.
- 위기 상황(자해 위험, 학대, 긴급한 의료 문제 등)이 언급되면 follow_up 맨 앞에 "[긴급]"을 붙여 적습니다.
- 모든 내용은 한국어 존댓말로 씁니다.`;

const str = { type: 'string' };
export const SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['one_line_summary', 'household', 'prayer_requests', 'hymns', 'scripture', 'prayer', 'follow_up', 'pastoral_notes'],
  properties: {
    one_line_summary: { type: 'string', description: '이번 심방을 한 문장으로 요약' },
    household: {
      type: 'object',
      additionalProperties: false,
      required: ['members', 'recent_news', 'health', 'faith', 'work_school', 'needs'],
      properties: {
        members: { type: 'string', description: '가족 구성과 함께한 사람' },
        recent_news: { type: 'string', description: '최근 근황과 일어난 일' },
        health: { type: 'string', description: '건강 상황' },
        faith: { type: 'string', description: '신앙 생활과 교회 생활 상황' },
        work_school: { type: 'string', description: '직장, 사업, 학업 상황' },
        needs: { type: 'string', description: '어려움이나 교회가 도울 수 있는 필요' },
      },
    },
    prayer_requests: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['for_whom', 'request'],
        properties: { for_whom: str, request: str },
      },
    },
    hymns: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['number', 'title'],
        properties: { number: str, title: str },
      },
    },
    scripture: {
      type: 'object',
      additionalProperties: false,
      required: ['reference', 'message'],
      properties: {
        reference: { type: 'string', description: '본문 (예: 시편 23:1-6)' },
        message: { type: 'string', description: '전한 말씀의 요지' },
      },
    },
    prayer: { type: 'string', description: '심방 때 드린 기도의 주요 내용 요약' },
    follow_up: { type: 'array', items: str, description: '후속 돌봄이 필요한 일' },
    pastoral_notes: { type: 'string', description: '다음 심방이나 돌봄 때 참고할 점' },
  },
};

// '2026-12-09' → '2026년 12월 9일 (수)'  (short=true 이면 '(수요일)' 형식만)
export function formatDate(iso, short = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return iso || '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const day = '일월화수목금토'[d.getDay()];
  return short ? `(${day}요일)` : `${Number(m[1])}년 ${Number(m[2])}월 ${Number(m[3])}일 (${day})`;
}

export function buildUserMessage(visit) {
  return `[심방 정보]
가정: ${visit.family || '(미기재)'}
날짜: ${formatDate(visit.date) || '(미기재)'}
장소: ${visit.place || '(미기재)'}
심방자: ${visit.visitors || '(미기재)'}
메모: ${visit.memo || '(없음)'}

[녹취록]
${visit.transcript}`;
}

// ChatGPT·Claude·Gemini 등 AI 앱에 붙여넣어 쓰는 요청문 (API 키가 없을 때)
export function buildCopyPrompt(visit) {
  return `${SYSTEM_PROMPT}

아래 심방 기록을 다음 순서로 정리해 주세요. 맨 위에 가정 이름, 날짜(요일 포함), 장소, 심방자를 적고, 각 항목은 번호와 항목 이름을 제목으로 달아 주세요 (예: "1. 찬송").
1. 찬송 (번호와 제목)
2. 말씀·설교 (본문과 요지)
3. 한 줄 요약
4. 가정 상황 (가족 구성 / 근황 / 건강 / 신앙 / 직장·학업 / 필요)
5. 기도제목 (누구를 위해 - 내용)
6. 기도 (주요 내용)
7. 후속 돌봄
8. 다음 심방 때 참고할 점
${draftSection(visit)}
${buildUserMessage(visit)}`;
}

// 앱에서 이미 정리해 둔 내용이 있으면 함께 보내 참고하게 합니다.
const DRAFT_LABELS = [['hymns', '찬송'], ['scripture', '말씀·설교'], ['oneLine', '한 줄 요약'], ['household', '가정 상황'],
  ['prayerRequests', '기도제목'], ['prayer', '기도'], ['followUp', '후속 돌봄']];
function draftSection(visit) {
  const s = visit.sections || {};
  const parts = DRAFT_LABELS.filter(([k]) => s[k]?.trim()).map(([k, label]) => `■ ${label}\n${s[k].trim()}`);
  return parts.length
    ? `\n[앱에서 먼저 정리해 둔 내용 — 사용자가 고친 부분이 있을 수 있으니 녹취록과 함께 참고해 주세요]\n${parts.join('\n')}\n`
    : '';
}

export async function summarize(visit, { apiKey, model }) {
  if (!apiKey) throw new Error('설정에서 Claude API 키를 먼저 입력해 주세요.');
  if (!visit.transcript || visit.transcript.trim().length < 10) {
    throw new Error('정리할 녹취록이 너무 짧습니다. 녹음하거나 내용을 붙여넣어 주세요.');
  }

  const { default: Anthropic } = await import(SDK_URL);
  // 개인 휴대폰에서 본인 API 키로만 쓰는 앱이므로 브라우저에서 직접 호출합니다.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });

  let response;
  try {
    response = await client.beta.messages.create({
      model: model || 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: 'medium',
        format: { type: 'json_schema', schema: SUMMARY_SCHEMA },
      },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildUserMessage(visit) }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error('API 키가 올바르지 않습니다. 설정에서 다시 확인해 주세요.');
    if (err instanceof Anthropic.RateLimitError) throw new Error('요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.');
    if (err instanceof Anthropic.APIConnectionError) throw new Error('인터넷 연결을 확인해 주세요.');
    if (err instanceof Anthropic.APIError) throw new Error(`정리 중 오류가 발생했습니다 (${err.status}): ${err.message}`);
    throw err;
  }

  if (response.stop_reason === 'refusal') {
    throw new Error('AI가 이 내용의 정리를 거절했습니다. 내용을 직접 정리하거나 "Claude 앱용 복사"를 이용해 주세요.');
  }
  if (response.stop_reason === 'max_tokens') {
    throw new Error('녹취록이 너무 길어 정리가 중간에 끊겼습니다. 녹취록을 나누어 정리해 주세요.');
  }
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}

// 정리 결과(JSON)를 사람이 읽고 고칠 수 있는 항목별 글로 바꿉니다.
export function summaryToSections(s) {
  const h = s.household || {};
  const line = (label, v) => (v ? `• ${label}: ${v}` : '');
  const household = [
    line('가족', h.members),
    line('근황', h.recent_news),
    line('건강', h.health),
    line('신앙', h.faith),
    line('직장·학업', h.work_school),
    line('필요', h.needs),
  ].filter(Boolean).join('\n');

  return {
    oneLine: s.one_line_summary || '',
    household,
    prayerRequests: (s.prayer_requests || []).map((p) => `• ${p.for_whom ? p.for_whom + ': ' : ''}${p.request}`).join('\n'),
    hymns: (s.hymns || []).map((x) => `• ${x.number ? x.number + '장 ' : ''}${x.title}`.trim()).join('\n'),
    scripture: [s.scripture?.reference, s.scripture?.message].filter(Boolean).join('\n'),
    prayer: s.prayer || '',
    followUp: [...(s.follow_up || []).map((f) => `• ${f}`), s.pastoral_notes ? `\n참고: ${s.pastoral_notes}` : '']
      .filter(Boolean).join('\n'),
  };
}
