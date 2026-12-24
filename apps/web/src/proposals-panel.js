/**
 * src/proposals-panel.js — 에이전트 제안(agent_proposals) 승인 UI.
 *
 * ## 설계 원칙 (models-panel.js 와 동일)
 * - 상태는 **DOM 이 아니라 객체**가 소유한다(테스트 가능). `render(state)` 가 DOM 을 그린다.
 * - **반영된 것을 정확히 말한다**: 승인 후 `applied` 목록을 그대로 보여준다. 반영 0건이면 이유를 보여준다.
 * - 제안을 **자동 적용하지 않는다**. 사람이 승인해야 반영된다(INVARIANTS: 자동 공개 금지).
 * - `rationale`(왜 이 제안인지)을 **항상 함께** 보여준다 — 근거 없이 믿게 하지 않는다.
 *
 * 서버 계약(server/src/routes/proposals.js)
 *   GET  /api/proposals?video_id=&status=pending → { items:[{id,kind,payload,rationale,agent,created_at}], count }
 *   POST /api/proposals/:id/approve              → { applied:[], skipped:[] }
 *   POST /api/proposals/:id/reject  {reason}     → { status:'rejected' }
 */

/** kind → 표시 이름. */
export const KIND_LABEL = {
  metadata: '제목·설명',
  chapters: '챕터',
  poster: '썸네일',
};

/**
 * 승인 응답 → 사람이 읽을 한 줄.
 * 반영 0건(409 nothing_applied)을 "성공"처럼 보이게 하지 않는다.
 * @param {{applied?:string[], skipped?:string[]}} r
 * @param {{nothingApplied?:boolean, error?:string}} [opt]
 */
export function approveLabel(r, opt = {}) {
  if (opt.nothingApplied) {
    const why = (r.skipped ?? []).join(', ');
    return why ? `변경 없음 (이미 반영됨: ${why})` : '변경 없음 (반영할 필드가 없습니다)';
  }
  if (opt.error) return `실패: ${opt.error}`;
  const applied = r.applied ?? [];
  if (!applied.length) return '변경 없음';
  return `반영됨: ${applied.join(', ')}`;
}

/** payload → 카드에 보여줄 미리보기 줄들. */
export function preview(kind, payload) {
  if (!payload) return [];
  if (kind === 'metadata') {
    const out = [];
    if (payload.title) out.push(`제목 → ${payload.title}`);
    if (payload.description) out.push(`설명 → ${payload.description}`);
    if (Array.isArray(payload.tags) && payload.tags.length) out.push(`태그 → ${payload.tags.join(', ')}`);
    return out;
  }
  if (kind === 'chapters') {
    const ch = Array.isArray(payload.chapters) ? payload.chapters : [];
    return ch
      .slice()
      .sort((a, b) => a.start_ms - b.start_ms)
      .slice(0, 8)
      .map((c) => `${msToClock(c.start_ms)} ${c.title}`);
  }
  if (kind === 'poster') {
    const cands = Array.isArray(payload.candidates) ? payload.candidates : [];
    return cands.map((c, i) => `${i === 0 ? '★' : '·'} ${c.path} @ ${msToClock(c.at_ms)}`);
  }
  return [];
}

