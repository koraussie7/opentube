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

test('broadcastName: room/broadcast 규칙', () => {
  assert.equal(broadcastName('demo'), 'live/demo');
  assert.equal(broadcastName(''), 'live/live');
  assert.equal(broadcastName('  '), 'live/live');
  // 이미 room 이 포함된 경우 그대로
  assert.equal(broadcastName('room/alice'), 'room/alice');
});

test('broadcastName: 앞뒤 공백 제거', () => {
  assert.equal(broadcastName('  abc  '), 'live/abc');
});
