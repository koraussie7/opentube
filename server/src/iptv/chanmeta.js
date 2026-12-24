/**
 * server/src/iptv/chanmeta.js — 채널 메타 보강: 국가/언어/카테고리 (규칙 기반)
 *
 * 문제: iptv-org 피드에서 KR 채널의 group-title 은 `General`, `General;News` 처럼
 *       정보량이 0인 경우가 대부분이다. 반면 화면은 "분류: General" 을 그대로 노출했다.
 *
 * 해결: **추론 없이** 원본에서 파생 가능한 것만 계산한다(INVARIANTS #6).
 *   1) tvg-id 접미사  — `ArirangTV.kr@SD` → 국가 KR (가장 신뢰)
 *   2) 카탈로그 출처  — 한국 국가피드에서 왔으면 KR (로더가 country 를 붙임)
 *   3) 언어           — 국가→언어 표. `tvg-language` 가 있으면 그게 우선.
 *   4) 카테고리       — group-title 을 정규화. 사실상 빈 값이면 이름에서 힌트.
 *
 * 출력은 **사람이 읽는 문자열**(한국어/언어명)과 **정규 키**를 함께 준다.
 */

/** ISO 3166 alpha-2 → 한국어 국가명 */
const COUNTRY_KO = {
  KR: '한국', US: '미국', GB: '영국', JP: '일본', CN: '중국', TW: '대만',
  DE: '독일', FR: '프랑스', ES: '스페인', IT: '이탈리아', RU: '러시아',
  BR: '브라질', MX: '멕시코', AR: '아르헨티나', IN: '인도', PK: '파키스탄',
  ID: '인도네시아', PH: '필리핀', TH: '태국', VN: '베트남', MY: '말레이시아',
  SG: '싱가포르', AU: '호주', NZ: '뉴질랜드', CA: '캐나다', NL: '네덜란드',
  SE: '스웨덴', NO: '노르웨이', DK: '덴마크', FI: '핀란드', PL: '폴란드',
  TR: '튀르키예', EG: '이집트', SA: '사우디', AE: '아랍에미리트', IL: '이스라엘',
  ZA: '남아프리카공화국', NG: '나이지리아', KE: '케냐', CL: '칠레', CO: '콜롬비아',
  PE: '페루', VE: '베네수엘라', PT: '포르투갈', IE: '아일랜드', CH: '스위스',
  AT: '오스트리아', BE: '벨기에', CZ: '체코', RO: '루마니아', HU: '헝가리',
  UA: '우크라이나', GR: '그리스', HR: '크로아티아', RS: '세르비아', BG: '불가리아',
  NP: '네팔', BD: '방글라데시', LK: '스리랑카', MM: '미얀마', KH: '캄보디아',
  LA: '라오스', MN: '몽골', KZ: '카자흐스탄', UZ: '우즈베키스탄', IR: '이란',
  IQ: '이라크', JO: '요르단', LB: '레바논', KW: '쿠웨이트', QA: '카타르',
  OM: '오만', BH: '바레인', KG: '키르기스스탄', TJ: '타지키스탄', AZ: '아제르바이잔',
  GE: '조지아', AM: '아르메니아', BY: '벨라루스', LT: '리투아니아', LV: '라트비아',
  EE: '에스토니아', SI: '슬로베니아', SK: '슬로바키아', IS: '아이슬란드',
  MT: '몰타', CY: '키프로스', LU: '룩셈부르크', MC: '모나코', HN: '온두라스',
  GT: '과테말라', CR: '코스타리카', PA: '파나마', DO: '도미니카공화국', CU: '쿠바',
  UY: '우루과이', BO: '볼리비아', PY: '파라과이', EC: '에콰도르', PR: '푸에르토리코',
};

/** 국가 → 주 언어 */
const COUNTRY_LANG = {
  KR: 'ko', US: 'en', GB: 'en', JP: 'ja', CN: 'zh', TW: 'zh', DE: 'de', FR: 'fr',
  ES: 'es', IT: 'it', RU: 'ru', BR: 'pt', MX: 'es', AR: 'es', IN: 'hi', PK: 'ur',
  ID: 'id', PH: 'tl', TH: 'th', VN: 'vi', MY: 'ms', SG: 'en', AU: 'en', NZ: 'en',
  CA: 'en', NL: 'nl', SE: 'sv', NO: 'no', DK: 'da', FI: 'fi', PL: 'pl', TR: 'tr',
  EG: 'ar', SA: 'ar', AE: 'ar', IL: 'he', ZA: 'en', NG: 'en', KE: 'sw', CL: 'es',
  CO: 'es', PE: 'es', VE: 'es', PT: 'pt', IE: 'en', CH: 'de', AT: 'de', BE: 'nl',
  CZ: 'cs', RO: 'ro', HU: 'hu', UA: 'uk', GR: 'el', HR: 'hr', RS: 'sr', BG: 'bg',
  NP: 'ne', BD: 'bn', LK: 'si', MM: 'my', KH: 'km', LA: 'lo', MN: 'mn', KZ: 'kk',
  UZ: 'uz', IR: 'fa', IQ: 'ar', JO: 'ar', LB: 'ar', KW: 'ar', QA: 'ar', OM: 'ar',
  BH: 'ar', KG: 'ky', TJ: 'tg', AZ: 'az', GE: 'ka', AM: 'hy', BY: 'be', LT: 'lt',
  LV: 'lv', EE: 'et', SI: 'sl', SK: 'sk', IS: 'is', MT: 'mt', CY: 'el', LU: 'lb',
  HN: 'es', GT: 'es', CR: 'es', PA: 'es', DO: 'es', CU: 'es', UY: 'es', BO: 'es',
  PY: 'es', EC: 'es', PR: 'es',
};

