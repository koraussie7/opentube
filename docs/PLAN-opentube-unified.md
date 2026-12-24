# PLAN — 통합 코드 플랜 (OpenTube × moq × LocalPeer × subconscious × SwarmLLM)

> 작성 2026-12-13 · **4개 외부 소스를 한 장의 실행 계획으로 합친다.**
> 이 문서는 **"무엇을 어떤 순서로 코드로 적을 것인가"** 다. 분석 근거 문서는 §7 참조.
> **각 단계의 완료 기준을 어떻게 측정하는지는 `VERSIONS.md` 에 있다**(측정 명령·통과값·오염 회피 규칙).
> 근거 문서들이 서로 모순되는 지점은 §1 에서 **먼저 정리**한다(모순을 안고 코딩을 시작하지 않기 위해).

---

## 0. 한 장 요약

| 소스 | 가져올 것 | 가져오지 않을 것 | 단계 |
|---|---|---|---|
| **moq** | 라이브 전송(`moq-relay`, `hang`, `@moq/watch`), OBS 인제스트 | relay 안의 비즈니스 로직 | **M1a** |
| **LocalPeer** | **UI 패턴만**(시청 레이아웃·단축키·자막·Studio 대시보드·임포트 마법사 UX) | `iroh-*`, `LP1-` 채널ID, BOLT12, XChaCha20 | **M1c** |
| **subconscious-skill** | **이미 이식된 `ol-memory` 재사용**(재이식 금지) | Python vendoring, JSON 파일 저장을 프로덕션 경로로 | **M8** |
| **SwarmLLM** | **개발 계층 전용** 추론 백엔드(OpenAI 호환) | 제품 백엔드 사용, swarm 의존 | **M0-dev** |
| **Arweave** | — | **전부 제거**(v2 결정) | — |

**최종 구조**: `우리 UI` + `moq(라이브)` + `S3/R2(유일 원본)` + `Postgres(메타·기억)`.
**아키텍처 불변식 4개**(§2)를 코드 리뷰 체크리스트로 쓴다.

---

## 1. 근거 문서 간 충돌 정리 (먼저 확인)

| 충돌 | 문서 A 주장 | 문서 B 주장 | **이 플랜의 판정** |
|---|---|---|---|
| `content_id` | v1: `{blake3, arweave_txid}` | v2: `{blake3}` 단일 | **v2 채택** — `content_id TEXT = 'blake3:<hex>'`, Arweave 컬럼 없음 |
| P2P 계층 | v1: `iroh-blobs` 채택 | v2: 미채택 | **v2 채택** — P2P는 moq 릴레이 캐시만. `iroh-*` 의존 0 |
| `whisper` 용어 | ol-memory: `WhisperSystem`(기억 힌트) | OpenTube: Whisper(STT) | **개칭 전제**(S1). 개칭 전에는 두 저장소에서 용어 혼용 금지 |
| spec decoding 이득 | addendum §4-2: "유료 토큰 절감" | **계산 결과 절감 아님**(§3.3) | **절감 주장 철회** — 지연·프라이버시 이득으로 정정 |
| 샘플링(greedy?) | addendum: "draft-only 라 greedy 에 가까움" | **실측: `temperature 0.7`**(`~openjavis/services/jev/connectors/deepseek-harness/index.js:190`) | **단정 철회** — 우리 경로는 **0.7**. spec decoding 이득은 **검증 필요** |
| Arweave "영구 보관" | 사업계획서 §3.2 | v2: 제거 | **v2 채택 + 문구 정정**(Q2) |

> **규칙**: 위 표와 다르게 코딩하려면 **이 문서를 먼저 고친다**(코드를 먼저 고치지 않는다).

---

## 2. 아키텍처 불변식 (리뷰 체크리스트)

