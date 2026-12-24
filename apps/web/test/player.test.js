/**
 * test/player.test.js — 플레이어 상태 전이.
 *
 * 핵심: 소스가 없으면 "재생되는 척"하지 않는다(unavailable + note).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer } from '../src/player.js';

test('소스 없으면 unavailable 이고 togglePlay 는 상태를 바꾸지 않는다', () => {
  const p = createPlayer({ duration: 100, src: null });
  assert.equal(p.state.play, 'unavailable');
  assert.equal(p.state.note, 'no_source');
  p.togglePlay();
  assert.equal(p.state.play, 'unavailable');
  assert.equal(p.state.note, 'no_source');
});

test('소스가 있으면 idle → playing → paused', () => {
  const p = createPlayer({ duration: 100, src: '/v.mp4' });
  assert.equal(p.state.play, 'idle');
  p.togglePlay();
  assert.equal(p.state.play, 'playing');
  p.togglePlay();
  assert.equal(p.state.play, 'paused');
});

test('seek 는 0..duration 으로 클램프된다', () => {
  const p = createPlayer({ duration: 60, src: '/v.mp4' });
  p.seekDelta(-10);
  assert.equal(p.state.time, 0);
  p.seekDelta(999);
  assert.equal(p.state.time, 60);
  p.seekTo(30);
  assert.equal(p.state.time, 30);
});

test('프레임 이동은 1/30초', () => {
  const p = createPlayer({ duration: 10, src: '/v.mp4' });
  p.seekTo(1);
  p.frame(1);
  assert.ok(Math.abs(p.state.time - (1 + 1 / 30)) < 1e-9);
  p.frame(-1);
  assert.ok(Math.abs(p.state.time - 1) < 1e-9);
});

test('tick 은 재생 중일 때만 시간을 진행한다', () => {
  const p = createPlayer({ duration: 10, src: '/v.mp4' });
  p.tick(1);
  assert.equal(p.state.time, 0, 'idle 이면 진행 없음');
  p.togglePlay();
  p.tick(1.5);
  assert.equal(p.state.time, 1.5);
});

test('극장/자막/자동재생/PiP 토글', () => {
  const p = createPlayer({ duration: 10, src: '/v.mp4' });
  assert.equal(p.toggleTheater(), true);
  assert.equal(p.toggleTheater(), false);
  assert.equal(p.toggleCaptions(), true);
  assert.equal(p.toggleAutoplay(), true);
  assert.equal(p.togglePip(), true);
});

test('load: src 가 생기면 unavailable → idle, 없으면 다시 unavailable', () => {
  const p = createPlayer({ duration: 10, src: null });
  assert.equal(p.state.play, 'unavailable');
  p.load({ src: '/media/v1/index.m3u8', duration: 42 });
  assert.equal(p.state.play, 'idle');
  assert.equal(p.state.duration, 42);
  assert.equal(p.state.note, null);
  p.load({ src: null });
  assert.equal(p.state.play, 'unavailable');
  assert.equal(p.state.note, 'no_source');
});

test('load: 0/NaN duration 은 기존 값을 덮어쓰지 않는다', () => {
  const p = createPlayer({ duration: 10, src: '/v.mp4' });
  p.load({ src: '/v.mp4', duration: 0 });
  assert.equal(p.state.duration, 10);
  p.load({ src: '/v.mp4', duration: NaN });
  assert.equal(p.state.duration, 10);
});

test('syncTime 은 받아 적기만 한다 — 길이로 자르지 않고 이동으로 세지 않는다', () => {
  // 회귀: 카탈로그의 6초 길이가 남은 채 라이브를 틀면 6초로 되감겨 멈췄다.
  const p = createPlayer({ duration: 6, src: '/v.mp4' });
  p.syncTime(75);
  assert.equal(p.state.time, 75);
  assert.equal(p.state.seeks, 0);
  p.seekTo(3);
  assert.deepEqual([p.state.time, p.state.seeks], [3, 1]);
});

test('라이브: 이전 길이를 물려받지 않고, 되감기·이동을 무시한다', () => {
  const p = createPlayer({ duration: 6, src: '/v.mp4' });
  p.load({ src: '/live', live: true, duration: 6 });
  assert.deepEqual([p.state.live, p.state.duration], [true, 0]);
  p.syncTime(40);
  p.seekDelta(-10);
  p.seekTo(0);
  p.frame(-1);
  p.setDuration(75);
  assert.deepEqual([p.state.time, p.state.seeks, p.state.duration], [40, 0, 0]);
});

test('setLive(false): 재생목록이 녹화본이면 길이와 이동이 다시 된다', () => {
  const p = createPlayer({ src: '/x' });
  p.load({ src: '/x', live: true });
  p.setLive(false);
  p.setDuration(75);
  p.seekTo(30);
  assert.deepEqual([p.state.duration, p.state.time, p.state.seeks], [75, 30, 1]);
});

test('syncPlaying: 실제 재생 상태를 따르고, 소스가 없으면 무시한다', () => {
  const p = createPlayer({ src: '/x' });
  p.syncPlaying(false);
  assert.equal(p.state.play, 'idle', '재생 전의 정지 신호는 무시');
  p.syncPlaying(true);
  assert.equal(p.state.play, 'playing');
  p.syncPlaying(false);
  assert.equal(p.state.play, 'paused');
  p.load({ src: null });
  p.syncPlaying(true);
  assert.equal(p.state.play, 'unavailable');
});

test('subscribe 는 즉시 1회 호출되고 이후 변경마다 호출된다', () => {
  const p = createPlayer({ duration: 10, src: '/v.mp4' });
  let calls = 0;
  const off = p.subscribe(() => { calls += 1; });
  assert.equal(calls, 1);
  p.togglePlay();
  p.seekTo(3);
  assert.equal(calls, 3);
  off();
  p.seekTo(4);
  assert.equal(calls, 3, '해제 후에는 호출 없음');
});
