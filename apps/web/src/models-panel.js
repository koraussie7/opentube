/**
 * src/models-panel.js — 로컬 LLM 선택·다운로드 UI.
 *
 * ## 설계 원칙
 * - 상태는 **DOM 이 아니라 객체**가 소유한다(테스트 가능). `render(state)` 가 DOM 을 그린다.
 * - **0% 로 위장하지 않는다**: 서버가 `percent: null` 을 주면 **불확정(indeterminate)** 바로 표시.
 * - 실패는 **화면에 남긴다**(배지·문구). 조용히 사라지면 사용자는 "왜 안 되지" 만 안다.
 * - 다운로드는 **명시적 버튼**으로만 시작한다(수 GB).
 */

/** 폴링 간격(ms). 서버 쪽 pull 진행률 요청 부담을 고려. */
export const POLL_MS = 1200;

/**
 * 상태 병합: 새 스냅샷으로 기존 상태를 갱신한다(순수 함수).
 * @param {object} state
 * @param {object} snapshot  `/api/models/pull/:job` 응답
 */
export function applySnapshot(state, snapshot) {
  const next = { ...state };
  next.job = snapshot.job ?? state.job;
  next.model = snapshot.model ?? state.model;
  next.state = snapshot.state ?? state.state;
  next.error = snapshot.error ?? null;
  // ⚠ percent 는 **null 을 그대로 둔다**(0% 위장 금지).
  next.percent = snapshot.percent ?? null;
  next.events = Array.isArray(snapshot.events) ? snapshot.events : state.events ?? [];
  next.lastStatus = next.events.length ? next.events[next.events.length - 1].status : state.lastStatus ?? '';
  return next;
}

/** 진행률 표시 문자열. 불확정이면 점 애니메이션 대신 명시 문구. */
export function progressLabel(state) {
  if (state.state === 'done') return '완료';
  if (state.state === 'error') return `실패${state.error ? `: ${state.error}` : ''}`;
  if (state.state === 'cancelled') return '취소됨';
  if (state.state === 'already_present') return '이미 설치됨';
  if (state.percent == null) return state.lastStatus ? `${state.lastStatus} (진행률 미제공)` : '준비 중…';
  return `${state.percent}% · ${state.lastStatus || 'downloading'}`;
}

/** 이 상태에서 계속 폴링해야 하는가. */
export function shouldPoll(state) {
  return state.state === 'running' || state.state === 'started';
}

/** 설치된 모델 목록에 model 이 있는가(정규화 비교 — `:latest` 무시). */
export function isInstalled(installed, model) {
  if (!Array.isArray(installed) || !model) return false;
  const norm = (m) => String(m).toLowerCase();
  const target = norm(model);
  return installed.some((m) => {
    const n = norm(m);
    if (n === target) return true;
    // `exaone4` 로 찾는데 `exaone4:latest` 만 있는 경우
    return !target.includes(':') && n.split(':')[0] === target;
  });
}

/** API 응답 → 패널 상태. */
export function initialState(api) {
  return {
    readiness: api?.readiness ?? '',
    ready: Boolean(api?.ready),
    backend: api?.backend ?? null,
    installed: Array.isArray(api?.installed) ? api.installed : [],
    pullable: api?.pullable ?? null,
    pullRequiresToken: Boolean(api?.pull_requires_token),
    // 현재 작업 상태
    job: null,
    model: null,
    state: 'idle',
    percent: null,
    error: null,
    events: [],
    lastStatus: '',
  };
}

/* ── DOM 배선(브라우저) ─────────────────────────────────────────── */

const $ = (sel, root = document) => root.querySelector(sel);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * 패널을 마운트한다.
 * @param {HTMLElement} host
 * @param {{base?:string, pollMs?:number, fetcher?:typeof fetch}} [opts]
 */