1. **relay 로직 없음** — `moq-relay` 는 라우팅·캐시만. 권한은 JWT(`moq-auth`).
2. **영상 원본은 S3/R2 하나** — HLS 파생은 전부 여기서. P2P는 캐시.
3. **P2P는 선택** — 시드 0에서도 재생되어야 한다(HLS 폴백 존재).
4. **UI 패턴 ≠ 데이터 의존** — LocalPeer UI를 차용해도 우리 API만 호출한다.

추가(운영):
5. **Arweave 없음** — `arweave`, `irys`, `ar-io` 의존·환경변수·문구 **0건**.
6. **SwarmLLM 은 dev only** — `deploy/**` 와 `ol-server` 프로덕션 경로에 swarm 엔드포인트 **없음**.

---

## 3. 단계별 코드 플랜

### M0-dev — 개발 계층 (0.5일) · **가장 먼저, 가장 싸다**

| 작업 | 산출물 | 검증 |
|---|---|---|
| D-1 | `docs/DEV-INFERENCE.md` — 로컬 추론 백엔드 선택지 3개(SwarmLLM / ollama / llama.cpp)와 **"프로덕션 금지"** 명시 | 문서 존재 |
| D-2 | `ol-acp` 의 테스트용 `OPENAI_BASE_URL` 환경변수만으로 백엔드 교체 가능한지 확인(코드 변경 없으면 통과) | `cargo test -p ol-acp` (기존 18) |
| D-3 | `.env.example` 에 `DEV_OPENAI_BASE_URL=` 주석 추가 | grep 결과 |

**금지**: `deploy/`, `ol-server` 에 관련 설정 추가.

---

### M1a — 라이브 전송 (moq) · **3~5일**

| 작업 | 산출물 | 검증 |
|---|---|---|
| A-1 | `deploy/moq/` — `moq-relay` 실행 구성(JWT 시크릿, 포트), systemd/launchd 예시 | 로컬 `moq-relay` 기동 |
| A-2 | `deploy/moq/README.md` — OBS → `moq-cli`(RTMP) → relay → `@moq/watch` 명령 3줄 | 수동 재생 1건 |
| A-3 | `apps/web/src/lib/live/moq.ts` — `@moq/watch` 래퍼(방송 ID → 지연 예산 선택) | 브라우저에서 재생 |
| A-4 | **HLS 폴백 스위치** — moq 미지원 브라우저에서 기존 HLS 경로 사용 | Safari/구버전에서 재생 |

**완료 기준**: 라이브 1건 **지연 < 1s** + 같은 방송을 HLS로도 재생.
> ⚠️ **측정 절차 필수** — 지연은 `@moq/publish` 로 `epoch_ms` 를 초당 1회 보내고 `@moq/watch` 에서
> `Date.now() - epoch_ms` 를 60초 수집해 **p95 < 1000ms** 로 판정한다(`VERSIONS.md` §3.1).
> 측정 스크립트가 없으면 "지연 < 1s 달성" 이라 쓰지 않는다.
**금지**: relay 에 사용자 테이블·권한 판정 로직.

---

### M1b — 스토리지·해시 (Arweave 없음) · **3~4일**

| 작업 | 산출물 | 검증 |
|---|---|---|
| B-1 | `content_id` 스키마: `content_id TEXT PRIMARY KEY = 'blake3:' || hex` | 마이그레이션 1건 |
| B-2 | 업로드 → ffmpeg HLS(fMP4) → S3/R2 업로드 → 해시 계산·기록 | 업로드 1편 E2E |
| B-3 | `GET /api/videos/:id/manifest` — 해시·세그먼트 목록(공개) | API 테스트 |
| B-4 | **원본 다운로드** 엔드포인트(§4 대응: "영구성" 대신 "원본 소유") | 다운로드 1건 |
| B-5 | `deploy/Caddyfile` 등에서 **arweave 언급 0건** 확인 | grep |

**완료 기준**: 업로드 → HLS 재생 + 원본 다운로드 + `content_id` 재계산 일치.

