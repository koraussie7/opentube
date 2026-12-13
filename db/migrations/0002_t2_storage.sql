-- 0002_t2_storage.sql — T2: 스토리지·HLS·매니페스트
--
-- 변경 요약
--  1) content_id 접두가 blake3 → sha256 으로 바뀐다(Node 내장 해시). CHECK 로 형식을 강제한다.
--  2) videos 에 content_id 계산 완료 시각·원본 크기·MIME·썸네일 경로를 추가한다.
--  3) video_segments: 파생물(HLS) 파일별 해시 목록. 매니페스트 export 의 실체.
--  4) videos_fts 에 트리거로 자동 색인(수동 INSERT 를 잊지 않도록).

-- SQLite 는 ADD COLUMN 에서 CHECK 를 붙일 수 없다 → 테이블 재작성.
CREATE TABLE videos_new (
  id             TEXT PRIMARY KEY,
  channel_id     TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  -- 'sha256:<64 hex>' — 원본 바이트 해시. 재계산 시 반드시 일치해야 한다.
  content_id     TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  duration_ms    INTEGER,
  -- 원본(마스터) 위치. 한 곳만 허용.
  media_path     TEXT NOT NULL,
  size_bytes     INTEGER,
  mime           TEXT,
  -- 파생물(HLS 세그먼트·매니페스트) 접두 경로
  derived_prefix TEXT,
  poster_path    TEXT,
  hashed_at      TEXT,
  visibility     TEXT NOT NULL DEFAULT 'private'
                 CHECK (visibility IN ('private','unlisted','public')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (content_id LIKE 'sha256:%')
);

INSERT INTO videos_new (id, channel_id, content_id, title, duration_ms, media_path,
                        derived_prefix, visibility, created_at)
SELECT id, channel_id, content_id, title, duration_ms, media_path,
       derived_prefix, visibility, created_at
FROM videos;

DROP TABLE videos;
ALTER TABLE videos_new RENAME TO videos;

CREATE INDEX idx_videos_channel ON videos(channel_id);
CREATE INDEX idx_videos_created ON videos(created_at DESC);

-- 파생 세그먼트. (video_id, path) 유일. sha256 은 파일 바이트 해시.
CREATE TABLE IF NOT EXISTS video_segments (
  video_id   TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  path       TEXT NOT NULL,              -- HLS 루트 기준 상대경로(init.mp4, seg0.m4s, index.m3u8)
  kind       TEXT NOT NULL CHECK (kind IN ('init','segment','playlist')),
  bytes      INTEGER NOT NULL,
  sha256     TEXT NOT NULL,
  PRIMARY KEY (video_id, path)
);

-- FTS 자동 색인: 검색에서 제목이 빠지는 "조용한 누락" 방지.
CREATE TRIGGER IF NOT EXISTS videos_fts_ai AFTER INSERT ON videos BEGIN
  INSERT INTO videos_fts (title, video_id) VALUES (new.title, new.id);
END;
CREATE TRIGGER IF NOT EXISTS videos_fts_au AFTER UPDATE OF title ON videos BEGIN
  DELETE FROM videos_fts WHERE video_id = old.id;
  INSERT INTO videos_fts (title, video_id) VALUES (new.title, new.id);
END;
CREATE TRIGGER IF NOT EXISTS videos_fts_ad AFTER DELETE ON videos BEGIN
  DELETE FROM videos_fts WHERE video_id = old.id;
END;

-- 기존 행이 있으면 색인을 채운다(보통 0행).
INSERT INTO videos_fts (title, video_id)
  SELECT v.title, v.id FROM videos v
  WHERE NOT EXISTS (SELECT 1 FROM videos_fts f WHERE f.video_id = v.id);
