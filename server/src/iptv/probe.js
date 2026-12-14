/**
 * server/src/iptv/probe.js — 채널 "즉시 재생 가능" 판정 (경량 헬스체크)
 *
 * 목적: 대시보드에 **지금 재생되는 채널만** 추천한다.
 *
 * 판정 기준(보수적)
 *   1. 프록시가 마스터/미디어 플레이리스트를 받아온다 (HTTP 200 + mpegurl)
 *   2. 플레이리스트에 세그먼트(.ts/.m4s/.mp4/.aac) 줄이 최소 1개 있다
 *   3. 그 세그먼트를 실제로 GET 했을 때 200 이고 1KB 이상 온다
 *      → 살아있는 스트림은 보통 세그먼트가 있다. 빈 재생목록/404 는 죽은 채널.
 *
 * 설계 원칙
 *   · 세그먼트 하나만 찔러본다(전체 미디어를 받지 않는다) — 대역 절약.
 *   · 동시성 상한(기본 8) + 전체 시간 예산(기본 45초). 결과에 elapsed 를 남긴다.
 *   · 판정 결과는 TTL 캐시(기본 10분). 실시간에 가까우면서 채널 서버를 학대하지 않는다.
 *   · **확실하지 않으면 alive=false** 로 둔다. 추천은 "확실히 재생됨"만.
 */
import { parseM3u, toChannel } from './m3u.js';

const PLAYLIST_HINT = /mpegurl/i;
const SEGMENT_EXT = /\.(ts|m4s|mp4|aac|m4a|cmfv|cmfa)(\?|$)/i;

/** @type {Map<string, {ok:boolean, status:number, reason:string, at:number}>} */
const probeCache = new Map();
const CACHE_TTL_MS = Number(process.env.IPTV_PROBE_TTL_MS || 10 * 60 * 1000);

export function probeCacheSize() {
  return probeCache.size;
}

export function cachedProbe(id) {
  const e = probeCache.get(id);
  if (!e) return null;
  if (Date.now() - e.at > CACHE_TTL_MS) {
    probeCache.delete(id);
    return null;
  }
  return e;
}

function headersFor(entry) {
  const h = { 'user-agent': entry.userAgent || 'Mozilla/5.0 (OpenTube probe)' };
  if (entry.referrer) h.referer = entry.referrer;
  return h;
}

/** URL 이 살아있는가? (HEAD 가 막힌 서버가 많아 range GET 으로 확인) */
async function segmentAlive(url, headers, timeoutMs) {
  try {
    const res = await fetch(url, {
      headers: { ...headers, range: 'bytes=0-2047' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const buf = await res.arrayBuffer();
    return buf.byteLength >= 1024;
  } catch {
    return false;
  }
}

/**
 * 단일 채널 프로브.
 * @param {{id:string,url:string,userAgent?:string,referrer?:string,name?:string}} entry
 * @returns {Promise<{ok:boolean,status:number,reason:string,segments:number,elapsedMs:number}>}
 */
export async function probeChannel(entry, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 8_000;
  const started = Date.now();
  const headers = headersFor(entry);

  // 1) 원본이 M3U(플레이리스트)인가?
  let res;
  try {
    res = await fetch(entry.url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    return { ok: false, status: 0, reason: 'unreachable', segments: 0, elapsedMs: Date.now() - started };
  }
  if (!res.ok) {
    return { ok: false, status: res.status, reason: `http_${res.status}`, segments: 0, elapsedMs: Date.now() - started };
  }

  const ctype = res.headers.get('content-type') || '';
  const looksPlaylist =
    PLAYLIST_HINT.test(ctype) || /\.m3u8?(\?|$)/i.test(new URL(entry.url).pathname);

  if (!looksPlaylist) {
    // 최종 URL 이 세그먼트로 리다이렉트된 경우(단일 파일 스트림).
    const isSegment = SEGMENT_EXT.test(new URL(res.url || entry.url).pathname);
    return {
      ok: isSegment,
      status: res.status,
      reason: isSegment ? 'direct_media' : 'not_playlist',
      segments: 0,
      elapsedMs: Date.now() - started,
    };
  }

  let text;
  try {
    text = await res.text();
  } catch {
    return { ok: false, status: res.status, reason: 'read_failed', segments: 0, elapsedMs: Date.now() - started };
  }

  // 2) 세그먼트 또는 하위 플레이리스트 수집 (상대 URL 해석)
  const base = res.url || entry.url;
  const uris = [];
  let variant = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) {
      // #EXT-X-MEDIA / #EXT-X-STREAM-INF 에는 URI 속성이 있을 수 있다.
      const m = line.match(/URI="([^"]+)"/);
      if (m) uris.push(new URL(m[1], base).toString());
      continue;
    }
    const u = new URL(line, base).toString();
    if (SEGMENT_EXT.test(new URL(u).pathname)) uris.push(u);
    else if (!variant) variant = u; // 마스터 플레이리스트의 하위 변형
  }

  if (!uris.length && variant) {
    // 3) 마스터 → 하위 플레이리스트 1회 추적
    try {
      const vr = await fetch(variant, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (vr.ok) {
        const vt = await vr.text();
        for (const raw of vt.split('\n')) {
          const line = raw.trim();
          if (!line || line.startsWith('#')) continue;
          const u = new URL(line, vr.url || variant).toString();
          if (SEGMENT_EXT.test(new URL(u).pathname)) uris.push(u);
        }
        base; // noop
      }
    } catch {
      /* 아래에서 실패 처리 */
    }
  }

  const segments = uris.length;
  // VOD(녹화물) 판별: 재생목록에 ENDLIST 가 있으면 방송이 아니라 완결된 파일이다.
  const hasEndlist = /#EXT-X-ENDLIST/i.test(text);
  if (!segments) {
    return { ok: false, status: 200, reason: 'no_segments', segments: 0, hasEndlist, elapsedMs: Date.now() - started };
  }

  // 4) 세그먼트 1개만 실제로 받아본다(앞에서부터, 두 번째를 시도).
  const tryList = uris.slice(0, 2);
  for (const u of tryList) {
    if (await segmentAlive(u, headers, timeoutMs)) {
      return { ok: true, status: 200, reason: 'segment_ok', segments, hasEndlist, elapsedMs: Date.now() - started };
    }
  }
  return { ok: false, status: 200, reason: 'segment_dead', segments, hasEndlist, elapsedMs: Date.now() - started };
}

/** 동시성 제한 + 전체 예산 */
export async function probeMany(entries, opts = {}) {
  const concurrency = opts.concurrency ?? 8;
  const budgetMs = opts.budgetMs ?? 45_000;
  const deadline = Date.now() + budgetMs;
  const out = [];
  let i = 0;

  async function worker() {
    for (;;) {
      const idx = i++;
      if (idx >= entries.length) return;
      if (Date.now() > deadline) return;
      const e = entries[idx];
      const r = await probeChannel(e, opts);
      out.push({ id: e.id, name: e.name, group: e.group, ...r });
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
  return out;
}

/** M3U 원문 → 프로브용 엔트리(id 포함) */
export function entriesFromM3u(text) {
  return parseM3u(text).entries.map(toChannel);
}