---

### M1c — UI (LocalPeer 패턴) · **5~7일** (M1a/M1b 와 병렬 가능)

| 작업 | 산출물 | 검증 |
|---|---|---|
| C-1 | 시청 페이지 2-column(영상 + Up Next), 반응형 | 목업 대비 확인 |
| C-2 | 단축키 `J/K/L`, `.`/`,` 프레임, `T` 극장 모드, `F` 전체화면 | 수동 체크리스트 |
| C-3 | WebVTT 자막 트랙 + 챕터 타임라인 | 자막 1건 |
| C-4 | PiP 버튼 + Autoplay 토글 | 수동 |
| C-5 | Studio: 오프라인 임포트 마법사 **UX**(우리 DB·S3 로 저장) | Takeout `.zip` 1건 |
| C-6 | PWA(manifest + service worker) + `og:image`/`twitter:card` | Lighthouse PWA 통과 |

**완료 기준**: Mock 데이터로 UI 완성, 이후 M1b API 로 교체.
**금지**: LocalPeer 컴포넌트 **코드 복사**(패턴만). 복사 시 NOTICE 필수(§6).

---

### M2 — 임포터 (우리 구현) · **4~6일**

| 작업 | 산출물 | 검증 |
|---|---|---|
| D-1 | Google Takeout `.zip` 파서(오프라인) | 1,000편 메타데이터 파싱 |
| D-2 | YouTube `subscriptions.csv` / OPML / NewPipe | 3포맷 파싱 |
| D-3 | **미디어 파일 매칭 휴리스틱**(파일명 ↔ 메타데이터) + 실패 목록 표시 | 실패 목록 UI |

---

### M3 — 검색 · **3일**

| 작업 | 산출물 | 검증 |
|---|---|---|
| E-1 | Postgres FTS(`tsvector`) + 한국어 설정 | 검색 p95 목표 |
| E-2 | 자막 인덱스(있으면) — FTS 표에 `vtt` 파생 텍스트 | 검색 결과 1건 |
| E-3 | pgvector **는 도입하지 않음**(비용·복잡도) — 연관 검색은 태그 기반 | 문서 기록 |

---

### M5 — 보관 정책 (Arweave 대체) · **2~3일**

| 작업 | 산출물 | 검증 |
|---|---|---|
| F-1 | Hot(S3/R2) → Cold(Glacier/B2) 전환 잡 | 1편 전환·복원 |
| F-2 | 매니페스트 export(`content_id` + 세그먼트 해시 목록) | 크리에이터 다운로드 1건 |
| F-3 | **복구 리허설** 1회(cold → 재생) | 기록 |

---

### M8 — 에이전트 + 크리에이터 기억 · **1~2주**

| 작업 | 산출물 | 검증 |
|---|---|---|
| G-1 | `ol-memory` 의 `whisper`→`hint` 개칭 + alias | `cargo test -p ol-memory -p ol-acp` |
| G-2 | `knowledge_index`(前意识层) 이식 | 테스트 1건 |
| G-3 | Postgres 백엔드 어댑터(`memories`, `memory_relations`, `memory_index` + `owner_id`) | 테스트 |
| G-4 | Studio 전용 MCP(승인·draft-only) | 승인 플로우 유지 |
| G-5 | 크리에이터 페르소나 기억: turn 2 가 turn 1 참조 | 테스트 |
| G-6 | **(선택) helper→verifier 실험** — 절감이 아니라 **지연/프라이버시** 목표로 측정 | A/B 결과 기록 |

---

## 4. "영구 보관" 제거에 대한 제품 대응 (코드로)

| 요구 | 코드 작업 |
|---|---|
| 원본 소유감 | B-4 원본 다운로드 + **매니페스트 export**(F-2) |
| 검증 가능성 | `content_id` 공개(B-3) + 세그먼트 해시 목록 |
| 보관 정책 투명성 | Studio 에 "보관 등급·만료 예정일" 표시 |
| 금지 문구 | 코드·랜딩·API 어디에도 `permanent`, `forever`, `영구` 미사용 (grep 체크) |

