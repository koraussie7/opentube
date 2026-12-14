/**
 * server/test/iptv.test.js — M3U 파서 (Madhyam m3u.rs 이식) 계약 테스트.
 *
 * 원본 Rust 테스트가 검증하던 케이스를 그대로 옮겼다 + 실제 iptv-org 형태.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExtinf, splitPipeHeaders, parseM3u, toChannel } from '../src/iptv/m3u.js';

test('parseExtinf — 인용부호 안의 쉼표는 제목 구분자가 아니다', () => {
  const { duration, attrs, title } = parseExtinf('-1 group-title="News, Sport",CNN');
  assert.equal(duration, -1);
  assert.equal(title, 'CNN');
  assert.deepEqual(attrs, [['group-title', 'News, Sport']]);
});

test('parseExtinf — 여러 속성 + tvg-id', () => {
  const { attrs, title } = parseExtinf(
    '-1 tvg-id="bbc1.uk" tvg-logo="http://l.png" group-title="UK",BBC One',
  );
  assert.equal(title, 'BBC One');
  const map = Object.fromEntries(attrs);
  assert.equal(map['tvg-id'], 'bbc1.uk');
  assert.equal(map['tvg-logo'], 'http://l.png');
  assert.equal(map['group-title'], 'UK');
});

test('parseExtinf — 값 없는 플래그 속성(radio)', () => {
  const { attrs } = parseExtinf('-1 radio tvg-id="x",Station');
  assert.deepEqual(attrs.find(([k]) => k === 'radio'), ['radio', '']);
});

test('parseExtinf — 단일 인용부호도 허용', () => {
  const { attrs, title } = parseExtinf("-1 group-title='KR, Seoul',Seoul TV");
  assert.equal(title, 'Seoul TV');
  assert.equal(Object.fromEntries(attrs)['group-title'], 'KR, Seoul');
});

test('splitPipeHeaders — Kodi 헤더 옵션 분리', () => {
  const { url, headers } = splitPipeHeaders('http://h/1.ts|User-Agent=Other&Referer=http://x/');
  assert.equal(url, 'http://h/1.ts');
  assert.deepEqual(headers, [
    ['user-agent', 'Other'],
    ['referer', 'http://x/'],
  ]);
});

test('parseM3u — 헤더 속성 + 엔트리 조립', () => {
  const text = [
    '#EXTM3U url-tvg="http://epg.xml" x-tvg-url="http://epg2.xml"',
    '#EXTINF:-1 tvg-id="a" tvg-logo="http://a.png" group-title="News",A Channel',
    'http://h/a.m3u8',
    '#EXTINF:-1 group-title="Sport",B Channel',
    'http://h/b.m3u8',
  ].join('\n');
  const { header, entries } = parseM3u(text);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, 'A Channel');
  assert.equal(entries[0].tvgId, 'a');
  assert.equal(entries[0].logo, 'http://a.png');
  assert.equal(entries[1].group, 'Sport');
  assert.ok(header.attrs.some(([k]) => k === 'url-tvg'));
});

test('parseM3u — #EXTGRP / #EXTVLCOPT 가 엔트리에 반영', () => {
  const text = [
    '#EXTM3U',
    '#EXTGRP:Fallback',
    '#EXTVLCOPT:http-user-agent=Mozilla/5.0',
    '#EXTVLCOPT:http-referrer=http://site/',
    '#EXTINF:-1,C',
    'http://h/c.m3u8',
  ].join('\n');
  const { entries } = parseM3u(text);
  assert.equal(entries[0].group, 'Fallback');
  assert.equal(entries[0].userAgent, 'Mozilla/5.0');
  assert.equal(entries[0].referrer, 'http://site/');
});

test('parseM3u — 옵션은 #EXTINF 뒤에 와도 적용', () => {
  const text = [
    '#EXTM3U',
    '#EXTINF:-1,D',
    '#EXTVLCOPT:http-user-agent=UA',
    'http://h/d.m3u8',
  ].join('\n');
  const { entries } = parseM3u(text);
  assert.equal(entries[0].userAgent, 'UA');
});

test('parseM3u — garbage tolerance: 고아 URL 과 미지 태그는 건너뛴다', () => {
  const text = [
    '#EXTM3U',
    'http://orphan/no-extinf.m3u8', // #EXTINF 없음 → 버림
    '#SOMETHING:weird',
    '#EXTINF:-1,E',
    'not-a-url', // http(s) 아님 → 버림
    '#EXTINF:-1,F',
    'http://h/f.m3u8',
  ].join('\n');
  const { entries } = parseM3u(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, 'F');
});

test('parseM3u — BOM + CRLF 처리', () => {
  const text = '\ufeff#EXTM3U\r\n#EXTINF:-1,G\r\nhttp://h/g.m3u8\r\n';
  const { entries } = parseM3u(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, 'G');
});

test('parseM3u — 쿼리스트링 있는 URL 보존', () => {
  const text = '#EXTM3U\n#EXTINF:-1,H\nhttp://h/h.m3u8?token=abc&x=1\n';
  const { entries } = parseM3u(text);
  assert.equal(entries[0].url, 'http://h/h.m3u8?token=abc&x=1');
});

test('toChannel — 프록시 필요 여부 판정 + 안정적 id', () => {
  const e = { name: 'X', group: 'G', logo: '', tvgId: 'x', url: 'http://h/x.m3u8', referrer: 'http://r/', userAgent: '' };
  const c = toChannel(e, 3);
  assert.equal(c.needsProxy, true);
  assert.equal(c.name, 'X');
  assert.equal(c.group, 'G');
  // 같은 입력이면 같은 id (재렌더 시 키 안정성)
  assert.equal(toChannel(e, 3).id, c.id);
});

test('toChannel — referrer/UA 없으면 needsProxy=false', () => {
  const e = { name: 'Y', group: 'G', logo: '', tvgId: '', url: 'http://h/y.m3u8', referrer: '', userAgent: '' };
  assert.equal(toChannel(e, 0).needsProxy, false);
});

test('parseM3u — 실제 iptv-org 첫 몇 줄 형태', () => {
  const text = [
    '#EXTM3U x-tvg-url="https://iptv-org.github.io/epg/guides/us.xml"',
    '#EXTINF:-1 tvg-id="ABC.us" tvg-logo="https://i.imgur.com/x.png" group-title="United States",ABC',
    'https://example.com/abc/index.m3u8',
  ].join('\n');
  const { entries } = parseM3u(text);
  assert.equal(entries[0].tvgId, 'ABC.us');
  assert.equal(entries[0].group, 'United States');
  assert.match(entries[0].url, /^https:\/\/.*\.m3u8$/);
});
