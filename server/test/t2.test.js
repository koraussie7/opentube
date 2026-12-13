/**
 * server/test/t2.test.js — T2 완료 기준.
 *
 * VERSIONS/PLAN T2:
 *   ① 업로드 → HLS 생성 → 재생 가능한 플레이리스트
 *   ② content_id 재계산 일치 (원본 바이트 해시)
 *   ③ 원본 다운로드 크기·해시 헤더 일치
 *   ④ 매니페스트에 파생물 해시가 실린다
 *   ⑤ 경로 탈출(..) 차단
 *   ⑥ 중복 업로드는 409 + 기존 id
 *   ⑦ 빈 업로드는 400(빈 200 금지)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const dir = mkdtempSync(join(tmpdir(), 'opentube-t2-'));
process.env.NODE_ENV = 'test';
process.env.OPENTUBE_DB = join(dir, 't2.db');
process.env.OPENTUBE_MEDIA = join(dir, 'media');
process.env.OPENTUBE_HLS_SEGMENT = '1';

const { app } = await import('../src/index.js');
const { hashFile } = await import('../src/content-id.js');
const { safeJoin, ORIGINALS } = await import('../src/media.js');

/** 테스트용 원본 영상(fixture). ffmpeg 이 없으면 이 테스트는 skip 이 아니라 fail 이어야 한다. */
function makeFixture(path) {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', path,
  ], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`fixture ffmpeg failed: ${r.stderr}`);
  return path;
}

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const fixture = makeFixture(join(dir, 'src.mp4'));
const bytes = readFileSync(fixture);
const expectSha = createHash('sha256').update(bytes).digest('hex');

async function upload(id, buf, title = 'T2 test') {
  return fetch(`${base}/api/videos?id=${id}&title=${encodeURIComponent(title)}&filename=src.mp4`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: buf,
  });
}

test('upload → HLS 생성 + content_id 일치', async () => {
  const res = await upload('v_t2', bytes);
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.video.contentId, `sha256:${expectSha}`);
  assert.equal(body.transcode_error, null, 'HLS 생성 실패 없음');
  assert.ok(body.hls, 'hls 정보 존재');
  assert.ok(body.hls.segments >= 2, `세그먼트 수 ${body.hls.segments}`);
  assert.ok(body.video.poster, '포스터 생성');
});

test('HLS 플레이리스트 서빙 + 세그먼트 응답', async () => {
  const pl = await fetch(`${base}/media/v_t2/index.m3u8`);
  assert.equal(pl.status, 200);
  assert.match(pl.headers.get('content-type'), /mpegurl/);
  const text = await pl.text();
  assert.ok(text.startsWith('#EXTM3U'), '유효한 m3u8');
  assert.ok(text.includes('.m4s'), '세그먼트 참조');

  // 세그먼트 파일명은 ffmpeg 가 정한다(seg0.m4s 가 아닐 수 있다) → 플레이리스트에서 고른다.
  const firstSeg = text.split('\n').find((l) => l.trim().endsWith('.m4s'));
  assert.ok(firstSeg, 'playlist 에 세그먼트 라인 존재');
  const seg = await fetch(`${base}/media/v_t2/${firstSeg.trim()}`);
  assert.equal(seg.status, 200);
  const segBytes = Buffer.from(await seg.arrayBuffer());
  assert.ok(segBytes.length > 0, `${firstSeg} 가 비어있다`);
});

test('원본 다운로드: 크기·해시 헤더 일치', async () => {
  const res = await fetch(`${base}/api/videos/v_t2/original`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), String(bytes.length));
  assert.equal(res.headers.get('x-content-sha256'), expectSha);
  const got = Buffer.from(await res.arrayBuffer());
  assert.equal(getHash(got), expectSha, '다운로드 바이트가 원본과 동일');
});

test('매니페스트: 파생물 해시 포함', async () => {
  const m = await fetch(`${base}/api/videos/v_t2/manifest`).then((r) => r.json());
  assert.equal(m.content_id, `sha256:${expectSha}`);
  assert.equal(m.original.sha256, expectSha);
  const kinds = new Set(m.derived.map((d) => d.kind));
  for (const k of ['init', 'segment', 'playlist']) assert.ok(kinds.has(k), `missing ${k}`);
  for (const d of m.derived) assert.match(d.sha256, /^[0-9a-f]{64}$/);
});

test('스토리지 health: 원본 1개·파생물 존재', async () => {
  const h = await fetch(`${base}/api/storage/health`).then((r) => r.json());
  assert.equal(h.ok, true, JSON.stringify(h.problems));
});

test('중복 업로드는 409 + 기존 id', async () => {
  const res = await upload('v_t2_dup', bytes);
  assert.equal(res.status, 409);
  const b = await res.json();
  assert.equal(b.existing_id, 'v_t2');
  assert.equal(b.content_id, `sha256:${expectSha}`);
});

test('빈 업로드는 400 (빈 200 금지)', async () => {
  const res = await upload('v_empty', Buffer.alloc(0));
  assert.equal(res.status, 400);
  // DB 에 행이 만들어지지 않아야 한다.
  const one = await fetch(`${base}/api/videos/v_empty`);
  assert.equal(one.status, 404);
});

test('경로 탈출 차단', async () => {
  assert.equal(safeJoin(ORIGINALS, '../etc/passwd'), null);
  assert.equal(safeJoin(ORIGINALS, 'a/../../b'), null);
  const res = await fetch(`${base}/media/v_t2/..%2F..%2Fetc%2Fpasswd`);
  assert.ok(res.status === 404 || res.status === 400, `status ${res.status}`);
});

test('목록·검색', async () => {
  const list = await fetch(`${base}/api/videos`).then((r) => r.json());
  assert.equal(list.videos.length, 1);
  assert.equal(list.videos[0].id, 'v_t2');

  const found = await fetch(`${base}/api/videos?q=T2`).then((r) => r.json());
  assert.equal(found.videos.length, 1, 'FTS 제목 검색');
});

test('hashFile 스트리밍 = 업로드 시 해시', async () => {
  assert.equal(await hashFile(fixture), `sha256:${expectSha}`);
});

test('db 스키마: content_id CHECK 는 sha256 만 허용', async () => {
  const { openDb } = await import('../../scripts/migrate.js');
  const db = openDb();
  assert.throws(
    () => db.prepare(`INSERT INTO videos (id, channel_id, content_id, title, media_path)
                      VALUES ('x', 'c_default', 'blake3:abc', 't', 'p')`).run(),
    /CHECK/i,
  );
  db.close();
});

function getHash(buf) {
  return createHash('sha256').update(buf).digest('hex');
}
