/**
 * test/media-owner.test.js — `<video>` 하나에 스트림 하나 (DOM·네트워크 없이).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { attachStream, startPreview, HLS_CONFIG, RETRY_DELAYS_MS } from '../src/media-owner.js';

const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

function fakeVideo({ native = false } = {}) {
  const v = new EventTarget();
  Object.assign(v, {
    paused: true,
    muted: false,
    currentTime: 0,
    duration: NaN,
    plays: 0,
    play() { v.paused = false; v.plays += 1; return Promise.resolve(); },
    load() { v.paused = true; },
    removeAttribute() { v.src = ''; },
    canPlayType: () => (native ? 'maybe' : ''),
  });
  return v;
}

function fakeHls() {
  const made = [];
  class Hls {
    static isSupported() { return true; }
    static Events = {
      MANIFEST_PARSED: 'manifest', LEVEL_LOADED: 'level', FRAG_BUFFERED: 'frag', ERROR: 'error',
    };
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
    constructor(config) { this.config = config; this.calls = []; this.on_ = {}; made.push(this); }
    on(ev, fn) { this.on_[ev] = fn; }
    emit(ev, data) { this.on_[ev]?.(ev, data); }
    loadSource(src) { this.calls.push(`load:${src}`); }
    attachMedia() { this.calls.push('attach'); }
    startLoad() { this.calls.push('startLoad'); }
    recoverMediaError() { this.calls.push('recover'); }
    swapAudioCodec() { this.calls.push('swap'); }
    destroy() { this.destroyed = true; }
  }
  return { Hls, made, getHls: async () => Hls };
}
const netError = { fatal: true, type: 'networkError', details: 'fragLoadError' };
const mediaError = { fatal: true, type: 'mediaError', details: 'bufferAppendError' };

test('new Hls() 는 media-owner.js 에만 있다', () => {
  const dir = new URL('../src/', import.meta.url);
  const users = readdirSync(dir).filter((f) => /new\s+(window\.)?Hls\s*\(/.test(
    readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
  ));
  assert.deepEqual(users, ['media-owner.js']);
});

test('저지연 모드는 끄고, 라이브 길이는 무한대로 보고받는다', () => {
  assert.equal(HLS_CONFIG.lowLatencyMode, false);
  assert.equal(HLS_CONFIG.liveDurationInfinity, true);
});

test('새 스트림을 붙이면 이전 Hls 를 먼저 해제한다', async () => {
  const video = fakeVideo();
  const { made, getHls } = fakeHls();
  let replaced = 0;
  const a = attachStream(video, '/a', { getHls, onReplaced: () => { replaced += 1; } });
  await flush();
  const b = attachStream(video, '/b', { getHls });
  await flush();
  assert.equal(made[0].destroyed, true);
  assert.equal(made[1].destroyed, undefined);
  assert.deepEqual([a.active, b.active, replaced], [false, true, 1]);
});

test('hls.js 를 기다리는 사이 밀려난 스트림은 붙지 않는다', async () => {
  const video = fakeVideo();
  const { made, getHls } = fakeHls();
  const a = attachStream(video, '/a', { getHls });
  attachStream(video, '/b', { getHls });
  await flush();
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].calls, ['load:/b', 'attach']);
  assert.equal((await a.ready).reason, 'replaced');
});

test('미리보기는 사용자가 고른 채널과 ?v= 영상을 빼앗지 못한다', async () => {
  for (const owner of ['user', 'linked']) {
    const video = fakeVideo();
    const { made, getHls } = fakeHls();
    const held = attachStream(video, '/mine', { owner, getHls });
    await flush();
    const p = attachStream(video, '/preview', { owner: 'preview', getHls });
    assert.equal((await p.ready).reason, 'owned');
    assert.deepEqual([held.active, p.active, made.length], [true, false, 1]);
  }
});

test('사용자가 고른 채널이 실패하거나 정지해도 미리보기가 끼어들지 않는다', async () => {
  const video = fakeVideo();
  const { getHls } = fakeHls();
  attachStream(video, '/mine', { owner: 'user', getHls }).stop();
  assert.equal(attachStream(video, '/preview', { owner: 'preview', getHls }).active, false);
  assert.equal(attachStream(video, '/other', { owner: 'user', getHls }).active, true);
});

test('네트워크 오류: 1·2·3초 뒤 재시도하고, 그래도 안 되면 onFail', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { made, getHls } = fakeHls();
  const fails = [];
  attachStream(fakeVideo(), '/a', { getHls, onFail: (r) => fails.push(r) });
  await flush();
  const [h] = made;
  h.emit('manifest');
  h.calls.length = 0;
  for (const ms of RETRY_DELAYS_MS) {
    h.emit('error', netError);
    t.mock.timers.tick(ms - 1);
    const before = h.calls.length;
    t.mock.timers.tick(1);
    assert.equal(h.calls.length, before + 1, `${ms}ms 뒤 한 번`);
  }
  assert.deepEqual(h.calls, ['startLoad', 'startLoad', 'startLoad']);
  assert.deepEqual(fails, []);
  h.emit('error', netError);
  assert.deepEqual(fails, ['fragLoadError']);
  assert.equal(h.destroyed, true);
});

test('재생목록을 못 받았으면 loadSource 로 다시 받는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { made, getHls } = fakeHls();
  attachStream(fakeVideo(), '/a', { getHls });
  await flush();
  made[0].emit('error', { ...netError, details: 'manifestLoadError' });
  t.mock.timers.tick(1000);
  assert.deepEqual(made[0].calls, ['load:/a', 'attach', 'load:/a']);
});

test('본문 조각을 받으면 재시도 횟수가 0 으로 돌아간다(초기화 조각은 제외)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { made, getHls } = fakeHls();
  const fails = [];
  attachStream(fakeVideo(), '/a', { getHls, onFail: (r) => fails.push(r) });
  await flush();
  const [h] = made;
  const failOnce = () => { h.emit('error', netError); t.mock.timers.tick(3000); };
  failOnce(); failOnce(); failOnce();
  h.emit('frag', { frag: { sn: 7 } });
  failOnce(); failOnce(); failOnce();
  assert.deepEqual(fails, []);
  h.emit('frag', { frag: { sn: 'initSegment' } });
  failOnce();
  assert.equal(fails.length, 1);
});

test('밀려난 스트림은 예약된 재시도도 실패 알림도 남기지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const video = fakeVideo();
  const { made, getHls } = fakeHls();
  let fails = 0;
  attachStream(video, '/a', { getHls, startTimeoutMs: 5000, onFail: () => { fails += 1; } });
  await flush();
  made[0].emit('error', netError);
  made[0].calls.length = 0;
  attachStream(video, '/b', { owner: 'user', getHls });
  t.mock.timers.tick(10_000);
  assert.deepEqual([made[0].calls, fails], [[], 0]);
});

test('미디어 오류: 되살리고 → 오디오 코덱을 바꿔 되살리고 → onFail', async () => {
  const video = fakeVideo();
  const { made, getHls } = fakeHls();
  const fails = [];
  attachStream(video, '/a', { getHls, autoplay: true, onFail: (r) => fails.push(r) });
  await flush();
  const [h] = made;
  h.calls.length = 0;
  h.emit('error', mediaError);
  assert.deepEqual(h.calls, ['recover']);
  assert.equal(video.plays, 2, '재생 중이었으면 이어서 재생');
  h.emit('error', mediaError);
  assert.deepEqual(h.calls, ['recover', 'swap', 'recover']);
  h.emit('error', mediaError);
  assert.deepEqual(fails, ['bufferAppendError']);
});

test('사용자가 멈춘 상태의 미디어 복구는 재생을 다시 켜지 않는다', async () => {
  const video = fakeVideo();
  const { made, getHls } = fakeHls();
  attachStream(video, '/a', { getHls, autoplay: true });
  await flush();
  video.paused = true;
  made[0].emit('error', mediaError);
  assert.equal(video.plays, 1);
});

test('치명적이지 않은 오류는 hls.js 에 맡긴다', async () => {
  const { made, getHls } = fakeHls();
  const s = attachStream(fakeVideo(), '/a', { getHls });
  await flush();
  made[0].emit('error', { ...netError, fatal: false });
  assert.equal(s.active, true);
  assert.deepEqual(made[0].calls, ['load:/a', 'attach']);
});

test('라이브 여부는 재생목록에서 읽는다', async () => {
  const { made, getHls } = fakeHls();
  const seen = [];
  attachStream(fakeVideo(), '/a', { getHls, onLive: (v) => seen.push(v) });
  await flush();
  made[0].emit('level', { details: { live: true } });
  made[0].emit('level', { details: { live: false } });
  assert.deepEqual(seen, [true, false]);
});

test('첫 화면이 제때 안 나오면 실패, 나오면 시간 제한은 풀린다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { getHls } = fakeHls();
  const log = [];
  const opts = (n) => ({
    getHls, startTimeoutMs: 5000, onStarted: () => log.push(`start${n}`), onFail: (r) => log.push(`${r}${n}`),
  });
  const ok = fakeVideo();
  attachStream(ok, '/ok', opts(1));
  attachStream(fakeVideo(), '/slow', opts(2));
  await flush();
  ok.dispatchEvent(new Event('loadeddata'));
  t.mock.timers.tick(5000);
  assert.deepEqual(log, ['start1', 'start_timeout2']);
});

test('hls.js 가 없으면 네이티브 HLS, 그것도 없으면 실패를 알린다', async () => {
  const none = async () => null;
  const video = fakeVideo({ native: true });
  const s = attachStream(video, '/a', { getHls: none });
  assert.equal((await s.ready).engine, 'native');
  assert.equal(video.src, '/a');

  const fails = [];
  const bad = attachStream(fakeVideo(), '/a', { getHls: none, onFail: (r) => fails.push(r) });
  assert.equal((await bad.ready).ok, false);
  assert.deepEqual(fails, ['hls_unsupported']);
});

test('src 가 없으면 이전 스트림만 떼고 no_source', async () => {
  const video = fakeVideo();
  const { made, getHls } = fakeHls();
  attachStream(video, '/a', { getHls });
  await flush();
  const s = attachStream(video, null, { getHls });
  assert.equal((await s.ready).reason, 'no_source');
  assert.equal(made[0].destroyed, true);
});

test('미리보기: 실패하면 다음 추천 채널로, 최대 3개까지만', () => {
  const tried = [];
  const moves = [];
  let exhausted = null;
  startPreview(['a', 'b', 'c', 'd', 'e'], (ch, onFail) => { tried.push(ch); onFail('x'); }, {
    onNext: (from, to) => moves.push(`${from}>${to}`),
    onExhausted: (last) => { exhausted = last; },
  });
  assert.deepEqual(tried, ['a', 'b', 'c', 'd']);
  assert.deepEqual(moves, ['a>b', 'b>c', 'c>d']);
  assert.equal(exhausted, 'd');
});

test('미리보기: 사용자가 다른 채널을 고르면 다음 채널을 시도하지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const video = fakeVideo();
  const { getHls } = fakeHls();
  const tried = [];
  startPreview(['a', 'b'], (ch, onFail) => {
    tried.push(ch);
    attachStream(video, `/${ch}`, { owner: 'preview', getHls, startTimeoutMs: 5000, onFail });
  });
  await flush();
  const mine = attachStream(video, '/mine', { owner: 'user', getHls });
  await flush();
  t.mock.timers.tick(20_000);
  assert.deepEqual([tried, mine.active], [['a'], true]);
});
