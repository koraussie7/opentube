# PLAN-OPENTUBE-INTEGRATION — 통합 플랜 (실제 코드 위치 기준)

> 작성 2026-12-13 · 이 문서가 **통합 플랜의 정본**이다.
> **전제(확정)**: **OpenTube 와 OpenLive 는 별개의 프로젝트다.**
> 이 저장소(`lyra-jev-interaction`)는 **OpenLive 계열 음성 앱**이며 **OpenTube 제품 코드가 아니다**.
>
> 초안은 "이 저장소에 OpenTube 를 얹는다"는 전제였는데, **그 전제 자체가 틀렸다**.
> 그래서 플랜을 **"같은 저장소에서 만들지 않는다 — OpenTube 는 독립 코드베이스"** 로 다시 쓴다.
> 이 저장소에서 할 일은 **재사용 가능한 자산 추출과 공유 계약 문서화**뿐이다.
>
> **문서 우선순위**: 이 문서가 최우선. 아래 다른 문서와 충돌하면 **이 문서를 따른다.**

---

## 0. 프로젝트 경계 (확정)

| | **OpenLive** | **OpenTube** |
|---|---|---|
| 정체 | 음성 상호작용 에이전트(턴·권한·TTS/STT·기억) | 비디오 플랫폼(채널·영상·정산)·**아직 없음** |
| 코드 | `~/openjavis_rust/openlive-rs` (Rust, `ol-*` 9 크레이트) + 이 저장소 JS UI | **미존재 — 독립 코드베이스로 새로 시작** |
| 이 저장소 | `lyra-jev-interaction` = **OpenLive 계열 음성 앱** | ❌ 아님 |

### 초안의 두 가지 오류

**오류 1 — 이 저장소 정체 오판.** 초안은 `apps/web/src` 에 `.wav` 3개만 있는 걸 보고 "앱 코드가 아니다" 라 했지만,
실제 앱은 `public/`(`index.html` 150줄 + `client.js` 574줄 + `watch.js` + `i18n.js`) + `server/index.js` 227줄에 있다.
→ **앱은 이미 있다. 다만 그것은 OpenLive 쪽 앱이다.**

**오류 2 — 위 오류를 고친 뒤 ALSO 틀린 결론.** "그러니 이 앱에 영상 레이어를 붙이자" 는 **두 프로젝트를 섞는 판단**이었다.
사용자 확정: **OpenTube 와 OpenLive 는 별개 프로젝트**.

### 이 저장소가 OpenLive에 얼마나 묶여 있는가 (실측)

```
$ grep -rIn "openlive|ol-core|ol-live|ol-acp|ol-voice" server/*.js package.json
→ 0건
```

**코드 의존은 없습니다.** 즉 이 저장소는 "OpenLive 앱"이라기보다 **독립 실행되는 음성 데모**이고,
포트 8080 에서 단독 동작합니다. 이 사실이 아래 §1 의 판단을 좌우합니다.

---

## 1. 통합 대상 4개 → **어느 프로젝트에 속하는가**

| 소스 | 가져올 것 | **귀속 프로젝트** | 이 저장소(음성 데모)에 적용? |
|---|---|---|---|
| **moq** | 라이브 전송·인제스트 | **OpenTube** (`deploy/moq/`, `apps/web/live/`) | ❌ |
| **LocalPeer** | UI 패턴(시청 2-column·단축키·자막) | **OpenTube** (`apps/web/watch/`) | ❌ (참고만) |
| **subconscious** | `ol-memory` 재사용(재이식 금지) | **OpenLive** (`ol-memory` 이미 이식됨) | ❌ |
| **SwarmLLM** | dev 추론 백엔드 | **양쪽 공통 개발 도구** | 🟡 `docs/` 언급 가능 |
| **Arweave** | — | OpenTube | ❌ **제거** |

> **재사용 가능한 것만 추출**: 이 저장소에서 OpenTube 로 가져갈 수 있는 것은 **코드가 아니라 패턴**이다 —
> `i18n.js` 구조, `personas.js` UX, `watch.js` 카메라 루프. **복사 시 NOTICE 필요**(아래 §4).