export async function mountModelsPanel(host, opts = {}) {
  const base = opts.base ?? '';
  const fetcher = opts.fetcher ?? fetch;
  const pollMs = opts.pollMs ?? POLL_MS;

  if (!host) return { ok: false, error: 'no_host' };

  const fetchJson = async (path, init) => {
    const r = await fetcher(`${base}${path}`, { ...init, headers: { accept: 'application/json', ...(init?.headers || {}) } });
    const body = await r.json().catch(() => ({}));
    return { status: r.status, ok: r.ok, body };
  };

  let state = initialState(null);

  const render = () => {
    const installedChips = state.installed.length
      ? state.installed.map((m) => `<li class="model-chip${isInstalled([m], state.model) ? ' active' : ''}">${escapeHtml(m)}</li>`).join('')
      : '<li class="model-empty">설치된 모델 없음</li>';
    const canPull = state.pullable && !isInstalled(state.installed, state.pullable) && !shouldPoll(state);
    // 후보가 이미 설치된 경우, 왜 버튼이 꺼졌는지 화면에 말해준다(조용한 disabled 금지).
    const pullNote = !state.pullable
      ? '다운로드 가능한 공개 모델 후보 없음'
      : isInstalled(state.installed, state.pullable)
        ? `${state.pullable} 은(는) 이미 설치되어 있습니다`
        : '';
    const indeterminate = state.percent == null && shouldPoll(state);
    const pct = state.percent ?? 0;

    host.innerHTML = `
      <div class="mp-head">
        <span class="mp-badge" data-state="${state.ready ? 'ready' : 'not-ready'}">${state.ready ? '로컬 LLM 준비됨' : '로컬 LLM 미준비'}</span>
        <span class="mp-usage">${escapeHtml(state.readiness || '')}</span>
      </div>
      <ul class="mp-installed">${installedChips}</ul>
      <div class="mp-actions">
        <button type="button" id="mp-pull" ${canPull ? '' : 'disabled'}>
          ${state.pullable ? `${escapeHtml(state.pullable)} 다운로드` : '다운로드할 모델 없음'}
        </button>
        <button type="button" id="mp-cancel" class="secondary" ${shouldPoll(state) ? '' : 'hidden'}>취소</button>
        <span id="mp-progress-text" class="mp-progress-text">${escapeHtml(pullNote || progressLabel(state))}</span>
      </div>
      <div class="mp-bar${indeterminate ? ' indeterminate' : ''}" role="progressbar"
           aria-valuemin="0" aria-valuemax="100" ${state.percent == null ? '' : `aria-valuenow="${pct}"`}>
        <div class="mp-bar-fill" style="width:${indeterminate ? '30' : pct}%"></div>
      </div>
      ${state.error ? `<p class="mp-error">${escapeHtml(state.error)}</p>` : ''}
    `;

    const btn = host.querySelector('#mp-pull');
    if (btn && canPull) {
      btn.addEventListener('click', () => startPull(state.pullable));
    }
    const cancelBtn = host.querySelector('#mp-cancel');
    if (cancelBtn && shouldPoll(state)) {
      cancelBtn.addEventListener('click', () => cancelPull());
    }
  };

  let pollTimer = null;
  const stopPolling = () => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
  };

  const poll = async (job) => {
    if (!job) return;
    const { ok, body, status } = await fetchJson(`/api/models/pull/${encodeURIComponent(job)}`);
    if (status === 404) {
      stopPolling();
      state = applySnapshot(state, { state: 'error', error: '작업을 찾을 수 없음(서버 재시작?)' });
      render();
      return;
    }
    if (!ok) {
      stopPolling();
      state = applySnapshot(state, { state: 'error', error: body.error || `HTTP ${status}` });
      render();
      return;
    }
    state = applySnapshot(state, body);
    render();
    if (shouldPoll(state)) {
      pollTimer = setTimeout(() => poll(state.job), pollMs);
    } else {
      stopPolling();
    }
  };

  const startPull = async (model) => {
    state = { ...state, state: 'starting', model, error: null, percent: null };
    render();
    const { ok, body, status } = await fetchJson(`/api/models/pull?model=${encodeURIComponent(model)}`, { method: 'POST' });
    if (!ok) {
      state = applySnapshot(state, { state: 'error', error: body.error || body.hint || `HTTP ${status}` });
      render();
      return;
    }
    state = applySnapshot(state, body);
    if (body.state === 'already_present') {
      render();
      return;
    }
    // 시작 직후 1회 즉시 조회 → 이후 폴링
    if (body.job) poll(body.job);
    else render();
  };

  /**
   * 다운로드 취소.
   * 서버 규칙: 청크 경계에서 멈춘다(즉시 아님). 그래서 응답의 `note` 를 화면에 남긴다.
   */
  const cancelPull = async () => {
    if (!state.job) return;
    const { ok, body, status } = await fetchJson(`/api/models/cancel/${encodeURIComponent(state.job)}`, { method: 'POST' });
    if (!ok) {
      state = { ...state, error: body.error || `취소 실패: HTTP ${status}` };
      render();
      return;
    }
    state = { ...state, lastStatus: body.note || state.lastStatus };
    // 취소가 적용됐으면 폴링은 다음 응답에서 cancelled 를 보고 스스로 멈춘다.
    render();
  };

  // 초기 로드
  try {
    const { ok, body, status } = await fetchJson('/api/models');
    if (!ok) throw new Error(body.error || `HTTP ${status}`);
    state = initialState(body);
  } catch (e) {
    state = { ...initialState(null), error: `모델 정보를 불러오지 못함: ${e?.message ?? e}` };
  }
  render();
  return { ok: true, get state() { return state; }, startPull, stopPolling };
}