/** 1,000ms 단위 → m:ss (플레이어 표기와 동일 감각). */
export function msToClock(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '0:00';
  const total = Math.floor(n / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** 승인 후 목록에서 제거해야 하는가. */
export function shouldRemoveOnApprove(result, ok) {
  return ok === true && Array.isArray(result?.applied) && result.applied.length > 0;
}

/** 카드 1개 DOM. 버튼 클릭은 콜백으로 위임(순수 렌더 유지). */
function card(p, { onApprove, onReject }) {
  const el = document.createElement('article');
  el.className = 'ap-card';
  el.dataset.kind = p.kind;
  el.dataset.id = p.id;

  const head = document.createElement('div');
  head.className = 'ap-head';
  const kind = document.createElement('span');
  kind.className = 'ap-badge';
  kind.textContent = KIND_LABEL[p.kind] ?? p.kind;
  const agent = document.createElement('span');
  agent.className = 'ap-agent';
  agent.textContent = p.agent ?? '';
  head.append(kind, agent);

  const list = document.createElement('ul');
  list.className = 'ap-preview';
  for (const line of preview(p.kind, p.payload)) {
    const li = document.createElement('li');
    li.textContent = line;
    list.append(li);
  }

  const why = document.createElement('p');
  why.className = 'ap-why';
  why.textContent = p.rationale ? `근거: ${p.rationale}` : '근거 없음';

  const actions = document.createElement('div');
  actions.className = 'ap-actions';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'ap-ok';
  ok.dataset.action = 'approve';
  ok.textContent = '승인';
  ok.addEventListener('click', () => onApprove?.(p, ok));
  const no = document.createElement('button');
  no.type = 'button';
  no.className = 'ap-no';
  no.textContent = '거부';
  no.addEventListener('click', () => onReject?.(p, no));
  actions.append(ok, no);

  const msg = document.createElement('p');
  msg.className = 'ap-msg';
  msg.hidden = true;

  el.append(head, list, why, actions, msg);
  return el;
}

/**
 * 패널을 host 에 마운트한다.
 * @param {HTMLElement} host
 * @param {{fetch?:(url:string,init?:object)=>Promise<Response>, videoId?:string}} opts
 * @returns {{refresh:()=>Promise<void>, destroy:()=>void}}
 */
export function mountProposalsPanel(host, opts = {}) {
  const doFetch = opts.fetch ?? ((u, i) => fetch(u, i));
  let videoId = opts.videoId ?? null;
  let destroyed = false;

  async function refresh() {
    if (destroyed) return;
    const qs = new URLSearchParams({ status: 'pending' });
    if (videoId) qs.set('video_id', videoId);
    const res = await doFetch(`/api/proposals?${qs}`);
    const data = await res.json();
    if (destroyed) return;
    host.replaceChildren();

    if (!data.items?.length) {
      const empty = document.createElement('p');
      empty.className = 'ap-empty';
      empty.textContent = videoId ? '이 영상에 대기 중인 제안이 없습니다.' : '대기 중인 제안이 없습니다.';
      host.append(empty);
      return;
    }

    let rendered = 0;
    const order = { metadata: 0, chapters: 1, poster: 2 };
    const items = data.items.slice().sort(
      (a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || a.id.localeCompare(b.id),
    );
    for (const p of items) {
      rendered += 1;
      host.append(
        card(p, {
          onApprove: async (item, btn) => {
            btn.disabled = true;
            const r = await doFetch(`/api/proposals/${item.id}/approve`, { method: 'POST' });
            const body = await r.json().catch(() => ({}));
            const line = approveLabel(body, { nothingApplied: r.status === 409, error: body.error });
            if (shouldRemoveOnApprove(body, r.ok)) {
              await refresh();
              return;
            }
            btn.disabled = false;
            const msg = btn.closest('.ap-card')?.querySelector('.ap-msg');
            if (msg) {
              msg.hidden = false;
              // 반영 0건/실패는 경고 톤으로 — 초록 체크처럼 보이면 안 된다.
              msg.dataset.tone = shouldRemoveOnApprove(body, r.ok) ? 'ok' : 'warn';
              msg.textContent = line;
            }
          },
          onReject: async (item, btn) => {
            btn.disabled = true;
            await doFetch(`/api/proposals/${item.id}/reject`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ reason: 'ui' }),
            });
            await refresh();
          },
        }),
      );
    }
  }

  // refresh 후 카드 개수를 알 수 있도록 host 에 dataset 을 남긴다.
  async function refreshAndCount() {
    await refresh();
    return host.querySelectorAll('.ap-card').length;
  }

  return {
    refresh,
    refreshAndCount,
    setVideoId(id) {
      videoId = id;
      return refresh();
    },
    destroy() {
      destroyed = true;
      host.replaceChildren();
    },
  };
}
