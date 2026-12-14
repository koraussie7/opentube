/**
 * server/src/routes/iptv.js — 무료 IPTV 카탈로그 + 재생 프록시
 *
 * 출처/영감: diwaskhadka/Madhyam (MIT) — M3U 파서/채널 모델
 *   파서 이식: server/src/iptv/m3u.js
 *
 * 데이터 소스: iptv-org (https://iptv-org.github.io/iptv/index.m3u)
 *   · 공개 저장소가 모은 무료 **공개** 스트림 목록. 11,000+ 채널.
 *   · 우리 서버가 30분 캐시로 중계한다(브라우저 CORS + 원본 부하 방지).
 *
 * 엔드포인트
 *   GET  /api/iptv/catalog?q=&group=&country=&limit=   채널 목록(그룹 트리 포함)
 *   GET  /api/iptv/groups                              그룹별 개수
 *   GET  /api/iptv/play/:id                            HLS 프록시(Referer/UA 패스스루)
 *   POST /api/iptv/refresh                             캐시 즉시 갱신(관리자)
 *
 * 원칙
 *  - 재생 불가 채널은 "불가"라고 정직하게: 프록시가 원본 상태코드를 그대로 전달.
 *  - 우리가 호스팅하지 않는다. 모든 스트림은 iptv-org 목록의 원본 URL 이다.
 */
import { Router } from 'express';
import { parseM3u, toChannel } from '../iptv/m3u.js';
import { enrichChannel, metaLine } from '../iptv/chanmeta.js';
import { recommendPlaying, lastRecommendation } from '../iptv/recommend.js';
import { probeChannel, cachedProbe } from '../iptv/probe.js';

const CATALOG_URL =
  process.env.IPTV_CATALOG_URL || 'https://iptv-org.github.io/iptv/index.m3u';
// 한국 채널은 국가 피드가 훨씬 정확하다(전체 피드의 group 은 영어 일반명사).
const KR_FEED_URL =
  process.env.IPTV_KR_FEED_URL || 'https://iptv-org.github.io/iptv/countries/kr.m3u';
const CACHE_TTL_MS = Number(process.env.IPTV_CACHE_TTL_MS || 30 * 60 * 1000);

/** @type {{at:number, channels:any[], byId:Map<string,any>} | null} */
let cache = null;
let inflight = null;

async function fetchM3u(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'OpenTube/1.0 (+iptv catalog)' },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.text();
}

async function loadCatalog(force = false) {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache;
  if (inflight) return inflight;

  inflight = (async () => {
    const [whole, krText] = await Promise.all([
      fetchM3u(CATALOG_URL),
      fetchM3u(KR_FEED_URL).catch(() => ''),
    ]);
    const channels = parseM3u(whole).entries.map(toChannel);
    const krChannels = krText
      ? parseM3u(krText).entries.map(toChannel).map((c) => ({ ...c, country: 'KR' }))
      : [];
    // 한국 채널을 앞에 두고, 전체 피드에서 동일 URL 은 제거(중복 방지).
    const krUrls = new Set(krChannels.map((c) => c.url));
    const merged = [...krChannels, ...channels.filter((c) => !krUrls.has(c.url))];
    const byId = new Map(merged.map((c) => [c.id, c]));
    cache = { at: Date.now(), channels: merged, byId, kr: krChannels };
    return cache;
  })().finally(() => {
    inflight = null;
  });

  return inflight;
}

