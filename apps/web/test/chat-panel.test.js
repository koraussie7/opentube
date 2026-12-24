/**
 * test/chat-panel.test.js — 대화 상태 로직(순수).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createChatState, addUser, applyReply, requestBody, summary,
} from '../src/chat-panel.js';

test('addUser: 공백은 무시, 앞뒤 공백 제거', () => {
  let s = createChatState();
  const before = s;
  s = addUser(s, '   ');
  assert.equal(s, before, '빈 제출은 상태를 바꾸지 않는다');
  s = addUser(s, '  안녕  ');
  assert.deepEqual(s.messages, [{ role: 'user', content: '안녕' }]);
});

test('applyReply: 정상 응답은 assistant 메시지로 추가', () => {
  let s = addUser(createChatState(), 'hi');
  s = applyReply(s, { content: 'hello', model: 'exaone4:latest', output_tokens: 5, total_duration_ms: 1200 });
  assert.equal(s.messages.length, 2);
  assert.deepEqual(s.messages[1], { role: 'assistant', content: 'hello' });
  assert.equal(s.sending, false);
  assert.equal(s.error, null);
  assert.equal(summary(s), 'exaone4:latest · 5 tokens · 1.2s');
});

test('applyReply: 빈 content 는 말풍선을 만들지 않고 오류', () => {
  let s = addUser(createChatState(), 'hi');
  s = applyReply(s, { content: '   ' }, 200);
  assert.equal(s.messages.length, 1, '빈 말풍선 금지');
  assert.match(s.error, /응답 없음/);
});

test('applyReply: content 없는 200 은 오류', () => {
  let s = addUser(createChatState(), 'hi');
  s = applyReply(s, {}, 200);
  assert.equal(s.messages.length, 1);
  assert.match(s.error, /응답 없음/);
});

test('applyReply: 서버 오류는 error 로 남긴다', () => {
  let s = addUser(createChatState(), 'hi');
  s = applyReply(s, { error: 'model_missing', detail: 'not found' }, 409);
  assert.equal(s.messages.length, 1);
  assert.match(s.error, /model_missing: not found/);
  assert.equal(s.sending, false);
});

test('applyReply: 403 은 forbidden 표시', () => {
  let s = addUser(createChatState(), 'hi');
  s = applyReply(s, { error: 'forbidden' }, 403);
  assert.match(s.error, /forbidden/);
});

test('requestBody: system 이 앞에 붙는다', () => {
  let s = addUser(createChatState({ system: '간결하게' }), 'q');
  const b = requestBody(s);
  assert.equal(b.messages[0].role, 'system');
  assert.equal(b.messages[0].content, '간결하게');
  assert.equal(b.messages[1].content, 'q');
  assert.equal(b.timeout_secs, 120);
});

test('requestBody: system 이 없으면 이력만', () => {
  let s = addUser(createChatState({ system: '' }), 'q');
  const b = requestBody(s);
  assert.equal(b.messages.length, 1);
  assert.equal(b.messages[0].role, 'user');
});

test('requestBody: extra 로 덮어쓸 수 있다', () => {
  let s = addUser(createChatState(), 'q');
  const b = requestBody(s, { max_tokens: 32, model: 'x' });
  assert.equal(b.max_tokens, 32);
  assert.equal(b.model, 'x');
});

test('summary: 메타 없으면 빈 문자열', () => {
  assert.equal(summary(createChatState()), '');
  // 일부만 있으면 있는 것만
  assert.equal(summary({ last: { model: 'm' } }), 'm');
  assert.equal(summary({ last: { outputTokens: 3 } }), '3 tokens');
});

test('대화 이력이 순서대로 쌓인다', () => {
  let s = createChatState();
  s = addUser(s, 'a');
  s = applyReply(s, { content: 'A' });
  s = addUser(s, 'b');
  s = applyReply(s, { content: 'B' });
  assert.deepEqual(s.messages.map((m) => m.content), ['a', 'A', 'b', 'B']);
  assert.deepEqual(s.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
});
