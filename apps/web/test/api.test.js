/**
 * test/api.test.js — API 클라이언트. 네트워크 없이 fetch 를 주입해 검증.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchVideos, toUiVideo, fetchManifest } from '../src/api.js';

const okJson = (body, status = 200) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('fetchVideos: 정상 응답', async () => {
  const r = await fetchVideos(okJson({ videos: [{ id: 'a' }] }));
  assert.equal(r.ok, true);
  assert.equal(r.videos.length, 1);
});

test('fetchVideos: HTTP 오류는 ok=false + error', async () => {
  const r = await fetchVideos(okJson({}, 500));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'HTTP 500');
  assert.deepEqual(r.videos, []);
});

test('fetchVideos: 네트워크 예외도 던지지 않고 보고한다', async () => {
  const r = await fetchVideos(async () => { throw new Error('offline'); });
  assert.equal(r.ok, false);
  assert.match(r.error, /offline/);
});

test('fetchVideos: videos 가 배열이 아니면 빈 배열', async () => {
  const r = await fetchVideos(okJson({ videos: null }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.videos, []);
});

test('toUiVideo: duration null 은 0 으로 위장하지 않는다', () => {
  const v = toUiVideo({ id: 'x', contentId: 'sha256:a', title: 'T', durationSec: null, createdAt: '2026-01-01' });
  assert.equal(v.durationSec, null);
  assert.equal(v.src, undefined, 'hls 없으면 src 없음');
});

test('toUiVideo: views 미집계는 null (0 위장 금지)', () => {
  const v = toUiVideo({ id: 'x', contentId: 'sha256:a', title: 'T' });
  assert.equal(v.views, null);
});

test('toUiVideo: hls 가 있으면 src 로 매핑', () => {
  const v = toUiVideo({ id: 'x', contentId: 'sha256:a', title: 'T', hls: '/media/x/index.m3u8', durationSec: 12 });
  assert.equal(v.src, '/media/x/index.m3u8');
  assert.equal(v.durationSec, 12);
});

test('fetchManifest: 오류 보고', async () => {
  const r = await fetchManifest('x', okJson({}, 404));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'HTTP 404');
});
