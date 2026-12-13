-- 0001_init.sql — OpenTube 기본 스키마 (T0)
--
-- 설계 규칙
--  1) content_id = 'blake3:' || <hex>  — 영상 바이트의 단일 주소. Arweave 없음.
--  2) 미디어 원본 경로는 media_path 하나. 파생물(HLS)은 derived_prefix 아래.
--  3) 정산·권한은 여기 두지 않는다(별도 테이블, 후속 마이그레이션).

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  handle        TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS channels (
  id            TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  handle        TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_channels_owner ON channels(owner_user_id);

CREATE TABLE IF NOT EXISTS videos (
  id            TEXT PRIMARY KEY,
  channel_id    TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  -- 'blake3:<hex>' — 원본 바이트 해시. 재계산 시 반드시 일치해야 한다.
  content_id    TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  duration_ms   INTEGER,
  -- 원본(마스터) 위치. 한 곳만 허용.
  media_path    TEXT NOT NULL,
  -- 파생물(HLS 세그먼트·매니페스트) 접두 경로
  derived_prefix TEXT,
  visibility    TEXT NOT NULL DEFAULT 'private'
                CHECK (visibility IN ('private','unlisted','public')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_videos_channel ON videos(channel_id);
CREATE INDEX IF NOT EXISTS idx_videos_created ON videos(created_at DESC);

-- 라이브 방송(T1). relay 는 이 테이블을 모른다 — 권한은 JWT 로만 전달.
CREATE TABLE IF NOT EXISTS live_broadcasts (
  id            TEXT PRIMARY KEY,
  channel_id    TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  jti           TEXT NOT NULL UNIQUE,
  started_at    TEXT,
  ended_at      TEXT
);

-- 보관 등급(T6). 영구 보관을 약속하지 않는다 — 등급·만료일만 노출.
CREATE TABLE IF NOT EXISTS retention (
  video_id      TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
  tier          TEXT NOT NULL DEFAULT 'hot' CHECK (tier IN ('hot','cold')),
  expires_at    TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 검색(T5): FTS5. 한국어 토크나이저가 없으면 trigram.
CREATE VIRTUAL TABLE IF NOT EXISTS videos_fts USING fts5(
  title,
  video_id UNINDEXED,
  tokenize = 'unicode61'
);
