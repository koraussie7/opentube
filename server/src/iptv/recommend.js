/**
 * server/src/iptv/recommend.js — "지금 재생되는" 채널만 골라 추천하는 에이전트.
 *
 * 사용자 요청(2026-12-14): "에이전트가 즉시 재생되는 채널만 추천해서 대시보드에 알려주면 안 돼?"
 *
 * 동작
 *   1) 카탈로그(한국 우선)에서 후보를 고른다
 *   2) probe.js 로 동시성 제한 헬스체크(세그먼트 1개 실제 다운로드)
 *   3) 살아있는 것만, **그룹 다양성**을 지켜서 상위 N개를 뽑는다
 *   4) 이유(rationale)를 한 줄로 남긴다 — 왜 이 채널이 추천됐는지 사람이 판단 가능해야 한다
 *
 * 결과는 캐시(TTL 10분)하고, 관리용으로 마지막 실행 통계도 노출한다.
 * 이 에이전트는 **추론(LLM)을 쓰지 않는다** — INVARIANTS #6 준수. 규칙 기반 판정만.
 */

import { probeMany } from './probe.js';
import { enrichChannel } from './chanmeta.js';

/** @type {null | {at:number, items:any[], stats:any}} */
let lastRun = null;
const RUN_TTL_MS = Number(process.env.IPTV_RECOMMEND_TTL_MS || 10 * 60 * 1000);

export function lastRecommendation() {
  return lastRun;
}

/**
 * @param {any[]} channels   카탈로그 채널들
 * @param {{limit?:number, candidateLimit?:number, concurrency?:number, budgetMs?:number, force?:boolean}} opts
 */
export async function recommendPlaying(channels, opts = {}) {
  const limit = opts.limit ?? 12;
  const candidateLimit = opts.candidateLimit ?? 60;

  if (!opts.force && lastRun && Date.now() - lastRun.at < RUN_TTL_MS) {
    return { ...lastRun, cached: true };
  }

  // 후보: 한국을 **먼저** 프로브한다(예산 안에서 한국이 우선 확보되게).
  const korea = channels.filter((c) => c.country === 'KR');
  const rest = channels.filter((c) => c.country !== 'KR');
  const byGroup = new Map();
  for (const c of rest) {
    if (!byGroup.has(c.group)) byGroup.set(c.group, []);
    byGroup.get(c.group).push(c);
  }
  const interleaved = [];
  let more = true;
  let ri = 0;
  while (more && interleaved.length < candidateLimit) {
    more = false;
    for (const list of byGroup.values()) {
      if (list[ri]) {
        interleaved.push(list[ri]);
        more = true;
        if (interleaved.length >= candidateLimit) break;
      }
    }
    ri += 1;
  }
  // 한국 후보는 최소 30개까지 확보(전체 예산의 절반 정도를 한국에 쓴다).
  const koreaFirst = korea.slice(0, 30);
  const candidates = [...koreaFirst, ...interleaved.slice(0, Math.max(candidateLimit - koreaFirst.length, 10))];

  const t0 = Date.now();
  const probes = await probeMany(
    candidates.map((c) => ({
      id: c.id,
      name: c.name,
      group: c.group,
      url: c.url,
      userAgent: c.userAgent,
      referrer: c.referrer,
    })),
    { concurrency: opts.concurrency ?? 8, budgetMs: opts.budgetMs ?? 45_000 },
  );
  const elapsedMs = Date.now() - t0;

  const byId = new Map(candidates.map((c) => [c.id, c]));
  const alive = probes.filter((p) => p.ok);
  // 라이브만 추천: ENDLIST(녹화물) 또는 세그먼트 200개 이상(24시간 VOD형)은 방송이 아니다.
  const isLive = (p) => p.segments > 0 && p.segments < 200 && !p.hasEndlist;
  const liveAlive = alive.filter(isLive);
  const dropped = alive.filter((p) => !isLive(p));

  // 그룹 다양성: 같은 그룹에서 최대 3개까지. 부족하면 2번째 패스에서 채운다.
  const picked = [];
  const perGroup = new Map();
  const push = (p) => {
    const g = byGroupKey(p, byId);
    const n = perGroup.get(g) ?? 0;
    if (n >= 3) return false;
    perGroup.set(g, n + 1);
    picked.push(p);
    return true;
  };
  // 1순위: 살아있는 **한국** 채널 (사용자 기본 관심사)
  for (const p of alive) {
    if (picked.length >= Math.min(limit, 6)) break;
    if (byId.get(p.id)?.country === 'KR') push(p);
  }
  for (const p of liveAlive) {
    if (picked.length >= limit) break;
    push(p);
  }
  if (picked.length < limit) {
    for (const p of liveAlive) {
      if (picked.length >= limit) break;
      if (!picked.includes(p)) picked.push(p);
    }
  }

  // 한국 채널을 항상 앞으로(로그: picked 는 이미 한국 우선이지만, 2차 패스에서 섞일 수 있음).
  picked.sort((a, b) => {
    const ka = byId.get(a.id)?.country === 'KR' ? 0 : 1;
    const kb = byId.get(b.id)?.country === 'KR' ? 0 : 1;
    return ka - kb;
  });

  const items = picked.map((p) => {
    const ch = byId.get(p.id);
    const meta = enrichChannel(ch);
    return {
      ...ch,
      // UI 가 쓰는 보강 메타: 국가(한국어) / 언어(한국어) / 카테고리(비스generic 우선)
      meta,
      // 추천 이유: 사람이 판단할 수 있는 근거 한 줄.
      rationale:
        `세그먼트 ${p.segments}개 확인 · ${p.elapsedMs}ms` +
        (ch?.country === 'KR' ? ' · 한국 채널' : ''),
      probe: { status: p.status, reason: p.reason, elapsedMs: p.elapsedMs, segments: p.segments },
    };
  });

  const stats = {
    candidates: candidates.length,
    probed: probes.length,
    alive: alive.length,
    dead: probes.length - alive.length,
    liveAlive: liveAlive.length,
    vodExcluded: dropped.length,
    elapsedMs,
    // 실패 사유 분포 — 운영자가 어떤 이유로 죽는지 볼 수 있게.
    reasons: probes.reduce((acc, p) => {
      if (!p.ok) acc[p.reason] = (acc[p.reason] ?? 0) + 1;
      return acc;
    }, {}),
  };

  lastRun = { at: Date.now(), items, stats, cached: false };
  return lastRun;
}

function byGroupKey(p, byId) {
  const ch = byId.get(p.id);
  return ch?.country === 'KR' ? 'Korea' : ch?.group ?? 'General';
}
