/**
 * test/live.test.js — 라이브 URL 규칙 (DOM 없이 검증).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { relayBase, broadcastName } from '../src/live.js';

test('relayBase: https 유지, http 유지', () => {
  assert.equal(relayBase({ protocol: 'https:', host: 'ontvfree.com' }), 'https://ontvfree.com/moq');
  assert.equal(relayBase({ protocol: 'http:', host: '127.0.0.1:8901' }), 'http://127.0.0.1:8901/moq');
});

test('relayBase: /anon 을 덧붙이지 않는다 (경로 이중화 방지)', () => {
  // --connect 는 relay 루트를 받는다. /moq 는 nginx 프리픽스이고 anon 은 relay 가 처리.
  assert.ok(!relayBase({ protocol: 'https:', host: 'h' }).endsWith('/anon'));
});

test('broadcastName: <room>/<broadcast>.hang 규칙', () => {
  // ⚠ .hang 접미어가 없으면 @moq/watch 가 hang 카탈로그를 못 찾는다(실측).
  assert.equal(broadcastName('demo'), 'live/demo.hang');
  assert.equal(broadcastName(''), 'live/live.hang');
  assert.equal(broadcastName('  '), 'live/live.hang');
  assert.equal(broadcastName('room/alice'), 'room/alice.hang');
});

test('broadcastName: 이미 .hang 이면 중복으로 붙이지 않는다', () => {
  assert.equal(broadcastName('demo.hang'), 'live/demo.hang');
  assert.equal(broadcastName('room/alice.hang'), 'room/alice.hang');
});

test('broadcastName: 앞뒤 공백 제거', () => {
  assert.equal(broadcastName('  abc  '), 'live/abc.hang');
});
