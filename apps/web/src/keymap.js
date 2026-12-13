/**
 * src/keymap.js — 시청 단축키 정의.
 *
 * 왜 별도 모듈인가
 *  - 단축키는 **테스트 가능한 순수 함수**여야 한다. DOM 이벤트 핸들러에 키 문자열을
 *    직접 박으면 브라우저 없이는 검증할 수 없다.
 *  - 입력창(input/textarea/contenteditable)에 포커스가 있을 때는 단축키를 먹지 않는다.
 *    (검색창에서 `k` 를 눌렀는데 재생이 멈추면 버그다)
 */

/** @typedef {{type:'seek-delta'|'toggle-play'|'frame'|'theater'|'fullscreen'|'captions'|'pip'|'autoplay', delta?:number}} Action */

/** 키 → 액션. `key` 는 `KeyboardEvent.key`(소문자 정규화). */
export const KEYMAP = /** @type {Record<string, Action>} */ ({
  j: { type: 'seek-delta', delta: -10 },
  l: { type: 'seek-delta', delta: 10 },
  k: { type: 'toggle-play' },
  arrowleft: { type: 'seek-delta', delta: -5 },
  arrowright: { type: 'seek-delta', delta: 5 },
  ',': { type: 'frame', delta: -1 },
  '.': { type: 'frame', delta: 1 },
  t: { type: 'theater' },
  f: { type: 'fullscreen' },
  c: { type: 'captions' },
  p: { type: 'pip' },
  // 10개 체크리스트의 Autoplay 토글은 Shift+A 로 둔다(단독 `a` 는 실수 위험).
  'A': { type: 'autoplay' },
});

/** 프레임 이동 기준(초). 30fps 가정. */
export const FRAME_SECONDS = 1 / 30;

/**
 * 이벤트를 액션으로 변환한다. 액션이 없으면 `null`.
 *
 * @param {KeyboardEvent|{key:string, shiftKey?:boolean, metaKey?:boolean, ctrlKey?:boolean, altKey?:boolean}} ev
 * @returns {Action|null}
 */
export function resolve(ev) {
  if (!ev || typeof ev.key !== 'string') return null;
  // 수정자 키 조합은 OS/브라우저 단축키를 침범한다 — 건드리지 않는다(Shift+A 제외).
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return null;

  let key = ev.key;
  // Shift+A 만 대문자 'A' 로 오고, 나머지는 Shift 를 무시한다.
  if (key !== 'A') key = key.toLowerCase();

  return KEYMAP[key] ?? null;
}

/**
 * 입력 중인 요소인가? — 그렇다면 단축키를 무시해야 한다.
 * @param {{tagName?:string, isContentEditable?:boolean}} el
 */
export function isTypingTarget(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = (el.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

/**
 * 액션을 "무엇을 할지" 서술형으로 바꾼다(테스트·디버그용).
 * @param {Action} a
 */
export function describe(a) {
  switch (a.type) {
    case 'seek-delta':
      return `seek ${a.delta > 0 ? '+' : ''}${a.delta}s`;
    case 'frame':
      return `frame ${a.delta > 0 ? 'next' : 'prev'}`;
    default:
      return a.type;
  }
}