---

## 2. OpenTube 단계 (독립 코드베이스 기준)

**전제**: OpenTube 는 **이 저장소에 없다.** 새 저장소(`opentube/`)에서 시작한다.
아래 파일 경로는 **OpenTube 저장소 안의 경로**이며, 이 저장소(`lyra-jev-interaction`)를 수정하지 않는다.

```
opentube/                     ← 신규 저장소
  apps/web/                  ← 시청·Studio UI (Vite/React 또는 기존 패턴 차용)
  server/                    ← API (사용자·채널·영상·정산)
  deploy/moq/                ← moq-relay 구성
  deploy/Caddyfile           ← ingress
  golden/                    ← (선택) 계약 스냅샷
```

| 단계 | 작업 | 검증 | 기간 |
|---|---|---|---|
| **T0** | 저장소 생성 + `content_id` 규칙 + DB 스키마 | `DROP/CREATE` 마이그레이션 1건 | 1일 |
| **T1** | moq 라이브: `deploy/moq/` + `apps/web/live/` + HLS 폴백 | `VERSIONS.md` §3.1 절차 **p95 < 1000ms** | 3~5일 |
| **T2** | 스토리지: 업로드→ffmpeg HLS→S3/R2 + 원본 다운로드 + 매니페스트 | `curl -w '%{size_download}'` = 원본 | 3~4일 |
| **T3** | 시청 UI: LocalPeer **패턴** 적용(2-column·`J/K/L`·`T`·`F`·자막·챕터·PiP) | `VERSIONS.md` §3.2 **10/10** | 5일 |
| **T4** | 임포터: Takeout `.zip`·`subscriptions.csv`·OPML·NewPipe | 1,000편 파싱 | 4~6일 |
| **T5** | 검색: Postgres FTS 또는 SQLite FTS5 | p95 목표 | 3일 |
| **T6** | 보관: Hot→Cold + 매니페스트 export + 복구 리허설 | 1회 성공 | 2~3일 |
| **T7** | 에이전트: `ol-memory` **재사용**(재이식 금지) + Studio 전용 MCP | turn 2 가 turn 1 참조 | 1~2주 |

> **T7 주의**: `ol-memory` 는 **OpenLive 자산**이다. OpenTube 는 그것을 **의존성으로 가져오되 포크하지 않는다**
> (`openlive-rs/PLAN-subconscious-integration.md` §2.1 의존 방향 참조).

---

## 2.1 OpenLive 단계 (이 저장소와 무관 — OpenLive 저장소에서 진행)

`PLAN-3agents-parallel.md`(A/B/C)가 정본이다. 여기서 재정의하지 않는다.
OpenTube 연동이 필요한 지점만 다음 **계약**으로 고정한다:

| 계약 | 내용 |
|---|---|
| `ol-memory` | OpenTube 는 **소비자**. 저장 백엔드만 Postgres 어댑터 |
| 세션/권한 | OpenTube 에이전트가 OpenLive turn 을 쓰려면 `LiveSession::handle(ClientMsg)->Vec<ServerMsg>` 계약 유지 |
| SwarmLLM | **양쪽 dev 전용** — 프로덕션 경로 금지 |

---

## 3. 아키텍처 불변식 (리뷰 체크리스트)

1. relay 로직 없음 — 권한은 JWT
2. 영상 원본은 **한 곳**(S3/R2)
3. P2P는 선택 — 시드 0 재생 보장
4. UI 패턴 ≠ 데이터 의존
5. **Arweave 의존·문구 0건**
6. SwarmLLM/로컬 추론은 **dev only** — `server/`, `deploy/` 프로덕션 경로 삽입 금지
7. **`public/` 수정은 `client.js` 회귀 테스트와 함께** — 기존 음성 UI 를 깨지 않는다

---

## 4. 이 저장소(음성 데모)에서 OpenTube 로 **추출 가능한 것**

