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
