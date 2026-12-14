/**
 * src/i18n.js — 다국어 사전 (LocalPeer `i18n` 패턴 차용).
 *
 * 패턴: `data-i18n="key"` 속성을 가진 요소의 textContent 를 사전값으로 교체한다.
 * 코드 복사가 아니라 **패턴**만 가져왔다(PLAN §4 / INVARIANTS).
 */

/** @type {Record<string, Record<string, string>>} */
export const DICT = {
  ko: {
    'app.title': 'OpenTube',
    'nav.search': '검색',
    'nav.studio': '스튜디오',
    'watch.now': '지금 재생 중',
    'watch.chapters': '챕터',
    'watch.upnext': '다음 영상',
    'watch.views': '조회수',
    'watch.autoplay': '자동 재생',
    'watch.theater': '극장 모드',
    'watch.pip': '작은 화면(PiP)',
    'watch.captions': '자막',
    'watch.live': '라이브',
    'watch.models': '로컬 LLM',
    'watch.chat': '로컬 LLM 대화',
    'empty.none': '표시할 영상이 없습니다.',
  },
  en: {
    'app.title': 'OpenTube',
    'nav.search': 'Search',
    'nav.studio': 'Studio',
    'watch.now': 'Now playing',
    'watch.chapters': 'Chapters',
    'watch.upnext': 'Up next',
    'watch.views': 'views',
    'watch.autoplay': 'Autoplay',
    'watch.theater': 'Theater mode',
    'watch.pip': 'Picture in picture',
    'watch.captions': 'Captions',
    'watch.live': 'Live',
    'watch.models': 'Local LLM',
    'watch.chat': 'Local LLM chat',
    'empty.none': 'Nothing to show.',
  },
};

// `en` 을 기본으로 두고 `ko` 를 덮어쓴다(DICT.ko 가 모든 키를 갖도록 테스트가 검증).
export const DEFAULT_LOCALE = 'en';

/** 누락 키는 키 문자열 그대로 반환한다 — 빈 문자열로 조용히 감추지 않는다. */
export function t(locale, key) {
  const table = DICT[locale] || DICT[DEFAULT_LOCALE];
  return table[key] ?? DICT[DEFAULT_LOCALE][key] ?? key;
}

/** 두 로케일의 키 집합이 같은지 — 한쪽에만 있으면 번역 누락이다. */
export function missingKeys(locale) {
  const base = new Set(Object.keys(DICT[DEFAULT_LOCALE]));
  const target = new Set(Object.keys(DICT[locale] || {}));
  return {
    missing: [...base].filter((k) => !target.has(k)),
    extra: [...target].filter((k) => !base.has(k)),
  };
}

/**
 * DOM 에 적용한다(브라우저 전용).
 * @param {Document|HTMLElement} root
 * @param {string} locale
 */
export function apply(root, locale) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(locale, key);
  }
  root.documentElement?.setAttribute?.('lang', locale);
  return locale;
}