이 저장소는 **수정하지 않는다**. 다만 아래는 **패턴으로 재사용 가능**하다(복사 시 NOTICE).

| 자산 | 내용 | OpenTube 에서의 용도 |
|---|---|---|
| `public/i18n.js` | 다국어 사전 + `data-i18n` 속성 방식 | OpenTube UI 다국어 구조 |
| `public/personas.js` | 페르소나 카드 UX | 크리에이터 카드 형태 |
| `public/watch.js` | 카메라 5초/초당 1회 전송 루프 | Studio 웹캠 미리보기 |
| `server/index.js` L53–54 | `express.static` 정적 서빙 패턴 | (참고만 — OpenTube 는 자체 서버) |

**보존 규칙(이 저장소 내부)**: 위 파일들은 **OpenLive 데모의 일부**이므로, OpenTube 를 위해 수정하지 않는다.
OpenTube 쪽에서 필요하면 **복사 + NOTICE**.

## 5. 미커밋 문서 정리 (#1 지시 반영)

이 저장소 루트에 만든 문서 4개는 **서로 모순**이 남아 있다. 커밋 전에 정리한다.

| 파일 | 상태 | 조치 |
|---|---|---|
| `PLAN-opentube-moq-localpeer.md` | v1 초안(**Arweave·iroh 채택**) | **§2/§5/Q2 가 v2 로 대체됨** 머리말에 표시 |
| `PLAN-opentube-v2-ui-only.md` | 현행 결정(Arweave 제거·UI만) | 유지 |
| `PLAN-swarmllm-addendum.md` | §4-2 "유료 토큰 절감" **철회 필요** | §4-2 를 "지연·프라이버시 이득" 으로 정정 |
| `PLAN-opentube-unified.md` | "앱 코드 없음" **오류** | **이 문서로 대체됨** 머리말 표시 |
| `VERSIONS.md` | §3 `ol-memory` 실패 주장 **오류** | 이미 정정됨(§2.1) ✅ |

**커밋 규칙**: 문서 5개만 개별 `git add`. `server/*.js`, `database.db`, `tmp_*` 는 **커밋하지 않는다**.

---

## 6. 확인 필요

| Q | 질문 | 상태 |
|---|---|---|
| ~~Q1~~ | 이 저장소를 OpenTube 제품 코드로 쓰는가? | ✅ **해소 — 별개 프로젝트. 이 저장소는 수정하지 않는다** |
| **Q2** | OpenTube 저장소 이름·위치? (`~/opentube` 권장) | T0 착수 전 |
| **Q3** | DB: SQLite 로 시작 vs Postgres 첫부터? | T0 |
| **Q4** | 스토리지: R2 vs S3 vs 로컬? | T2 |
| **Q5** | 재생 1차: HLS 1차 + MoQ 라이브 전용 확정? | T1 |
| **Q6** | "영구 보관" 문구: **만들 때부터 쓰지 않는다** (이미 실측상 이 저장소에 0건) | ✅ 사실상 해소 |

## 7. 문서 지도

| 문서 | 상태 |
|---|---|
| **이 문서** | **정본 — OpenTube/OpenLive 별개 전제의 통합 계획** |
| `VERSIONS.md` | 측정 기준선(도구·테스트 수·검증 명령) |
| `PLAN-opentube-v2-ui-only.md` | Arweave 제거·LocalPeer UI만 결정 |
| `PLAN-swarmllm-addendum.md` | SwarmLLM 분석(dev-only 판정) |
| `PLAN-opentube-moq-localpeer.md` | v1 초안 — §2/§5 는 대체됨 |
| `PLAN-opentube-unified.md` | 초안 — 이 문서로 **완전 대체**("이 저장소에 얹기" 전제가 틀림) |
| `openlive-rs/PLAN-subconscious-integration.md` | `ol-memory` 재사용 계약 |
| `openlive-rs/PLAN-3agents-parallel.md` | OpenLive 3 에이전트 병렬 |
