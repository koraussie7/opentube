/**
 * server/test/chanmeta.test.js — 채널 메타 보강 계약 (규칙 기반, 추론 없음)
 *
 * 고정하는 것:
 *   · tvg-id 접미사(.kr@SD)가 국가의 최우선 근거
 *   · 국가 → 언어 → 한국어명 매핑
 *   · group-title 정규화(General;News → 종합·뉴스), 빈 값은 이름 힌트
 *   · isKr 판정(KR/KP)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { enrichChannel, metaLine } from '../src/iptv/chanmeta.js';

test('tvg-id 접미사가 국가를 결정한다 (.kr@SD → KR)', () => {
  const e = enrichChannel({ name: 'Arirang TV', tvgId: 'ArirangTV.kr@SD' });
  assert.equal(e.countryCode, 'KR');
  assert.equal(e.country, '한국');
  assert.equal(e.language, '한국어');
  assert.equal(e.isKr, true);
});

test('country 필드가 tvg-id 보다 우선한다', () => {
  const e = enrichChannel({ name: 'X', tvgId: 'SomeTV.us@SD', country: 'KR' });
  assert.equal(e.countryCode, 'KR');
});

test('국가→언어 매핑 (US→영어, JP→일본어, BR→포르투갈어)', () => {
  assert.equal(enrichChannel({ name: 'A', tvgId: 'A.us@SD' }).language, '영어');
  assert.equal(enrichChannel({ name: 'B', tvgId: 'B.jp@SD' }).language, '일본어');
  assert.equal(enrichChannel({ name: 'C', tvgId: 'C.br@SD' }).language, '포르투갈어');
});

test('group-title 정규화: General;News → 종합·뉴스', () => {
  const e = enrichChannel({ name: 'Arirang TV', group: 'General;News', tvgId: 'A.kr@SD' });
  assert.equal(e.category.label, '종합·뉴스');
  assert.equal(e.category.isGeneric, false);
});

test('General 만 있으면 generic 이고, 이름 힌트로 분류한다', () => {
  const news = enrichChannel({ name: 'YTN 뉴스', group: 'General', tvgId: 'Y.kr@SD' });
  assert.equal(news.category.label, '뉴스');
  assert.equal(news.category.isGeneric, false);

  const radio = enrichChannel({ name: 'Arirang Radio (720p)', group: 'General', tvgId: 'R.kr@SD' });
  assert.equal(radio.category.label, '라디오');

  const kids = enrichChannel({ name: 'Junior TV', group: 'General', tvgId: 'J.kr@SD' });
  assert.equal(kids.category.label, '키즈');
});

test('힌트도 없으면 종합 + generic 플래그', () => {
  const e = enrichChannel({ name: 'ABC (720p)', group: 'General', tvgId: 'A.kr@SD' });
  assert.equal(e.category.label, '종합');
  assert.equal(e.category.isGeneric, true);
});

test('Undefined 그룹은 빈 값으로 취급', () => {
  const e = enrichChannel({ name: '10 Bold', group: 'Undefined', tvgId: 'B.au@SD' });
  assert.equal(e.category.isGeneric, true);
});

test('isKr: KR 과 KP 만 한국', () => {
  assert.equal(enrichChannel({ name: 'a', tvgId: 'a.kr@SD' }).isKr, true);
  assert.equal(enrichChannel({ name: 'b', tvgId: 'b.kp@SD' }).isKr, true);
  assert.equal(enrichChannel({ name: 'c', tvgId: 'c.us@SD' }).isKr, false);
});

test('미분류: 국가 정보가 없으면 안전한 기본값', () => {
  const e = enrichChannel({ name: 'Mystery' });
  assert.equal(e.country, '미분류');
  assert.equal(e.language, '미상');
  assert.equal(e.isKr, false);
});

test('metaLine: "한국 · 종합·뉴스" / 한국어명만 남는다', () => {
  assert.equal(metaLine({ name: 'A', group: 'General;News', tvgId: 'A.kr@SD' }), '한국 · 종합·뉴스');
  assert.equal(metaLine({ name: 'A', group: 'General', tvgId: 'A.kr@SD' }), '한국');
  assert.equal(metaLine({ name: 'B', group: 'Music', tvgId: 'B.us@SD' }), '미국 · 음악');
});
