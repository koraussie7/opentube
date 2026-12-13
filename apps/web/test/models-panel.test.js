/**
 * test/models-panel.test.js — 모델 패널 **순수 로직**.
 *
 * 왜 DOM 없이 검증하나
 *  - 진행률·상태 병합은 브라우저 없이도 회귀를 잡을 수 있다.
 *  - "0% 위장 금지" 처럼 정책이 걸린 규칙은 테스트로 고정해야 유지된다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySnapshot, progressLabel, shouldPoll, isInstalled, initialState,
} from '../src/models-panel.js';

const base = () => initialState({ readiness: '준비됨', ready: true, installed: ['exaone4:latest'], pullable: 'llama3.2:3b' });

test('initialState: API 응답을 상태로 옮기고 job 은 null', () => {
  const s = base();
  assert.equal(s.ready, true);
  assert.deepEqual(s.installed, ['exaone4:latest']);
  assert.equal(s.pullable, 'llama3.2:3b');
  assert.equal(s.job, null);
  assert.equal(s.percent, null);
});

test('applySnapshot: percent null 을 0 으로 위장하지 않는다', () => {
  let s = base();
  s = applySnapshot(s, { job: 'j1', state: 'running', percent: null, events: [{ status: 'pulling manifest', percent: null }] });
  assert.equal(s.percent, null, 'null 은 null 로 유지');
  assert.equal(progressLabel(s), 'pulling manifest (진행률 미제공)');
});

test('applySnapshot: 마지막 이벤트 상태를 lastStatus 로 반영', () => {
  let s = base();
  s = applySnapshot(s, {
    job: 'j1', state: 'running', percent: 42,
    events: [{ status: 'pulling manifest' }, { status: 'downloading', percent: 42 }],
  });
  assert.equal(s.lastStatus, 'downloading');
  assert.equal(progressLabel(s), '42% · downloading');
});

test('progressLabel: 종료 상태별 문구', () => {
  assert.equal(progressLabel({ state: 'done' }), '완료');
  assert.equal(progressLabel({ state: 'error', error: 'disk full' }), '실패: disk full');
  assert.equal(progressLabel({ state: 'cancelled' }), '취소됨');
  assert.equal(progressLabel({ state: 'already_present' }), '이미 설치됨');
});

test('shouldPoll: running/started 만 계속', () => {
  assert.equal(shouldPoll({ state: 'running' }), true);
  assert.equal(shouldPoll({ state: 'started' }), true);
  assert.equal(shouldPoll({ state: 'done' }), false);
  assert.equal(shouldPoll({ state: 'error' }), false);
  assert.equal(shouldPoll({ state: 'idle' }), false);
});

test('isInstalled: :latest 정규화', () => {
  const installed = ['exaone4:latest', 'qwen3:1.7b'];
  assert.equal(isInstalled(installed, 'exaone4'), true, '태그 없이 찾아도 설치로 판정');
  assert.equal(isInstalled(installed, 'exaone4:latest'), true);
  assert.equal(isInstalled(installed, 'llama3.2:3b'), false);
  assert.equal(isInstalled([], 'x'), false);
  assert.equal(isInstalled(null, 'x'), false);
});

test('applySnapshot: 오류가 오면 이전 오류가 남지 않는다(성공 시 null)', () => {
  let s = { ...base(), state: 'error', error: 'boom' };
  s = applySnapshot(s, { job: 'j1', state: 'running', percent: 10 });
  assert.equal(s.error, null);
});

test('applySnapshot: events 가 없으면 기존 유지', () => {
  let s = { ...base(), events: [{ status: 'a' }], lastStatus: 'a' };
  s = applySnapshot(s, { state: 'running', percent: 5 });
  assert.equal(s.events.length, 1);
  assert.equal(s.lastStatus, 'a');
});
