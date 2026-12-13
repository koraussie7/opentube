/**
 * scripts/migrate.js — db/migrations/*.sql 을 순서대로 적용한다.
 *
 * **왜 better-sqlite3 가 아닌가**: Node 26 의 ABI(v147)에 대해 better-sqlite3 의
 * 프리빌드 바인딩이 없어 `npm install` 이 성공해도 런타임에 bindings 오류로 죽는다.
 * Node 20+ 내장 `node:sqlite` 는 네이티브 빌드가 필요 없고 API 도 동일 계열이다.
 *
 * 원칙
 *  - 적용 이력은 `_migrations` 테이블에 남긴다(재실행 안전).
 *  - 파일은 이름순(=번호순)으로만 적용한다.
 *  - 각 마이그레이션은 BEGIN/COMMIT 로 원자적으로.
 *  - DB 경로: $OPENTUBE_DB (기본 ./data/opentube.db)
 */
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
export const DB_PATH = process.env.OPENTUBE_DB || join(root, 'data', 'opentube.db');

export function openDb(path = DB_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

export function migrate(db, dir = join(root, 'db', 'migrations')) {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  const applied = new Set(
    db.prepare('SELECT name FROM _migrations').all().map((r) => r.name),
  );
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const done = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error(`migration ${file} failed: ${e.message}`);
    }
    done.push(file);
  }
  return done;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb();
  const done = migrate(db);
  console.log(done.length ? `applied: ${done.join(', ')}` : 'already up to date');
  console.log(`db: ${DB_PATH}`);
  db.close();
}
