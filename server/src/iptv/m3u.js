/**
 * server/src/iptv/m3u.js — M3U/M3U8 확장 플레이리스트 파서 (JS 이식)
 *
 * 출처: diwaskhadka/Madhyam `crates/madhyam-core/src/m3u.rs` (MIT, 2026-12-14)
 *
 * 원본의 "sans-IO" 설계를 따른다 — 여기엔 네트워크가 없다. 문자열을 받아
 * 엔트리 배열을 돌려줄 뿐이고, HTTP 는 호출자(라우터)가 한다.
 *
 * 원본이 실제로 대응하는 문법:
 *   #EXTM3U url-tvg="..." x-tvg-url="..."
 *   #KODIPROP:inputstream.adaptive.license_type=clearkey
 *   #EXTGRP:Fallback group
 *   #EXTVLCOPT:http-user-agent=Mozilla/5.0
 *   #EXTVLCOPT:http-referrer=http://site/
 *   #EXTINF:-1 tvg-id=".." tvg-logo=".." group-title="UK, News",BBC One
 *   http://host/live/1.ts|User-Agent=Other&Referer=http://x/
 *
 * 원본의 "garbage tolerance" 도 유지한다: 깨진 엔트리는 건너뛰고 전체를 중단하지 않는다.
 */

/** `#EXTINF:` 뒤 문자열 → { duration, attrs, title } */
export function parseExtinf(rest) {
  let i = 0;
  const n = rest.length;
  // 1. duration — 공백/쉼표 전까지
  while (i < n && !isSpace(rest[i]) && rest[i] !== ',') i += 1;
  const durRaw = rest.slice(0, i).trim();
  const duration = Number.parseFloat(durRaw);
  const attrs = [];

  // 2. key=value 쌍. 인용부호 안의 쉼표는 제목 구분자가 아니다.
  for (;;) {
    while (i < n && isSpace(rest[i])) i += 1;
    if (i >= n) return { duration: Number.isFinite(duration) ? duration : -1, attrs, title: '' };
    if (rest[i] === ',') {
      return {
        duration: Number.isFinite(duration) ? duration : -1,
        attrs,
        title: rest.slice(i + 1).trim(),
      };
    }
    const keyStart = i;
    while (i < n && rest[i] !== '=' && rest[i] !== ',' && !isSpace(rest[i])) i += 1;
    const key = rest.slice(keyStart, i).trim().toLowerCase();
    if (i < n && rest[i] === '=') {
      i += 1;
      let value;
      if (i < n && (rest[i] === '"' || rest[i] === "'")) {
        const q = rest[i];
        i += 1;
        const vs = i;
        while (i < n && rest[i] !== q) i += 1;
        value = rest.slice(vs, i);
        if (i < n) i += 1; // 닫는 인용부호
      } else {
        const vs = i;
        while (i < n && !isSpace(rest[i]) && rest[i] !== ',') i += 1;
        value = rest.slice(vs, i);
      }
      if (key) attrs.push([key, value.trim()]);
    } else if (key) {
      // 값 없는 플래그 속성 (예: radio)
      attrs.push([key, '']);
    }
  }
}

/** Kodi 스타일 `url|Header=Value&Header2=Value2` 를 분리한다. */
export function splitPipeHeaders(url) {
  const idx = url.indexOf('|');
  if (idx < 0) return { url: url.trim(), headers: [] };
  const u = url.slice(0, idx).trim();
  const headers = url
    .slice(idx + 1)
    .split('&')
    .map((kv) => kv.split('='))
    .filter((p) => p.length >= 2)
    .map(([k, ...v]) => [k.trim().toLowerCase(), v.join('=').trim()]);
  return { url: u, headers };
}

/**
 * M3U 문자열 → { header: {attrs}, entries: [...] }
 * 대용량(iptv-org 전체 11k 채널)에서도 한 번의 스캔으로 처리한다.
 */
