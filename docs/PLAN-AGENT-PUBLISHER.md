# PLAN-AGENT-PUBLISHER — 채널 운영 에이전트 (OpenTube v1)

> 작성 2026-12-14 · ROOT: `~/opentube`
> 정본 규칙: [`INVARIANTS.md`](INVARIANTS.md) — **#6 로컬 추론은 dev 전용, `server/src/` 에 해당 엔드포인트 0건**을 반드시 지킨다.
> 이 문서는 "영상을 올리면 알아서 볼 만하게 만들어 주는" **비동기 배경 에이전트**를 정의한다.

---

## 0. 한 줄

업로드/파생물 생성이 끝나면 **ffmpeg + LLM(dev/local)으로 메타데이터·썸네일·챕터를 제안**하고,
`agent_proposals` 에 쌓아 둔다. 사람이 승인하면 그때 `videos` 에 반영된다.
**업로드 응답 경로에 추론은 절대 넣지 않는다**(INVARIANTS #8 빈 200 금지 / #6).

```
POST /api/videos ──► 저장 → 해시 → HLS(기존)
                           │
                           └─► [background worker]  ← 여기서만 LLM
                                 ├─ 첫 60초 오디오 추출 (ffmpeg)
                                 ├─ 메타 제안 (title/desc/tags/chapters)
                                 └─ 썸네일 후보 3개 (프레임 캡처)
                                       │
                                       ▼
                              agent_proposals (pending)
                                       │  사람이 승인
                                       ▼
                         videos.title 등 UPDATE → videos_fts 트리거 자동 재색인
```

---

## 1. 왜 이 에이전트인가 (실측 근거)

| 사실 | 근거 |
|---|---|
| `videos_fts` 는 **title 만** 색인하고 UPDATE 트리거가 있음 | `0002_t2_storage.sql` L54-59 |
| `create(row)` 은 `title` 만 받음 — 설명/태그/챕터 필드 없음 | `server/src/videos.js` L44 |
| 세그먼트는 **HLS 청크**이지 챕터가 아님 | `upsertSegments(videoId, segments)` / `kind` |
| 업로드가 이미 `hls` 파생물을 만든다 → 워커를 끼울 지점이 명확 | `routes/videos.js` L39+, `transcodeToHls` |
| `retention.tier`, `visibility` 가 이미 있다 | `0001`/`0002` 스키마 |

→ **가장 측정 가능한 이득**(검색 품질)에, **가장 적은 스키마 변경**으로 닿는다.

---

## 2. 스키마 추가 — `db/migrations/0003_agent_proposals.sql`

```sql
-- 제안은 '적용 전' 상태를 보관한다. 적용되면 적용 이력만 남긴다.
CREATE TABLE IF NOT EXISTS agent_proposals (
  id          TEXT PRIMARY KEY,
  video_id    TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('metadata','chapters','poster')),
  payload     TEXT NOT NULL,              -- JSON
  status      TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','approved','rejected','expired')),
  rationale   TEXT,                       -- 사람이 믿을 근거(모델이 쓴 한 줄)
  agent       TEXT NOT NULL,              -- 'publisher@v1'
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_proposals_pending ON agent_proposals(status, video_id);

-- 챕터는 승인 후 정식 테이블로 옮긴다(검색/탐색에 쓰기 위해).
CREATE TABLE IF NOT EXISTS video_chapters (
  video_id   TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  start_ms   INTEGER NOT NULL,
  title      TEXT NOT NULL,
  PRIMARY KEY (video_id, start_ms)
);
```

**불변식 확인:** 이 마이그레이션은 `videos` 를 건드리지 않는다 → 기존 해시/매니페스트 계약 무회귀.

---

## 3. 워커 계약 — `server/src/agents/publisher.js`

```js
/**
 * publisher@v1 — 비동기. 업로드 트랜잭션과 분리.
 * IN:
 *   { videoId, originalPath, durationSec? }
 * OUT: agent_proposals 3행 (metadata / chapters / poster)
 * 실패: 프로세스는 살아있고, proposal 대신 agent_runs 에 error 기록.
 */
export async function runPublisher({ db, videoId, originalPath, infer }) { … }
```

### 3.1 단계
1. `ffprobe` → 길이/코덱/언어
2. `ffmpeg -ss 0 -t 60 -vn -ac 1` → 오디오 → **STT(dev/local)**
3. 전사 + 파일명 → **메타 제안**(title ≤ 200자 — 스키마 제약, description, tags ≤ 10)
4. `ffmpeg -vf fps=1/30,scale=1280:-1` → 프레임 3장 후보
5. `agent_proposals` 에 3행 INSERT (`status='pending'`)

### 3.2 `infer` 어댑터 (dev/local 전용)
```js
// dev 전용. server/src/index.js 에 라우트를 만들지 않는다(INVARIANTS #6).
export const infer = process.env.OPENTUBE_AGENT_INFER === '1'
  ? localInfer          // Ollama/LM Studio 등 로컬
  : async () => ({ error: 'inference_disabled' });
```
- **dev 가 아니면 워커는 "규칙 기반"만 수행**: 파일명 정리 → title, 길이 → chapters 초안(무음 구간), 첫 프레임 → poster. LLM 0.

---

## 4. API — `server/src/routes/proposals.js`

| 메서드 | 경로 | 동작 |
|---|---|---|
| `GET` | `/api/proposals?video_id=&status=pending` | 목록 |
| `POST` | `/api/proposals/:id/approve` | 적용 → `videos.title` UPDATE(트리거 재색인) · chapters → `video_chapters` · poster → `posterPath` |
| `POST` | `/api/proposals/:id/reject` | `status='rejected'` |
| `POST` | `/api/videos/:id/agent` | **수동 재실행**(워커 큐잉). 202 반환 — 추론은 하지 않음 |

**응답 규칙(INVARIANTS #8):** 승인 시 반영된 필드를 `{ applied: ['title'] }` 로 정확히 돌려준다. 반영 0건이면 409.

---

## 5. UI — `apps/web`

- `models-panel.js` 와 같은 패턴으로 `proposals-panel.js` 신설(무빌드 ESM, 의존 0)
- 업로드 성공 후 카드 3장: **[제목]** 승인/수정/거부 · **[챕터]** 타임라인 미리보기 · **[썸네일]** 3장 중 선택
- 각 카드에 `rationale` 한 줄 표시 — **왜 이 제안인지 사람이 판단**할 수 있어야 한다
- 승인 시 `videos_fts` 가 자동 갱신되므로 **곧바로 검색에 걸리는지** 카드 안에서 확인 가능

---

## 6. 테스트 (node --test) — 6개

| # | 테스트 | 확인 |
|---|---|---|
| 1 | `proposals.js` CRUD | pending → approved 전이, 재승인 409 |
| 2 | 승인 후 FTS | 제목 변경 시 `videos_fts` 검색에 새 단어가 걸린다 |
| 3 | 챕터 승인 | `video_chapters` 행 생성 + 시작순 정렬 |
| 4 | 워커 규칙 경로 | `OPENTUBE_AGENT_INFER` 미설정 시 **LLM 호출 0**, 제안은 생성 |
| 5 | 워커 실패 | ffmpeg 없음 → `agent_runs.error`, 예외 전파 없음 |
| 6 | 결합 금지 | 업로드 응답 시간에 워커가 **동기 실행되지 않음**(spy로 확인) |

---

## 7. 하지 않는 것

| 금지 | 이유 |
|---|---|
| 업로드 응답에서 LLM 호출 | INVARIANTS #8 · #6 |
| 자동 승인(autopublish) | 초대 전용 기본값 원칙 — 사람 승인 필수 |
| `videos` 에 description/tags 컬럼 추가 | FTS 는 title 만 색인 — 지금 넣어도 검색에 안 걸림. 별도 티켓 |
| 실시간 "요약해줘" 버튼 | 요청 경로 추론 → 502/timeout (`models.js`의 `chat_timeout` 재발) |

---

## 8. 단계 (PR 크기)

| PR | 내용 | 완료 조건 |
|---|---|---|
| P1 | `0003_agent_proposals.sql` + `routes/proposals.js` + 테스트 3 | `npm test` 초록 |
| P2 | `agents/publisher.js` 규칙 경로(LLM 없이) + 테스트 4·5 | proposal 3행 생성 |
| P3 | `proposals-panel.js` UI | 승인 → 검색 반영 확인 |
| P4 | `infer` 어댑터 (dev/local) | dev 에서 메타 품질 개선 |

> P1·P2 만으로 **이미 쓸모 있다**(파일명 기반 정리 + 챕터 초안). P4 는 있으면 좋은 것.