export function iptvRouter() {
  const router = Router();

  router.get('/api/iptv/groups', async (_req, res) => {
    try {
      const { channels } = await loadCatalog();
      const counts = new Map();
      for (const c of channels) counts.set(c.group, (counts.get(c.group) || 0) + 1);
      const groups = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => ({ name, count }));
      const krCount = channels.filter((c) => c.country === 'KR').length;
      const pinned = krCount ? [{ name: 'Korea', count: krCount, pinned: true }] : [];
      res.json({ groups: [...pinned, ...groups], total: channels.length, korea: krCount });
    } catch (e) {
      // 카탈로그 실패를 빈 목록으로 위장하지 않는다(INVARIANTS: 빈 200 금지).
      res.status(502).json({ error: 'iptv catalog unavailable', detail: String(e.message) });
    }
  });

  router.get('/api/iptv/catalog', async (req, res) => {
    try {
      const { channels, at } = await loadCatalog();
      const q = String(req.query.q || '').trim().toLowerCase();
      const group = req.query.group ? String(req.query.group) : null;
      const limit = Math.min(Number(req.query.limit) || 120, 500);

      let out = channels;
      if (group) out = out.filter((c) => c.group === group);
      if (q) {
        out = out.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.group.toLowerCase().includes(q) ||
            c.tvgId.toLowerCase().includes(q),
        );
      }
      const withMeta = out.slice(0, limit).map((c) => ({
        ...c,
        meta: enrichChannel(c),
        metaLine: metaLine(c),
      }));
      res.json({
        items: withMeta,
        total: out.length,
        cachedAt: at,
        source: CATALOG_URL,
      });
    } catch (e) {
      res.status(502).json({ error: 'iptv catalog unavailable', detail: String(e.message) });
    }
  });

  /**
   * HLS 프록시. Referer/User-Agent 가 필요한 스트림(대다수)을 재생 가능하게 만든다.
   * - 마스터 재생목록이면 **세그먼트/하위 플레이리스트 URL 을 프록시 경유로 재작성**한다.
   * - 그 외(ts/mp4)는 스트리밍 passthrough.
   */
  router.get('/api/iptv/play/:id', async (req, res) => {
    let entry;
    try {
      const { byId } = await loadCatalog();
      entry = byId.get(req.params.id);
    } catch {
      return res.status(502).json({ error: 'catalog unavailable' });
    }
    if (!entry) return res.status(404).json({ error: 'unknown channel' });

    // 하위 요청은 ?u= 로 원본 URL 을 넘기되, SSRF 방지를 위해 http(s)만 허용한다.
    const target = req.query.u ? String(req.query.u) : entry.url;
    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return res.status(400).json({ error: 'bad url' });
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      return res.status(400).json({ error: 'protocol not allowed' });
    }

    const headers = { 'user-agent': entry.userAgent || 'Mozilla/5.0 (OpenTube)' };
    if (entry.referrer) headers.referer = entry.referrer;

    let upstream;
    try {
      upstream = await fetch(parsed, { headers, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      return res.status(502).json({ error: 'upstream fetch failed', detail: String(e.message) });
    }
    if (!upstream.ok) {
      // 원본 실패를 숨기지 않는다 — 채널이 죽었음을 UI 가 알 수 있게.
      return res.status(upstream.status).json({
        error: 'upstream error',
        status: upstream.status,
        channel: entry.name,
      });
    }

    const ctype = upstream.headers.get('content-type') || '';
    const isPlaylist = ctype.includes('mpegurl') || /\.m3u8(\?|$)/i.test(parsed.pathname + parsed.search);

    if (isPlaylist) {
      const body = await upstream.text();
      // 상대/절대 세그먼트 URL 을 전부 우리 프록시로 바꾼다.
      const base = parsed.toString();
      const rewritten = body
        .split('\n')
        .map((line) => {
          const t = line.trim();
          if (!t) return line;
          if (t.startsWith('#')) {
            // #EXT-X-KEY:URI="...", #EXT-X-MAP:URI="..." 등
            return line.replace(/URI="([^"]+)"/g, (_m, u) => `URI="${proxyUrl(req, u, base)}"`);
          }
          return proxyUrl(req, t, base);
        })
        .join('\n');

      res.setHeader('content-type', 'application/vnd.apple.mpegurl');
      res.setHeader('cache-control', 'no-store');
      return res.send(rewritten);
    }

    // 미디어/세그먼트 passthrough
    res.status(200);
    res.setHeader('content-type', ctype || 'application/octet-stream');
    res.setHeader('cache-control', 'no-store');
    if (upstream.body) {
      const { Readable } = await import('node:stream');
      Readable.fromWeb(upstream.body).pipe(res);
      return undefined;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    return res.send(buf);
  });

  /**
   * GET /api/iptv/recommended — **지금 재생되는 채널만** 추천 (대시보드용).
   *   ?limit=12  ?force=1(캐시 무시)  ?candidateLimit=60
   * 추론(LLM) 없음 — 세그먼트 실제 GET 성공만 "재생 가능"으로 인정한다.
   */
  router.get('/api/iptv/recommended', async (req, res) => {
    try {
      const { channels } = await loadCatalog();
      const limit = Math.min(Number(req.query.limit) || 12, 40);
      const candidateLimit = Math.min(Number(req.query.candidateLimit) || 60, 200);
      const force = req.query.force === '1';
      const run = await recommendPlaying(channels, { limit, candidateLimit, force });
      res.json({
        items: run.items,
        count: run.items.length,
        stats: run.stats,
        cached: run.cached ?? false,
        at: run.at,
        ttlMs: Number(process.env.IPTV_RECOMMEND_TTL_MS || 10 * 60 * 1000),
      });
    } catch (e) {
      res.status(502).json({ error: 'recommendation failed', detail: String(e.message) });
    }
  });

  /** GET /api/iptv/probe/:id — 단일 채널 헬스체크(캐시). UI 가 클릭 전에 미리 알 수 있게. */
  router.get('/api/iptv/probe/:id', async (req, res) => {
    try {
      const { byId } = await loadCatalog();
      const entry = byId.get(req.params.id);
      if (!entry) return res.status(404).json({ error: 'unknown channel' });
      const hit = cachedProbe(entry.id);
      if (hit) return res.json({ id: entry.id, ...hit, cached: true });
      const r = await probeChannel(entry);
      res.json({ id: entry.id, ...r, cached: false });
    } catch (e) {
      res.status(502).json({ error: 'probe failed', detail: String(e.message) });
    }
  });

  /** GET /api/iptv/stats — 마지막 추천 실행 통계(운영 관측). */
  router.get('/api/iptv/stats', (_req, res) => {
    const run = lastRecommendation();
    if (!run) return res.json({ hasRun: false });
    res.json({ hasRun: true, at: run.at, stats: run.stats, count: run.items.length });
  });

  router.post('/api/iptv/refresh', async (_req, res) => {
    try {
      const c = await loadCatalog(true);
      res.json({ refreshed: true, total: c.channels.length, at: c.at });
    } catch (e) {
      res.status(502).json({ error: 'refresh failed', detail: String(e.message) });
    }
  });

  return router;
}

/** 하위 URL → 같은 채널의 프록시 경로 */
function proxyUrl(req, u, base) {
  let abs;
  try {
    abs = new URL(u, base).toString();
  } catch {
    return u;
  }
  const id = req.params.id;
  return `/api/iptv/play/${encodeURIComponent(id)}?u=${encodeURIComponent(abs)}`;
}
