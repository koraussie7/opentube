/**
 * src/format.js — 표시 문자열 유틸.
 *
 * 모든 함수는 순수하며 `Intl` 을 쓰지 않는다(로케일별 출력 차이로 테스트가 흔들리지 않게).
 */

/** 초 → `m:ss` 또는 `h:mm:ss`. 음수·NaN 은 `0:00`. */
export function formatTime(secInput, { hours = false } = {}) {
  const sec = Number.isFinite(secInput) && secInput > 0 ? Math.floor(secInput) : 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (h > 0 || hours) return `${h}:${pad(m)}:${pad(s)}`;
  return `${m}:${pad(s)}`;
}

/** 1234567 → `1.2만` (한국어 표기). 1만 미만은 `1,234`. */
export function formatViews(n) {
  const v = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  if (v >= 100_000_000) return `${(v / 100_000_000).toFixed(1).replace(/\.0$/, '')}억`;
  if (v >= 10_000) return `${(v / 10_000).toFixed(1).replace(/\.0$/, '')}만`;
  return v.toLocaleString('en-US'); // 그룹 구분은 로케일 무관하게 고정
}

/** `2026-12-13T00:00:00Z` → `2026. 12. 13.` */
export function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())}.`;
}

/**
 * 현재 재생 시각이 속한 챕터를 찾는다.
 * @param {Array<{start:number,title:string}>} chapters 시간 오름차순
 * @param {number} t 초
 * @returns {{index:number, chapter:{start:number,title:string}|null}}
 */
export function chapterAt(chapters, t) {
  if (!Array.isArray(chapters) || chapters.length === 0) return { index: -1, chapter: null };
  let idx = -1;
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].start <= t) idx = i;
    else break;
  }
  return { index: idx, chapter: idx >= 0 ? chapters[idx] : null };
}

/** WebVTT 타임스탬프 → 초. `00:01:02.500` → 62.5 */
export function parseVttTime(stamp) {
  const m = /^(\d+):(\d{2}):(\d{2})\.(\d{3})$/.exec(String(stamp).trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

/** 아주 작은 WebVTT 파서 — `parseVttTime` 검증·자막 테스트용. */
export function parseVtt(text) {
  const cues = [];
  const blocks = String(text).replace(/\r\n/g, '\n').split('\n\n');
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '' && !/^WEBVTT/.test(l));
    const tIdx = lines.findIndex((l) => l.includes('-->'));
    if (tIdx === -1) continue;
    const [from, toRaw] = lines[tIdx].split('-->');
    const to = toRaw.trim().split(/\s+/)[0];
    const start = parseVttTime(from);
    const end = parseVttTime(to);
    if (start === null || end === null) continue;
    cues.push({ start, end, text: lines.slice(tIdx + 1).join('\n') });
  }
  return cues;
}