---

## 5. 순서·의존성

```
M0-dev ──(독립, 0.5일)
M1a ─┐
M1b ─┼─→ M2 ─→ M3
M1c ─┘            └─→ M5 ─→ M8
```
- **M1a / M1b / M1c 는 서로 독립** → 3인이 병렬 가능.
- **M5 는 M1b 이후**(보관할 원본이 있어야).
- **M8 은 M5 이후**(기억할 데이터가 있어야). 단 **G-1(개칭)은 지금 해도 무해** — 선행 가능.

---

## 6. 하지 말 것 (전 단계 공통)

| 금지 | 근거 |
|---|---|
| Arweave 의존·문구 재도입 | v2 결정 |
| `iroh-*` 의존 추가 | v2 결정(UI만) |
| LocalPeer UI 코드 무단 복사 | 라이선스·NOTICE 필요 |
| SwarmLLM/로컬 추론을 프로덕션 경로에 | SLA·프라이버시 |
| relay 에 비즈니스 로직 | moq Rule 1 |
| P2P 기여 → 포인트 직결 | 어뷰징 |
| `whisper` 용어 혼용 | §1 |
| "영구 보관" 마케팅 문구 | §4 |

---

## 7. 근거 문서

| 문서 | 역할 |
|---|---|
| `PLAN-opentube-moq-localpeer.md` | v1 초안(Arweave·iroh 분석) — **§2/§5/Q2 는 v2 로 대체** |
| `PLAN-opentube-v2-ui-only.md` | **현행 결정**(Arweave 제거·LocalPeer UI만) |
| `PLAN-swarmllm-addendum.md` | SwarmLLM 분석 — **§4-2 절감 주장은 §1 표로 철회** |
| `openlive-rs/PLAN-subconscious-integration.md` | `ol-memory` 재사용 계약(재이식 금지) |
| `opentube_businessplan.md` §3.1/§12 | 결정 근거·기존 판정 |
| **`VERSIONS.md`** | **측정 기준선** — 도구 버전·크레이트 테스트 수·단계별 검증 명령·수동 체크리스트 |
| `openlive-rs/PLAN-3agents-parallel.md` | OpenLive 3 에이전트 병렬 계획 |

---

## 8. 확인 필요 (코딩 착수 전)

| Q | 질문 | 답이 없으면 |
|---|---|---|
| **Q1** | 재생 1차: **HLS 1차 + MoQ 라이브 전용** 확정? | M1a 의 A-4 설계가 흔들림 |
| **Q2** | "영구 보관" 문구 제거 확정? | 랜딩·약관 작업 불가 |
| **Q3** | LocalPeer UI = **패턴 참고** 확정?(코드 복사 아님) | NOTICE·라이선스 검토 필요 |
| **Q4** | 보관 등급: 원본을 **며칠** 후 cold 로? 크리에이터 선택 가능? | M5 F-1 파라미터 없음 |
| **Q5** | 크리에이터 Studio 로컬 추론(4-1)을 **옵션으로 둘지** | M1c 범위 변동 |
| **Q6** | M0-dev 의 dev 백엔드로 **SwarmLLM / ollama / llama.cpp** 중 기본 선택 | D-1 문서 흔들림 |

---

## 9. 첫 커밋 (오늘 할 수 있는 것)

1. `docs/DEV-INFERENCE.md` (M0-dev D-1) — **코드 변경 0**
2. `ol-memory` `whisper`→`hint` 개칭(M8 G-1) — **선행 가능, 무해**
3. `deploy/moq/README.md` (M1a A-2) — 명령 3줄 문서

세 가지 모두 **되돌리기 쉬운** 작업이다. Q1~Q6 답을 기다리지 않고 착수 가능.
