-- 0003_agent_proposals.sql — 채널 운영 에이전트의 '제안 대기함' + 챕터.
--
-- 설계 원칙 (docs/PLAN-AGENT-PUBLISHER.md)
--  1) 제안은 적용 전 상태로 보관한다. 사람이 승인해야 videos 에 반영된다(자동 공개 금지).
--  2) 이 마이그레이션은 videos 테이블을 **건드리지 않는다** → 해시/매니페스트 계약 무회귀.
--  3) videos_fts 는 title 만 색인한다. 승인 시 videos.title 을 UPDATE 하면
--     0002 의 videos_fts_au 트리거가 자동 재색인한다(수동 INSERT 금지).
--  4) 챕터는 세그먼트(video_segments = HLS 청크)와 다른 개념이므로 별도 테이블.
--  5) 시간은 전부 epoch ms(INTEGER) — created_at/decided_at.
CREATE TABLE IF NOT EXISTS agent_proposals (
  id          TEXT PRIMARY KEY,
  video_id    TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('metadata','chapters','poster')),
  -- kind 별 JSON:
  --   metadata → {"title":string,"description":string,"tags":string[]}
  --   chapters → {"chapters":[{"start_ms":int,"title":string}]}
  --   poster   → {"candidates":[{"path":string,"at_ms":int}]}
  payload     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','approved','rejected','expired')),
  -- 사람이 믿을 근거(에이전트가 쓴 한 줄). 유일한 추론 흔적도 여기 남기지 않는다.
  rationale   TEXT,
  agent       TEXT NOT NULL,              -- 'publisher@v1'
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_proposals_pending
  ON agent_proposals(status, video_id);
CREATE INDEX IF NOT EXISTS idx_proposals_video
  ON agent_proposals(video_id, created_at DESC);

-- 승인된 챕터(탐색/딥링크에 쓴다).
CREATE TABLE IF NOT EXISTS video_chapters (
  video_id   TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  start_ms   INTEGER NOT NULL CHECK (start_ms >= 0),
  title      TEXT NOT NULL,
  PRIMARY KEY (video_id, start_ms)
);
