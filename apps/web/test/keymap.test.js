/**
 * test/keymap.test.js — VERSIONS.md §3.2 체크리스트 중 단축키 6항목을 자동 검증.
 *
 * 수동 체크리스트를 그대로 두면 회귀를 못 잡는다. 키 문자열 수준에서 검증한다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve, isTypingTarget, KEYMAP } from '../src/keymap.js';

const ev = (key, mods = {}) => ({ key, shiftKey: false, ...mods });

test('J / L 은 10초 이동', () => {
  assert.deepEqual(resolve(ev('j')), { type: 'seek-delta', delta: -10 });
  assert.deepEqual(resolve(ev('l')), { type: 'seek-delta', delta: 10 });
});

test('K 는 재생/정지', () => {
  assert.deepEqual(resolve(ev('k')), { type: 'toggle-play' });
});

test(', / . 은 프레임 이동', () => {
  assert.deepEqual(resolve(ev(',')), { type: 'frame', delta: -1 });
  assert.deepEqual(resolve(ev('.')), { type: 'frame', delta: 1 });
});

test('T / F 는 극장 / 전체화면', () => {
  assert.deepEqual(resolve(ev('t')), { type: 'theater' });
  assert.deepEqual(resolve(ev('f')), { type: 'fullscreen' });
});

test('대문자(J) 도 동작한다 — Caps Lock', () => {
  assert.deepEqual(resolve(ev('J')), { type: 'seek-delta', delta: -10 });
});

test('C / P / Shift+A', () => {
  assert.deepEqual(resolve(ev('c')), { type: 'captions' });
  assert.deepEqual(resolve(ev('p')), { type: 'pip' });
  assert.deepEqual(resolve(ev('A')), { type: 'autoplay' });
});

test('수정자 조합은 가로채지 않는다 (Ctrl+K 등)', () => {
  assert.equal(resolve(ev('k', { ctrlKey: true })), null);
  assert.equal(resolve(ev('j', { metaKey: true })), null);
  assert.equal(resolve(ev('l', { altKey: true })), null);
});

test('등록되지 않은 키는 null', () => {
  assert.equal(resolve(ev('q')), null);
  assert.equal(resolve(ev('Enter')), null);
});

test('입력 요소에서는 단축키를 먹지 않는다', () => {
  assert.equal(isTypingTarget({ tagName: 'INPUT' }), true);
  assert.equal(isTypingTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTypingTarget({ isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: 'DIV' }), false);
  assert.equal(isTypingTarget(null), false);
});

test('체크리스트 10항목이 모두 키맵에 대응한다', () => {
  const types = new Set(Object.values(KEYMAP).map((a) => a.type));
  for (const need of [
    'seek-delta', 'toggle-play', 'frame', 'theater',
    'fullscreen', 'captions', 'pip', 'autoplay',
  ]) {
    assert.ok(types.has(need), `missing action: ${need}`);
  }
});
