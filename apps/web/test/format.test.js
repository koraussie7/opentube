/**
 * test/format.test.js — 표시 문자열·챕터 판정·WebVTT 파싱.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTime, formatViews, formatDate, chapterAt, parseVttTime, parseVtt,
} from '../src/format.js';
import { FIXTURE_VTT } from '../src/fixtures.js';

test('formatTime: 분/시 경계', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(59), '0:59');
  assert.equal(formatTime(61), '1:01');
  assert.equal(formatTime(3599), '59:59');
  assert.equal(formatTime(3600), '1:00:00');
  assert.equal(formatTime(3661), '1:01:01');
  assert.equal(formatTime(NaN), '0:00');
  assert.equal(formatTime(-5), '0:00');
});

test('formatViews: 한국어 축약', () => {
  assert.equal(formatViews(12), '12');
  assert.equal(formatViews(1234), '1,234');
  assert.equal(formatViews(12_345), '1.2만');
  assert.equal(formatViews(10_000), '1만');
  assert.equal(formatViews(123_456_789), '1.2억');
  assert.equal(formatViews(0), '0');
});

test('formatDate', () => {
  assert.equal(formatDate('2026-12-13T00:00:00Z').length > 0, true);
  assert.equal(formatDate('not-a-date'), '');
});

test('chapterAt: 구간 판정', () => {
  const ch = [
    { start: 0, title: 'A' },
    { start: 121, title: 'B' },
    { start: 360, title: 'C' },
  ];
  assert.equal(chapterAt(ch, 0).index, 0);
  assert.equal(chapterAt(ch, 120.9).index, 0);
  assert.equal(chapterAt(ch, 121).index, 1);
  assert.equal(chapterAt(ch, 500).index, 2);
  assert.equal(chapterAt([], 10).index, -1);
  assert.equal(chapterAt(ch, 10).chapter.title, 'A');
});

test('parseVttTime', () => {
  assert.equal(parseVttTime('00:00:01.500'), 1.5);
  assert.equal(parseVttTime('01:02:03.250'), 3723.25);
  assert.equal(parseVttTime('bad'), null);
});

test('parseVtt: 큐 파싱', () => {
  const cues = parseVtt(FIXTURE_VTT);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].start, 0);
  assert.equal(cues[0].end, 2.5);
  assert.equal(cues[0].text, '첫 번째 자막입니다.');
  assert.equal(cues[1].start, 2.5);
});

test('parseVtt: 깨진 블록은 버린다', () => {
  const bad = `WEBVTT\n\nnot a time --> x\nhello\n`;
  assert.equal(parseVtt(bad).length, 0);
});
