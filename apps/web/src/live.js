/**
 * src/live.js — moq 라이브 구독 (T1-a: WebSocket 폴백 경로).
 *
 * 왜 이렇게 하는가
 *  - moq 의 정공법은 WebTransport(QUIC/UDP=443)인데, 이 서버는 UDP/443 을 charon 이 점유하고
 *    Cloudflare 프록시는 TCP 만 통과시킨다. 그래서 **WebSocket(qmux) 경로**를 쓴다.
 *    (실측: `wss://ontvfree.com/moq/anon/<room>` → HTTP 101)
 *  - 재생은 `<moq-watch>` 커스텀 엘리먼트(`@moq/watch/element`)에 맡긴다.
 *    직접 `@moq/net` 쪽을 다루면 오디오/비디오 디코드까지 떠안아야 한다.
 *  - ESM 은 CDN(esm.sh)에서 가져온다. 무빌드 원칙과 일치하고 버전을 고정한다.
 *
 * 정직성 규칙
 *  - 라이브 방송이 없으면 **"방송 없음"** 을 명시한다(빈 화면으로 조용히 넘어가지 않는다).
 *  - 커스텀 엘리먼트 로딩 실패 시 그 사유를 화면에 남긴다.
 */

/** 릴레이 base URL. 개발에서는 상대경로(`/moq`)를 그대로 쓴다. */
export function relayBase(loc = globalThis.location) {
  const proto = loc?.protocol === 'http:' ? 'http:' : 'https:';
  return `${proto}//${loc?.host ?? 'localhost'}/moq`;
}

/**
 * 방송 이름 → `<moq-watch name="">` 값.
 *
 * ⚠ **`.hang` 접미어가 필수**다(실측).
 *   - `@moq/watch` 는 `catalog-format` 을 **이름 접미어로 자동 판별**한다.
 *   - `.hang` 이 없으면 raw 트랙(`moq import ts` 산출물)을 hang 카탈로그로 읽어
 *     비디오 트랙을 찾지 못한다. 브라우저 로그: `announced: add=live/demo.hang`
 *   - 이미 접미어가 있으면 붙이지 않는다.
 *
 * 규칙: `<room>/<broadcast>.hang`. 우리는 방송 1개 = `live/<id>`.
 */
export const CATALOG_SUFFIX = '.hang';

export function broadcastName(id) {
  const room = String(id || '').trim() || 'live';
  const path = room.includes('/') ? room : `live/${room}`;
  return path.endsWith(CATALOG_SUFFIX) ? path : `${path}${CATALOG_SUFFIX}`;
}

/** `<moq-watch>` 엘리먼트를 1회 로드한다. 이미 등록됐으면 즉시 resolve. */
let loading = null;
export function ensureMoqElement(version = '0.22') {
  if (customElements.get('moq-watch')) return Promise.resolve({ ok: true });
  if (loading) return loading;
  loading = (async () => {
    try {
      await import(/* @vite-ignore */ `https://esm.sh/@moq/watch@${version}/element`);
      return { ok: true };
    } catch (e) {
      loading = null; // 실패는 재시도 가능해야 한다
      return { ok: false, error: String(e?.message || e) };
    }
  })();
  return loading;
}

/**
 * 라이브 플레이어를 마운트한다.
 * @param {HTMLElement} host  `<moq-watch>` 를 넣을 컨테이너
 * @param {{id:string, relay?:string, version?:string}} opts
 * @returns {Promise<{ok:boolean, error?:string, el?:HTMLElement}>}
 */
export async function mountLive(host, { id, relay, version } = {}) {
  if (!host) return { ok: false, error: 'no_host' };
  const loaded = await ensureMoqElement(version);
  if (!loaded.ok) {
    host.replaceChildren(status('라이브 엔진 로드 실패', loaded.error));
    return { ok: false, error: loaded.error };
  }

  const el = document.createElement('moq-watch');
  el.setAttribute('url', relay || relayBase());
  el.setAttribute('name', broadcastName(id));
  // 자동재생은 브라우저 정책상 실패할 수 있으므로 muted 로 시작한다.
  el.setAttribute('muted', '');
  el.setAttribute('paused', '');
  const canvas = document.createElement('canvas');
  el.appendChild(canvas);

  const note = status('방송 대기 중…', `${broadcastName(id)} · ${el.getAttribute('url')}`);
  host.replaceChildren(el, note);
  return { ok: true, el };
}

function status(title, detail) {
  const div = document.createElement('div');
  div.className = 'live-status';
  div.innerHTML = `<strong>${escapeHtml(title)}</strong>${detail ? `<span>${escapeHtml(detail)}</span>` : ''}`;
  return div;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
