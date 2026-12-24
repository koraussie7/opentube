# PLAN-LOCALPEER-BRIDGE — LocalPeer 연동 경계 확정 (코드 통합 없음)

> 작성 2026-12-14 · ROOT: `~/opentube`
> 대상: [ricafort/LocalPeer](https://github.com/ricafort/LocalPeer) — Rust/iroh 1.5 P2P 크리에이터 시드박스 (MIT OR Apache-2.0)
> 관련 정본: [`INVARIANTS.md`](INVARIANTS.md) · [`PLAN-OPENTUBE-INTEGRATION.md`](PLAN-OPENTUBE-INTEGRATION.md)

---

## 0. 결론 (한 줄)

**LocalPeer를 OpenTube의 서버에 링크하지 않는다.** 두 프로젝트는 **다른 문제**를 풀며,
연결은 **데이터 계약(해시 variant) + URI 링크** 두 지점에서만 한다.

```
OpenTube  ── ① 해시 계약(blake3 variant) ── LocalPeer

          └── ② localpeer:// URI 링크(외부)  ── LocalPeer
```

---

## 1. 왜 서버 통합을 하지 않는가 (실측 근거)

| # | 차이 | 실측 |
|---|---|---|
| 1 | **해시 체계** | OpenTube `videos.content_id` 는 `sha256:<64hex>` **CHECK 제약**(`0001/0002` 마이그레이션). LocalPeer 는 **BLAKE3** + `LP1-...` 키 |
| 2 | **런타임** | OpenTube = Node/Express 단일 프로세스 + nginx. LocalPeer = Rust crate(`localpeer-node`, `localpeerd`) |
| 3 | **배포 단위** | 현재 `systemctl restart opentube` 1개. LocalPeer 를 넣으면 Node + Rust 데몬 + (선택) iroh-relay = **3 프로세스** |
| 4 | **콘텐츠 출처** | OpenTube 의 핵심 화면은 **iptv-org 무료 채널**(타사 스트림, 우리가 호스팅하지 않음) → **iroh 로 시드할 권리 없음** |
| 5 | **철학** | OpenTube = 중계 + 추천(중앙 서버 있음). LocalPeer = zero-server 분산 소유 |

→ 1~3 은 **오늘 안정화한 것**(원격 배포·검증 카드·HLS 프록시)을 흔든다.
→ 4 는 **법적 경계**다. 타사 스트림의 재배포 권한이 없다.

---

## 2. 연결점 ① — 해시 계약 (`blake3` variant)

### 지금
```sql
content_id TEXT NOT NULL
  CHECK (content_id LIKE 'sha256:%')     -- 0002
```

### 목표
```sql
-- 0004_content_hash_algorithms.sql
-- 기존 행은 sha256 그대로. **신규 업로드만** blake3 를 쓸 수 있다.
-- 형식: '<algo>:<hex>'  algo ∈ {sha256, blake3}
-- SQLite 는 CHECK 를 변경할 수 없으므로 **새 테이블 + 복사 + 교체** 패턴이 필요 없다면
-- 트리거로만 강제한다(기존 제약 유지 + 추가 허용은 불가).
```

**중요한 제약**: SQLite 는 기존 `CHECK` 를 수정할 수 없습니다. 따라서 두 가지 선택:

| 안 | 방법 | 리스크 |
|---|---|---|
| **A (권고)** | **변경하지 않는다.** `content_id` 는 계속 `sha256:`. blake3 값은 **별도 컬럼** `content_blake3 TEXT` 에 둔다 | 낮음. 기존 검증 카드/인덱스 무변경 |
| B | `videos` 테이블 재작성(신규 테이블 → 데이터 복사 → DROP → RENAME) | 중간. 운영 DB 마이그레이션 중 실패 시 위험 |

→ **A안 채택.** `content_id`(canonical, sha256) 와 `content_blake3`(LocalPeer 교차 참조) 를 나란히 둔다.
이러면 LocalPeer 와의 접점이 생기면서도 기존 제약·인덱스·검증 UI 가 하나도 깨지지 않는다.

```sql
-- 0004_content_blake3.sql
ALTER TABLE videos ADD COLUMN content_blake3 TEXT;
CREATE INDEX IF NOT EXISTS idx_videos_blake3 ON videos(content_blake3)
  WHERE content_blake3 IS NOT NULL;
```

---

## 3. 연결점 ② — `localpeer://` URI 링크

LocalPeer 는 `apps/localpeer-app` 에 **`localpeer://` URI 핸들러**를 가진다.
OpenTube 는 **링크만** 건다 — 코드 통합 없음.

```html
<!-- 영상 카드/검증 카드 안 -->
<a href="localpeer://watch/<content_blake3>" rel="nofollow noopener">P2P 백업 열기</a>
```

규칙:
- `content_blake3` 가 **없으면 링크를 만들지 않는다**(빈 링크 금지).
- `rel="nofollow noopener"` — 외부 스킴.
- 클릭 추적 없음(INVARIANTS: 쿠키 0).

---

## 4. 하지 않을 것

| 항목 | 이유 |
|---|---|
| `localpeer-node` / `localpeerd` 를 OpenTube 서버에 링크 | Rust 사이드카 → 배포 3 프로세스, 빌드 시간 증가 |
| iptv-org 스트림을 iroh 로 시드 | 타사 스트림 재배포 권리 없음 |
| `sha256` → `blake3` 전면 교체 | 기존 행 재해시 + 검증 카드 재작성. **별도 컬럼으로 충분** |
| `tantivy` 검색 이식 | 우리 검색은 `videos_fts`(SQLite FTS5). 규모가 다르다 |
| Whisper 자막 생성 | 로컬 추론 = INVARIANTS #6 위반(배포 환경) |

---

## 5. 가져올 수 있는 아이디어 (문서 수준)

| LocalPeer 개념 | OpenTube 적용 | 비용 |
|---|---|---|
| **Ed25519 채널 소유권** | `channels` 에 `owner_pubkey` 추가(서명 검증은 후속) | 중간 |
| **BLAKE3 무결성** | 업로드 시 선택적으로 계산 → `content_blake3` | 낮음 (§2) |
| **`--mirror` 시드박스 원칙** | 배포 문서: "원본은 한 곳, 파생물은 다른 서버" | 문서만 |
| **Blind relay 개념** | 우리 HLS 프록시가 이미 그 역할(원본 히든) | 이미 있음 |

---

## 6. 검증 게이트

```bash
# 마이그레이션 적용 후 기존 기능 무회귀
node --test server/test/                       # 54+ 통과
node -e "new (require('node:sqlite').DatabaseSync)('data/opentube.db').prepare('select content_blake3 from videos limit 1').get()"
# → undefined 필드 존재(에러 없음) 확인
```

수용 기준:
1. `0004` 적용 후 기존 `content_id` CHECK 위반 0건
2. `content_blake3` 가 NULL 인 기존 행에서 `localpeer://` 링크가 **생성되지 않음**
3. `server/test/` 전체 초록

---

## 7. 인계

```
LOCALPEER-BRIDGE: [planned] 해시 별도 컬럼 + URI 링크
  · 서버 통합: 하지 않음 (근거 §1)
  · 0004_content_blake3.sql: ALTER ADD COLUMN (테이블 재작성 없음)
  · UI: content_blake3 있을 때만 localpeer:// 링크
다음: 채널 Ed25519 소유권 (선택)
```
