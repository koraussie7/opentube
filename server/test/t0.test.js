/**
 * server/test/t0.test.js — T0 완료 기준.
 *
 * 통과해야 하는 것
 *  1) 마이그레이션이 비어있는 DB 에 적용되고, 두 번 실행해도 안전하다.
 *  2) content_id 형식이 `blake3:<hex>` 이고 검증 함수가 이를 인정/거부한다.
 *  3) 같은 바이트는 같은 content_id, 다른 바이트는 다른 content_id.
 *  4) /api/health 가 DB 마이그레이션 수를 보고한다.
 *  5) /api/live 가 501 로 "아직 없다"를 명시한다(빈 200 금지).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'test';
process.env.OPENTUBE_DB = join(mkdtempSync(join(tmpdir(), 'opentube-')), 'test.db');

const { openDb, migrate } = await import('../../scripts/migrate.js');
const { hashBuffer, isContentId, CONTENT_ID_PREFIX } = await import('../src/content-id.js');

test('migrate: applies and is idempotent', () => {
  const db = openDb();
  const first = migrate(db);
  assert.ok(first.length >= 1, 'at least one migration applied');
  const second = migrate(db);
  assert.deepEqual(second, [], 'second run applies nothing');
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => r.name);
  for (const t of ['users', 'channels', 'videos', 'live_broadcasts', 'retention', '_migrations']) {
    assert.ok(tables.includes(t), `missing table ${t}`);
  }
  db.close();
});

test('content_id: format and stability', () => {
  // Node 내장 해시(blake2b512)로 알고리즘 주입 경로를 검증한다.
  const a = hashBuffer(Buffer.from('hello'), { algo: 'blake2b512' });
  const b = hashBuffer(Buffer.from('hello'), { algo: 'blake2b512' });
  const c = hashBuffer(Buffer.from('hello!'), { algo: 'blake2b512' });
  assert.equal(a, b, 'same bytes → same id');
  assert.notEqual(a, c, 'different bytes → different id');
  assert.ok(a.startsWith(CONTENT_ID_PREFIX));
  assert.ok(isContentId(a), `id should validate: ${a}`);
  assert.ok(!isContentId('sha256:abc'), 'rejects other prefixes');
  assert.ok(!isContentId('blake3:xyz'), 'rejects non-hex');
});

test('api: health reports migrations, live is 501', async () => {
  const { app } = await import('../src/index.js');
  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.service, 'opentube');
    assert.ok(health.db.migrations >= 1);
    // Arweave 필드가 생기면 이 테스트가 실패한다(불변식 4).
    assert.equal(JSON.stringify(health).toLowerCase().includes('arweave'), false);

    const live = await fetch(`${base}/api/live`);
    assert.equal(live.status, 501);
    const body = await live.json();
    assert.equal(body.error, 'not_implemented');
  } finally {
    server.close();
  }
});
