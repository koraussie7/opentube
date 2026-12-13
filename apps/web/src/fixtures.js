/**
 * src/fixtures.js — T3 Mock 데이터.
 *
 * **정직성 규칙**: 이 데이터는 **가짜**다. 영상은 없고, `src` 는 비어 있다.
 * UI 가 "재생된다"고 착각하게 만들지 않기 위해 플레이어는 `src` 부재를 화면에 표시한다.
 * T2(스토리지)에서 `/api/videos` 로 교체한다.
 */

export const FIXTURE_VIDEOS = [
  {
    id: 'v1',
    contentId: 'blake3:0000',
    title: '로컬 우선 비디오 — 왜 P2P는 가속기여야 하는가',
    channel: { handle: '@nowhere', title: 'OpenTube Dev' },
    durationSec: 742,
    views: 12345,
    publishedAt: '2026-12-01T09:00:00Z',
    src: null, // 실제 파일 없음
    captions: null,
    chapters: [
      { start: 0, title: '왜 로컬 우선인가' },
      { start: 121, title: '시드 0 재생 보장' },
      { start: 360, title: 'HLS 폴백' },
      { start: 590, title: '측정 방법' },
    ],
  },
  {
    id: 'v2',
    contentId: 'blake3:0001',
    title: 'moq-relay 없이 로컬에서 라이브 띄우기',
    channel: { handle: '@nowhere', title: 'OpenTube Dev' },
    durationSec: 305,
    views: 987,
    publishedAt: '2026-12-05T13:30:00Z',
    src: null,
    captions: null,
    chapters: [{ start: 0, title: '준비' }],
  },
  {
    id: 'v3',
    contentId: 'blake3:0002',
    title: '키보드로만 유튜브 보기 — J/K/L 그리고 T',
    channel: { handle: '@keys', title: 'Keyboard First' },
    durationSec: 128,
    views: 43210,
    publishedAt: '2026-11-20T00:00:00Z',
    src: null,
    captions: null,
    chapters: [],
  },
  {
    id: 'v4',
    contentId: 'blake3:0003',
    title: '자막이 없는 영상에 자막을 붙이는 순서',
    channel: { handle: '@subs', title: 'Caption Lab' },
    durationSec: 2400,
    views: 12,
    publishedAt: '2026-12-10T18:45:00Z',
    src: null,
    captions: null,
    chapters: [{ start: 0, title: '도입' }],
  },
];

/** 테스트·개발에서 쓰는 샘플 WebVTT. */
export const FIXTURE_VTT = `WEBVTT

00:00:00.000 --> 00:00:02.500
첫 번째 자막입니다.

00:00:02.500 --> 00:00:05.000
두 번째 자막입니다.
`;

export function findVideo(id) {
  return FIXTURE_VIDEOS.find((v) => v.id === id) ?? null;
}

/** 현재 영상 기준 "다음 영상" 목록(자기 제외). */
export function upNext(id, limit = 3) {
  return FIXTURE_VIDEOS.filter((v) => v.id !== id).slice(0, limit);
}
