/**
 * server/test/p1-proposals.test.js — P1 완료 기준 (PLAN-AGENT-PUBLISHER §6, #1~#3).
 *
 *  ① proposals CRUD: pending → approved 전이, 재승인 409
 *  ② 승인 후 FTS: 제목 변경 시 videos_fts 검색에 새 단어가 걸린다
 *  ③ 챕터 승인: video_chapters 행 생성 + 시작순 정렬
 *
 * DB 는 실제 sqlite(`node:sqlite`) + **실제 마이그레이션 0001~0003** 을 쓴다.
 * videos 스키마는 0002 에서 재작성되므로(sha256 CHECK, poster_path 추가) 0001 만 보고
 * 컬럼을 지어내면 안 된다. 검색은 FTS5 MATCH 으로 **진짜 걸리는지**를 본다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = mkdtempSync(join(tmpdir(), 'opentube-p1-'));
const db = new DatabaseSync(join(dir, 'p1.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

for (const f of ['0001_init.sql', '0002_t2_storage.sql', '0003_agent_proposals.sql']) {
  db.exec(readFileSync(new URL(`../../db/migrations/${f}`, import.meta.url), 'utf8'));
}

const { createProposalRepo } = await import('../src/agents/proposals.js');

let seq = 0;
/** users → channels → videos 순으로 최소 행을 만든다(0001/0002 실제 스키마 그대로). */
function seedVideo(title) {
  seq += 1;
  const uid = `u${seq}`;
  const cid = `c${seq}`;
  const vid = `v${seq}`;
  const now = new Date().toISOString();
  // users: id, handle, display_name (email 컬럼 없음)
  db.prepare('INSERT INTO users (id, handle, display_name, created_at) VALUES (?,?,?,?)')
    .run(uid, `uh${seq}`, `User ${seq}`, now);
  db.prepare('INSERT INTO channels (id, owner_user_id, handle, title, created_at) VALUES (?,?,?,?,?)')
    .run(cid, uid, `h${seq}`, `ch${seq}`, now);
  db.prepare(
    `INSERT INTO videos (id, channel_id, content_id, title, media_path, size_bytes, mime, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(vid, cid, `sha256:${String(seq).padStart(64, '0')}`, title, `/x/${vid}.mp4`, 1, 'video/mp4', now);
  return vid;
}

/** FTS5 MATCH 로 실제 검색. videos_fts 는 title 만 색인하고 video_id 는 UNINDEXED 다. */
function search(word) {
  return db
    .prepare('SELECT v.id FROM videos_fts f JOIN videos v ON v.id = f.video_id WHERE videos_fts MATCH ?')
    .all(word);
}

test('#1 CRUD — pending → approved 전이, 재승인 409', () => {
  const vid = seedVideo('untitled upload');
  const repo = createProposalRepo(db);

  const p = repo.create({
    videoId: vid,
    kind: 'metadata',
    payload: { title: '서울 야경 4K 산책', description: '한강 야경', tags: ['서울', '야경'] },
    rationale: '파일명과 첫 60초 오디오에서 장소·시간대 추정',
  });
  assert.equal(p.status, 'pending');
  assert.equal(repo.list({ videoId: vid }).length, 1);

  const r = repo.approve(p.id);
  assert.deepEqual(r.applied, ['title']);
  assert.equal(repo.get(p.id).status, 'approved');

  try {
    repo.approve(p.id);
    assert.fail('재승인은 실패해야 한다');
  } catch (e) {
    assert.equal(e.code, 'conflict');
  }
});

test('#2 승인 후 FTS — 새 제목 단어가 검색에 걸린다', () => {
  const vid = seedVideo('clip-2024-1201');
  const repo = createProposalRepo(db);

  assert.equal(search('판교').length, 0, '승인 전에는 새 단어가 없다');

  const p = repo.create({ videoId: vid, kind: 'metadata', payload: { title: '판교 스타트업 오피스 투어' } });
  repo.approve(p.id); // → videos.title UPDATE → videos_fts_au 트리거 재색인

  const hits = search('판교');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, vid);
});

test('#2b 제목이 같으면 반영 0건 → skipped 로 보고', () => {
  const vid = seedVideo('같은 제목');
  const repo = createProposalRepo(db);
  const p = repo.create({ videoId: vid, kind: 'metadata', payload: { title: '같은 제목' } });
  const r = repo.approve(p.id);
  assert.deepEqual(r.applied, []);
  assert.deepEqual(r.skipped, ['title']);
});

test('#3 챕터 승인 — video_chapters 생성 + 시작순 정렬', () => {
  const vid = seedVideo('chapters test');
  const repo = createProposalRepo(db);
  const p = repo.create({
    videoId: vid,
    kind: 'chapters',
    payload: {
      chapters: [
        { start_ms: 90_000, title: '정리' },
        { start_ms: 0, title: '인트로' },
        { start_ms: 30_000, title: '본론' },
      ],
    },
  });
  const r = repo.approve(p.id);
  assert.deepEqual(r.applied, ['chapters']);

  const ch = repo.chapters(vid);
  assert.deepEqual(ch.map((c) => c.start_ms), [0, 30_000, 90_000]);
  assert.deepEqual(ch.map((c) => c.title), ['인트로', '본론', '정리']);
});

test('#3b 챕터 재승인은 기존 챕터를 교체한다', () => {
  const vid = seedVideo('replace chapters');
  const repo = createProposalRepo(db);
  repo.approve(repo.create({
    videoId: vid, kind: 'chapters',
    payload: { chapters: [{ start_ms: 0, title: 'A' }, { start_ms: 1000, title: 'B' }] },
  }).id);
  repo.approve(repo.create({
    videoId: vid, kind: 'chapters',
    payload: { chapters: [{ start_ms: 500, title: 'C' }] },
  }).id);
  assert.deepEqual(repo.chapters(vid).map((c) => c.title), ['C']);
});

test('거부 — status=rejected, 재거부 conflict, videos 무변경', () => {
  const vid = seedVideo('keep me');
  const repo = createProposalRepo(db);
  const p = repo.create({ videoId: vid, kind: 'metadata', payload: { title: '바뀌면 안 됨' } });
  const r = repo.reject(p.id, '톤이 안 맞음');
  assert.equal(r.status, 'rejected');
  assert.equal(db.prepare('SELECT title FROM videos WHERE id=?').get(vid).title, 'keep me');
  try {
    repo.reject(p.id);
    assert.fail('재거부는 실패해야 한다');
  } catch (e) {
    assert.equal(e.code, 'conflict');
  }
});

test('poster 승인 — 첫 후보 선택', () => {
  const vid = seedVideo('poster test');
  const repo = createProposalRepo(db);
  const p = repo.create({
    videoId: vid, kind: 'poster',
    payload: { candidates: [{ path: 'posters/a.jpg', at_ms: 5000 }, { path: 'posters/b.jpg', at_ms: 30000 }] },
  });
  const r = repo.approve(p.id);
  assert.deepEqual(r.applied, ['poster_path']);
  assert.equal(db.prepare('SELECT poster_path FROM videos WHERE id=?').get(vid).poster_path, 'posters/a.jpg');
});

test('kind 화이트리스트 — 알 수 없는 kind 거부', () => {
  const vid = seedVideo('kind test');
  const repo = createProposalRepo(db);
  assert.throws(() => repo.create({ videoId: vid, kind: 'evil', payload: {} }), /invalid kind/);
});