const LANG_NAME_KO = {
  ko: '한국어', en: '영어', ja: '일본어', zh: '중국어', de: '독일어', fr: '프랑스어',
  es: '스페인어', it: '이탈리아어', ru: '러시아어', pt: '포르투갈어', hi: '힌디어',
  ur: '우르두어', id: '인도네시아어', tl: '타갈로그어', th: '태국어', vi: '베트남어',
  ms: '말레이어', nl: '네덜란드어', sv: '스웨덴어', no: '노르웨이어', da: '덴마크어',
  fi: '핀란드어', pl: '폴란드어', tr: '튀르키예어', ar: '아랍어', he: '히브리어',
  sw: '스와힐리어', cs: '체코어', ro: '루마니아어', hu: '헝가리어', uk: '우크라이나어',
  el: '그리스어', hr: '크로아티아어', sr: '세르비아어', bg: '불가리아어', ne: '네팔어',
  bn: '벵골어', si: '신할라어', my: '버마어', km: '크메르어', lo: '라오어', mn: '몽골어',
  kk: '카자흐어', uz: '우즈베크어', fa: '페르시아어', ky: '키르기스어', tg: '타지크어',
  az: '아제르바이잔어', ka: '조지아어', hy: '아르메니아어', be: '벨라루스어',
  lt: '리투아니아어', lv: '라트비아어', et: '에스토니아어', sl: '슬로베니아어',
  sk: '슬로바키아어', is: '아이슬란드어', mt: '몰타어', lb: '룩셈부르크어',
};

/** group-title 정규화:
 * 입력: `General`, `General;News`, `Kids` …
 * 출력: { key, label, isGeneric }
 *  - General/Documentary 등만 있으면 isGeneric=true (정보 없음)
 */
const GROUP_KO = {
  news: '뉴스', sport: '스포츠', sports: '스포츠', kids: '키즈', music: '음악',
  movies: '영화', movie: '영화', series: '드라마', entertainment: '예능',
  documentary: '다큐', culture: '문화', religion: '종교', education: '교육',
  family: '가족', lifestyle: '라이프', cooking: '요리', travel: '여행',
  weather: '날씨', business: '경제', shop: '쇼핑', shopping: '쇼핑',
  comedy: '코미디', animation: '애니', anime: '애니', gaming: '게임',
  auto: '자동차', science: '과학', tech: '테크', politics: '정치',
  general: '종합', undefined: '', '': '',
};

function normalizeCategory(group, name) {
  const raw = String(group ?? '')
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.toLowerCase());
  const mapped = raw.map((g) => GROUP_KO[g] ?? null).filter(Boolean);
  const isGeneric = mapped.length === 0 || mapped.every((m) => m === '종합');

  // 사실상 정보가 없으면 이름에서 힌트를 뽑는다(추론 아님 — 문자열 포함 검사).
  if (isGeneric) {
    const n = String(name ?? '').toLowerCase();
    const hint =
      (/news|뉴스|ytn|연합/.test(n) && '뉴스') ||
      (/kids|주니어|junior|어린이/.test(n) && '키즈') ||
      (/golf|골프/.test(n) && '골프') ||
      (/drama|드라마|연속극/.test(n) && '드라마') ||
      (/radio|라디오|fm|am\d/.test(n) && '라디오') ||
      (/shopping|쇼핑|홈쇼핑/.test(n) && '쇼핑') ||
      (/music|뮤직|가요|k-?pop/.test(n) && '음악') ||
      (/church|gospel|christian|복음/.test(n) && '종교') ||
      (/edu|교육|school/.test(n) && '교육') ||
      null;
    if (hint) return { key: hint, label: hint, isGeneric: false };
    return { key: '종합', label: '종합', isGeneric: true };
  }
  return { key: mapped[0], label: mapped.join('·'), isGeneric: false };
}

/**
 * 채널 → 보강된 메타.
 * @param {{name:string, group?:string, tvgId?:string, country?:string, language?:string}} ch
 * @returns {{countryCode:string, country:string, langCode:string, language:string,
 *            category:{key:string,label:string,isGeneric:boolean}, isKr:boolean}}
 */
export function enrichChannel(ch) {
  const tvg = String(ch?.tvgId ?? '');
  // 1) tvg-id 접미사 `.kr@SD` 가 가장 신뢰度高.
  const m = /\.([a-z]{2})(?:@|$)/i.exec(tvg);
  const fromTvg = m ? m[1].toUpperCase() : '';
  const code = (ch?.country || fromTvg || '').toUpperCase();
  const country = COUNTRY_KO[code] ?? (code || '미분류');
  const langFromTvg = String(ch?.language ?? '').toLowerCase().split(/[;,]/)[0]?.trim();
  const langCode = langFromTvg || COUNTRY_LANG[code] || '';
  const language = LANG_NAME_KO[langCode] ?? (langCode || '미상');
  const category = normalizeCategory(ch?.group, ch?.name);
  return {
    countryCode: code,
    country,
    langCode,
    language,
    category,
    isKr: code === 'KR' || code === 'KP',
  };
}

/** 목록용 짧은 표기: "한국 · 뉴스" */
export function metaLine(ch) {
  const e = enrichChannel(ch);
  const parts = [e.country];
  if (!e.category.isGeneric) parts.push(e.category.label);
  return parts.join(' · ');
}

export const _internal = { COUNTRY_KO, COUNTRY_LANG, LANG_NAME_KO, normalizeCategory };
