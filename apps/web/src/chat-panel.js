/**
 * src/chat-panel.js — 로컬 LLM **대화** UI.
 *
 * ## 설계
 * - 대화 이력은 **객체 상태**가 소유하고 `render()` 가 DOM 을 그린다(테스트 가능).
 * - `messages` 는 서버에 보내는 형식과 같은 `{role, content}` 배열이다(변환 단계 없음).
 * - **스트리밍 없음** — 서버가 `stream:false` 로 한 번에 준다. 그래서 "생성 중" 표시가 필요하다.
 * - 빈 응답·오류는 **말풍선으로 남긴다**(사용자가 "왜 멈췄지" 를 알 수 있게).
 *
 * ## 정직성
 * - 응답에 `content` 가 없으면 **빈 말풍선을 만들지 않고 오류로 표시**한다.
 * - 첫 호출은 모델 로드 때문에 수 초 걸린다 — "모델 로딩 중일 수 있음" 을 안내한다.
 */

/** 대화 상태 초기값. */
export function createChatState({ system = '한국어로 간결하게 답하세요.' } = {}) {
  return {
    /** @type {{role:string, content:string}[]} */
    messages: [],
    system,
    sending: false,
    error: null,
    /** 마지막 응답 메타 */
    last: null,
  };
}

/** 사용자 메시지를 추가한다(순수). */
export function addUser(state, text) {
  const content = String(text ?? '').trim();
  if (!content) return state; // 빈 제출 무시
  return { ...state, messages: [...state.messages, { role: 'user', content }], error: null };
}

/** 서버 응답을 상태에 반영한다(순수). */
export function applyReply(state, response, status = 200) {
  if (status !== 200 || !response || typeof response.content !== 'string' || !response.content.trim()) {
    return {
      ...state,
      sending: false,
      error:
        response?.error
          ? `${response.error}${response.detail ? `: ${response.detail}` : ''}`
          : `응답 없음 (HTTP ${status})`,
    };
  }
  return {
    ...state,
    sending: false,
    error: null,
    messages: [...state.messages, { role: 'assistant', content: response.content }],
    last: {
      model: response.model ?? null,
      promptTokens: response.prompt_tokens ?? null,
      outputTokens: response.output_tokens ?? null,
      durationMs: response.total_duration_ms ?? null,
    },
  };
}

/** 요청 본문(시스템 메시지 + 이력). */
export function requestBody(state, extra = {}) {
  const messages = state.system
    ? [{ role: 'system', content: state.system }, ...state.messages]
    : state.messages;
  return { messages, max_tokens: 256, timeout_secs: 120, ...extra };
}

/** 상태 요약 문구(토큰·시간). 없으면 빈 문자열. */
export function summary(state) {
  const l = state.last;
  if (!l) return '';
  const parts = [];
  if (l.model) parts.push(l.model);
  if (l.outputTokens != null) parts.push(`${l.outputTokens} tokens`);
  if (l.durationMs != null) parts.push(`${(l.durationMs / 1000).toFixed(1)}s`);
  return parts.join(' · ');
}

/* ── DOM ───────────────────────────────────────────────────────── */

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function mountChatPanel(host, opts = {}) {
  const base = opts.base ?? '';
  const fetcher = opts.fetcher ?? fetch;
  if (!host) return { ok: false, error: 'no_host' };

  let state = createChatState(opts);
  const render = () => {
    const bubbles = state.messages
      .map((m) => `<div class="chat-msg ${m.role}"><span class="chat-role">${esc(m.role)}</span><div class="chat-text">${esc(m.content)}</div></div>`)
      .join('');
    host.innerHTML = `
      <div class="chat-log" data-empty="${state.messages.length === 0}">
        ${bubbles || '<p class="chat-empty">아직 대화가 없습니다. 아래에 입력하세요.</p>'}
        ${state.sending ? '<div class="chat-msg assistant pending"><div class="chat-text">생각 중… (첫 호출은 모델 로딩으로 수 초 걸릴 수 있습니다)</div></div>' : ''}
      </div>
      ${state.error ? `<p class="mp-error">${esc(state.error)}</p>` : ''}
      <form class="chat-form">
        <input id="chat-input" type="text" placeholder="로컬 LLM 에게 물어보기" autocomplete="off" ${state.sending ? 'disabled' : ''} />
        <button type="submit" ${state.sending ? 'disabled' : ''}>보내기</button>
      </form>
      <p class="chat-summary">${esc(summary(state))}</p>
    `;
    const form = host.querySelector('.chat-form');
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = host.querySelector('#chat-input');
      send(input?.value ?? '');
    });
  };

  const send = async (text) => {
    state = addUser(state, text);
    if (state.messages.length === 0) return;
    state = { ...state, sending: true, error: null };
    render();
    try {
      const r = await fetcher(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(requestBody(state)),
      });
      const body = await r.json().catch(() => ({}));
      state = applyReply(state, body, r.status);
    } catch (e) {
      state = { ...state, sending: false, error: `요청 실패: ${e?.message ?? e}` };
    }
    render();
  };

  render();
  return { ok: true, send, get state() { return state; } };
}
