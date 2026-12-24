-- 0004_content_blake3.sql — LocalPeer 교차 참조용 BLAKE3 (NULL 허용)
--
-- 왜 별도 컬럼인가 (docs/PLAN-LOCALPEER-BRIDGE.md §2)
--   · videos.content_id 는 0002 에서 `CHECK (content_id LIKE 'sha256:%')` 이다.
--     SQLite 는 기존 CHECK 를 수정할 수 없고, 테이블 재작성은 운영 DB 에서 위험하다.
--   · LocalPeer 는 BLAKE3 주소를 쓴다(#watch/<blake3>, LP1-... 키).
--   · 따라서 canonical content_id(sha256)는 그대로 두고, BLAKE3 값만 **선택 컬럼**에 병기한다.
--   · 기존 행은 NULL — LocalPeer 링크는 값이 있을 때만 만들어진다(빈 링크 금지).
ALTER TABLE videos ADD COLUMN content_blake3 TEXT;

CREATE INDEX IF NOT EXISTS idx_videos_blake3
  ON videos(content_blake3) WHERE content_blake3 IS NOT NULL;

-- 재실행 시 scripts/migrate.js 가 duplicate column name 을 감지해 skip 한다.
