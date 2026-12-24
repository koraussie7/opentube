/**
 * test/proposals-panel.test.js — 승인 UI의 순수 로직 (DOM 없이 검증).
 *
 * UI 라도 "무엇을 반영했다고 말하는가"는 정확해야 한다.
 *  - 반영 0건(409)을 성공처럼 말하지 않는다
 *  - 근거(rationale) 없는 제안이 있어도 카드가 깨지지 않는다
 *  - 승인 후 목록에서 제거할지 여부를 오직 applied 로 판단한다
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { approveLabel, preview, msToClock, shouldRemoveOnApprove, KIND_LABEL } from '../src/proposals-panel.js';

test('approveLabel — 반영된 필드를 그대로 말한다', () => {
  assert.equal(approveLabel({ applied: ['title'], skipped: ['tags'] }), '반영됨: title');
  assert.equal(approveLabel({ applied: ['chapters'] }), '반영됨: chapters');
});

test('approveLabel — 반영 0건을 성공이라 말하지 않는다', () => {
  assert.equal(
    approveLabel({ applied: [], skipped: ['title'] }, { nothingApplied: true }),
    '변경 없음 (이미 반영됨: title)',
  );
  assert.equal(approveLabel({ applied: [], skipped: [] }, { nothingApplied: true }), '변경 없음 (반영할 필드가 없습니다)');
  assert.equal(approveLabel({ applied: [] }), '변경 없음');
});

test('approveLabel — 실패 사유를 그대로 보여준다', () => {
  assert.equal(approveLabel({}, { error: 'proposal not found' }), '실패: proposal not found');
});

test('shouldRemoveOnApprove — applied 가 있어야만 목록에서 제거', () => {
  assert.equal(shouldRemoveOnApprove({ applied: ['title'] }, true), true);
  assert.equal(shouldRemoveOnApprove({ applied: [], skipped: ['title'] }, false), false);
  assert.equal(shouldRemoveOnApprove(null, true), false);
});

test('preview — metadata 는 제목·설명·태그', () => {
  const lines = preview('metadata', { title: '서울 야경', description: '한강', tags: ['서울', '야경'] });
  assert.deepEqual(lines, ['제목 → 서울 야경', '설명 → 한강', '태그 → 서울, 야경']);
});

test('preview — chapters 는 시작순 정렬 + 8개 상한', () => {
  const chapters = Array.from({ length: 10 }, (_, i) => ({ start_ms: (10 - i) * 60_000, title: `c${i}` }));
  const lines = preview('chapters', { chapters });
  assert.equal(lines.length, 8);
  // 입력은 역순(10분..1분)이므로 정렬 후 첫 줄은 가장 이른 1분(= c9)이어야 한다.
  assert.equal(lines[0], '1:00 c9');
  assert.equal(lines[7], '8:00 c2');
});

test('preview — poster 는 첫 후보를 ★ 로 표시', () => {
  const lines = preview('poster', { candidates: [{ path: 'a.jpg', at_ms: 5000 }, { path: 'b.jpg', at_ms: 30000 }] });
  assert.deepEqual(lines, ['★ a.jpg @ 0:05', '· b.jpg @ 0:30']);
});

test('preview — 알 수 없는 kind / 빈 payload 는 빈 배열', () => {
  assert.deepEqual(preview('mystery', { x: 1 }), []);
  assert.deepEqual(preview('metadata', null), []);
});

test('msToClock — 음수/문자열 방어', () => {
  assert.equal(msToClock(-5), '0:00');
  assert.equal(msToClock('90000'), '1:30');
  assert.equal(msToClock(undefined), '0:00');
});

test('KIND_LABEL — 서버 kind 3종을 모두 덮는다', () => {
  assert.deepEqual(Object.keys(KIND_LABEL).sort(), ['chapters', 'metadata', 'poster']);
});
