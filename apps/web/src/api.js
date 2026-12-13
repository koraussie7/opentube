/**
 * src/api.js — 서버 API 클라이언트.
 *
 * 왜 이음새(sync)인가
 *  - `app.js` 는 서버가 없어도(Mock) 동작해야 한다. 그래서 `app.js` 는 **동기 함수**로
 *    카탈로그를 만들고, 이 모듈은 페이지 로드 후 비동기로 카탈로그를 교체한다.
 *
 * 정직성 규칙
 *  - 실패하면 **Mock 으로 조용히 되돌아가지 않는다.** 다만 사용자가 화면에서 "오프라인(Mock)"
 *    을 볼 수 있도록 상태를 돌려준다.
 *  - 서버 응답의 `hls` 가 null 이면 재생 불가다(원본 미처리) — UI 가 그대로 표시한다.
 */

const JSON_HEADERS = { accept: 'application/json' };

/** @returns {Promise<{ok:boolean, videos:Array, error?:string}>} */
export async function fetchVideos(fetcher = fetch, base = '') {
  try {
    const res = await fetcher(`${base}/api/videos`, { headers: JSON_HEADERS });
    if (!res.ok) return { ok: false, videos: [], error: `HTTP ${res.status}` };
    const body = await res.json();
    return { ok: true, videos: Array.isArray(body.videos) ? body.videos : [] };
  } catch (e) {
    return { ok: false, videos: [], error: String(e?.message || e) };
  }
}

/**
 * API 영상 → UI 영상(fixtures 와 같은 모양).
 * durationSec 이 null 이면 0 이 아니라 **null 을 유지**한다(추측 금지).
 */
export function toUiVideo(v) {
  return {
    id: v.id,
    contentId: v.contentId,
    title: v.title,
    channel: v.channel ?? { handle: '@unknown', title: 'Unknown' },
    durationSec: typeof v.durationSec === 'number' && Number.isFinite(v.durationSec) ? v.durationSec : null,
    views: null, // 서버에 아직 조회수 집계가 없다 — 0 으로 위장하지 않는다
    publishedAt: v.createdAt,
    src: v.hls, // HLS 플레이리스트 경로
    captions: null,
    chapters: [],
    poster: v.poster,
  };
}

/** 매니페스트(해시 목록) — UI 의 "검증" 패널용. */
export async function fetchManifest(id, fetcher = fetch, base = '') {
  const res = await fetcher(`${base}/api/videos/${encodeURIComponent(id)}/manifest`, { headers: JSON_HEADERS });
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
  return { ok: true, manifest: await res.json() };
}
