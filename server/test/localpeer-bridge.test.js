/**
 * server/test/localpeer-bridge.test.js — LocalPeer 브리지 계약
 *
 * 고정하는 것 (docs/PLAN-LOCALPEER-BRIDGE.md §2·§3):
 *   · content_id CHECK(sha256) 는 그대로다 — 0004 는 **컬럼 추가만** 한다
 *   · content_blake3 는 NULL 허용 (기존 행 무회귀)
 *   · localpeer:// URL 은 값이 있을 때만 만든다
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const dir = new URL('../../db/migrations/', import.meta.url);

function freshDb() {
  const db = new DatabaseSync(':memory:');
  for (const f of ['0001_init.sql', '0002_t2_storage.sql', '0004_content_blake3.sql']) {
    db.exec(readFileSync(new URL(f, dir), 'utf8'));
  }
  return db;
}

test('0004 — content_blake3 컬럼이 추가된다', () => {
  const db = freshDb();
  const cols = db.prepare("select name from pragma_table_info('videos')").all().map((r) => r.name);
  assert.ok(cols.includes('content_id'));
  assert.ok(cols.includes('content_blake3'));
  db.close();
});

test('0004 — content_id 의 sha256 CHECK 는 유지된다', () => {
  const db = freshDb();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO users (id, handle, display_name, created_at) VALUES (?,?,?,?)')
    .run('u1', 'h', 'U', now);
  db.prepare('INSERT INTO channels (id, owner_user_id, handle, title, created_at) VALUES (?,?,?,?,?)')
    .run('c1', 'u1', 'hc', 'C', now);

  const insert = (id, cid) =>
    db.prepare(
      `INSERT INTO videos (id, channel_id, content_id, title, media_path, size_bytes, mime, created_at)
       VALUES (?, ?, ?, 't', '/x.mp4', 1, 'video/mp4', ?)`
    ).run(id, 'c1', cid, now);

  // blake3 형태를 content_id 에 넣으면 여전히 거부된다(별도 컬럼을 쓰라는 계약).
  assert.throws(() => insert('bad', 'blake3:abcd'), /CHECK|constraint/i);
  // sha256 은 통과하고, content_blake3 는 별도 컬럼으로 채운다.
  insert('v3', 'sha256:' + 'a'.repeat(64));
  db.prepare('UPDATE videos SET content_blake3 = ? WHERE id = ?').run('blake3:' + 'b'.repeat(64), 'v3');
  const row = db.prepare('select content_id, content_blake3 from videos').get();
  assert.match(row.content_id, /^sha256:/);
  assert.match(row.content_blake3, /^blake3:/);
  db.close();
});

test('기존 행은 content_blake3 NULL — 링크 미생성 조건', () => {
  const db = freshDb();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO users (id, handle, display_name, created_at) VALUES (?,?,?,?)').run('u2', 'h2', 'U', now);
  db.prepare('INSERT INTO channels (id, owner_user_id, handle, title, created_at) VALUES (?,?,?,?,?)').run('c2', 'u2', 'h2c', 'C', now);
  db.prepare(
    `INSERT INTO videos (id, channel_id, content_id, title, media_path, size_bytes, mime, created_at)
     VALUES ('v2','c2','sha256:${'c'.repeat(64)}','t','/y.mp4',1,'video/mp4',?)`
  ).run(now);
  const row = db.prepare('select content_blake3 from videos').get();
  assert.equal(row.content_blake3, null);
  db.close();
});

/** UI 가 쓰는 링크 생성 규칙 — 값이 없으면 href 를 만들지 않는다. */
export function localpeerUrl(blake3) {
  if (typeof blake3 !== 'string' || blake3.length === 0) return null;
  return `localpeer://watch/${encodeURIComponent(blake3)}`;
}

test('localpeerUrl — 값이 있을 때만 링크, 없으면 null', () => {
  assert.equal(localpeerUrl(null), null);
  assert.equal(localpeerUrl(''), null);
  assert.equal(localpeerUrl(undefined), null);
  assert.equal(localpeerUrl('blake3:' + 'd'.repeat(64)), `localpeer://watch/${encodeURIComponent('blake3:' + 'd'.repeat(64))}`);
});
