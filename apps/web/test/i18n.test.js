/**
 * test/i18n.test.js — 번역 누락 감지.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DICT, t, missingKeys, DEFAULT_LOCALE } from '../src/i18n.js';

test('모든 로케일이 기본 로케일과 같은 키 집합을 가진다', () => {
  for (const locale of Object.keys(DICT)) {
    const m = missingKeys(locale);
    assert.deepEqual(m.missing, [], `${locale} 누락: ${m.missing.join(',')}`);
    assert.deepEqual(m.extra, [], `${locale} 불필요: ${m.extra.join(',')}`);
  }
});

test('t: 알 수 없는 키는 키 문자열을 그대로 반환한다', () => {
  assert.equal(t('ko', 'nope.key'), 'nope.key');
});

test('t: 미지원 로케일은 기본값으로 폴백', () => {
  assert.equal(t('xx', 'app.title'), DICT[DEFAULT_LOCALE]['app.title']);
});

test('t: 한국어 번역이 실제로 다르다(복붙 방지)', () => {
  assert.notEqual(t('ko', 'watch.upnext'), t('en', 'watch.upnext'));
});
