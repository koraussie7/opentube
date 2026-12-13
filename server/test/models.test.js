/**
 * test/models.test.js — 프록시 라우트. 실제 네트워크 없이 `fetcher` 주입.
 *
 * 검증 포인트
 *  1) OpenLive 다운 시 502 + 사유 (빈 200 금지)
 *  2) 브라우저에 토큰이 **절대 노출되지 않는다** — 헤더는 서버가 붙인다
 *  3) 403(토큰 오설정)은 그대로 전달
 *  4) model 파라미터 누락 시 400
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { modelsRouter, openliveBase } from '../src/routes/models.js';

/** 라우트를 임시 서버에 올리고 base URL 을 돌려준다. */
async function serve(fetcher, env = {}) {
  const app = express();
  app.use(modelsRouter({ fetcher, env: { OPENLIVE_API: 'http://ol.local:8901', ...env } }));
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

const json = (body, status = 200) => async () => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json' },
});

test('openliveBase: 기본값·후행 슬래시 제거', () => {
  assert.equal(openliveBase({}), 'http://127.0.0.1:8901');
  assert.equal(openliveBase({ OPENLIVE_API: 'http://x:1/' }), 'http://x:1');
});

test('GET /api/models 는 OpenLive 응답을 그대로 전달', async () => {
  const { base, close } = await serve(json({ ready: true, installed: ['a'] }));
  try {
    const r = await fetch(`${base}/api/models`);
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.ready, true);
    assert.deepEqual(b.installed, ['a']);
  } finally { await close(); }
});

test('OpenLive 다운이면 502 + 사유', async () => {
  const { base, close } = await serve(async () => { throw new Error('ECONNREFUSED'); });
  try {
    const r = await fetch(`${base}/api/models`);
    assert.equal(r.status, 502);
    const b = await r.json();
    assert.equal(b.error, 'openlive_unreachable');
    assert.match(b.message, /ECONNREFUSED/);
  } finally { await close(); }
});

test('pull: 토큰을 서버가 헤더로 붙이고 브라우저엔 노출하지 않는다', async () => {
  let seen = null;
  const fetcher = async (url, init) => {
    seen = { url, headers: init?.headers, method: init?.method };
    return new Response(JSON.stringify({ state: 'started', job: 'm1' }), { status: 202 });
  };
  const { base, close } = await serve(fetcher, { OPENLIVE_SECRET: 'super-secret' });
  try {
    const r = await fetch(`${base}/api/models/pull?model=llama3.2:3b`, { method: 'POST' });
    assert.equal(r.status, 202);
    const body = await r.json();
    // 응답 어디에도 시크릿이 없어야 한다
    assert.ok(!JSON.stringify(body).includes('super-secret'), '응답에 토큰 노출됨');
    // 업스트림에는 붙어 있어야 한다
    assert.equal(seen.headers['x-openlive-secret'], 'super-secret');
    assert.equal(seen.method, 'POST');
    assert.match(seen.url, /\/api\/models\/pull\?model=llama3\.2%3A3b$/);
  } finally { await close(); }
});

test('pull: 시크릿 미설정이면 헤더를 만들지 않는다', async () => {
  let seen = null;
  const fetcher = async (_u, init) => {
    seen = init?.headers;
    return new Response('{}', { status: 200 });
  };
  const { base, close } = await serve(fetcher, { OPENLIVE_SECRET: '' });
  try {
    await fetch(`${base}/api/models/pull?model=x`, { method: 'POST' });
    assert.equal(seen['x-openlive-secret'], undefined);
  } finally { await close(); }
});

test('pull: 403 은 그대로 전달', async () => {
  const { base, close } = await serve(json({ error: 'forbidden' }, 403));
  try {
    const r = await fetch(`${base}/api/models/pull?model=x`, { method: 'POST' });
    assert.equal(r.status, 403);
  } finally { await close(); }
});

test('pull: model 누락은 400 (업스트림 호출 안 함)', async () => {
  let called = false;
  const fetcher = async () => { called = true; return new Response('{}'); };
  const { base, close } = await serve(fetcher);
  try {
    const r = await fetch(`${base}/api/models/pull`, { method: 'POST' });
    assert.equal(r.status, 400);
    assert.equal(called, false);
  } finally { await close(); }
});

test('진행률 조회: job 경로 인코딩', async () => {
  let seen = '';
  const fetcher = async (url) => {
    seen = url;
    return new Response(JSON.stringify({ state: 'running', percent: 42 }), { status: 200 });
  };
  const { base, close } = await serve(fetcher);
  try {
    const r = await fetch(`${base}/api/models/pull/llama3.2_3b`);
    const b = await r.json();
    assert.equal(b.percent, 42);
    assert.match(seen, /\/api\/models\/pull\/llama3\.2_3b$/);
  } finally { await close(); }
});