export function parseM3u(text) {
  const header = { attrs: [] };
  const entries = [];

  let pending = null; // #EXTINF 와 URL 사이에 조립 중인 엔트리
  let preProps = []; // #EXTINF 앞에 온 #KODIPROP
  let preVlc = []; // #EXTINF 앞에 온 #EXTVLCOPT
  let pendingGroup = '';
  let lineNo = 0;
  let sawFirst = false;

  for (let raw of text.split('\n')) {
    lineNo += 1;
    if (!sawFirst) {
      sawFirst = true;
      if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1); // BOM
    }
    const line = raw.replace(/\r$/, '').trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      const before = line.slice('#EXTM3U'.length).trim();
      if (before) header.attrs = before ? parseExtinf(`-1 ${before}`).attrs : [];
      // header 속성은 `key="v"` 목록이므로 duration 파싱 실패는 무시된다.
      continue;
    }
    if (line.startsWith('#EXTINF:')) {
      const { duration, attrs, title } = parseExtinf(line.slice('#EXTINF:'.length));
      const get = (k) => attrs.find(([kk]) => kk === k)?.[1];
      pending = {
        duration,
        title,
        name: get('tvg-name') || title,
        tvgId: get('tvg-id') || '',
        logo: get('tvg-logo') || '',
        language: get('tvg-language') || '',
        group: get('group-title') || pendingGroup,
        line: lineNo,
        url: '',
        referrer: '',
        userAgent: '',
      };
      // 앞에서 모아 둔 속성을 지금 엔트리에 붙인다.
      for (const [k, v] of preVlc) applyVlcOpt(pending, k, v);
      preVlc = [];
      preProps = [];
      continue;
    }
    if (line.startsWith('#EXTGRP:')) {
      const g = line.slice('#EXTGRP:'.length).trim();
      pendingGroup = g;
      if (pending) pending.group = g;
      continue;
    }
    if (line.startsWith('#EXTVLCOPT:')) {
      const kv = line.slice('#EXTVLCOPT:'.length);
      const eq = kv.indexOf('=');
      if (eq > 0) {
        const k = kv.slice(0, eq).trim().toLowerCase();
        const v = kv.slice(eq + 1).trim();
        if (pending) applyVlcOpt(pending, k, v);
        else preVlc.push([k, v]);
      }
      continue;
    }
    if (line.startsWith('#')) {
      // #KODIPROP 등 — 우리는 DRM 키를 처리하지 않는다. 다음 엔트리로 넘긴다.
      if (line.startsWith('#KODIPROP:')) preProps.push(['kodi', line]);
      continue;
    }

    // URL 줄
    if (!pending) continue; // 고아 URL — 건너뛴다(garbage tolerance)
    const { url, headers: pipeHeaders } = splitPipeHeaders(line);
    if (!/^https?:|^rtmp:|^udp:|^rtp:/i.test(url)) {
      pending = null;
      continue;
    }
    pending.url = url;
    for (const [k, v] of pipeHeaders) {
      if (k === 'user-agent') pending.userAgent = v;
      else if (k === 'referer' || k === 'referrer') pending.referrer = v;
    }
    entries.push(pending);
    pending = null;
  }

  return { header, entries };
}

function applyVlcOpt(entry, key, val) {
  if (key === 'http-user-agent') entry.userAgent = val;
  else if (key === 'http-referrer' || key === 'http-referer') entry.referrer = val;
}

function isSpace(c) {
  return c === ' ' || c === '\t' || c === '\r' || c === '\n';
}

/** 엔트리에서 파생된 채널 형태 — 클라이언트가 쓰는 최소 필드만. */
export function toChannel(e, idx) {
  return {
    id: `iptv-${idx}-${hash(e.tvgId || e.url)}`,
    name: e.name || e.title || 'Unknown',
    group: e.group || 'General',
    logo: e.logo || '',
    tvgId: e.tvgId || '',
    url: e.url,
    // 국가 태그는 로더가 붙인다.
    country: e.country || '',
    language: e.language || '',
    // 헤더가 있는 스트림은 프록시로만 재생해야 한다(브라우저가 Referer 를 못 붙임).
    needsProxy: Boolean(e.referrer || e.userAgent),
    referrer: e.referrer || '',
    userAgent: e.userAgent || '',
  };
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
