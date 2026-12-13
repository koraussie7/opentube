# VERSIONS — 개발 환경 실측 (2026-12-13)

> `PLAN-opentube-unified.md` §3 의 각 단계 완료 기준을 **명령으로 검증**하기 위한 기준선.
> 이 파일은 **측정값의 원본**이다. 변경되면 완료 기준도 재측정한다.

## 1. 로컬 도구 (이 머신, darwin x64)

| 도구 | 확인 명령 | 실측 |
|---|---|---|
| ffmpeg | `ffmpeg -version` | **8.1.1** (`/usr/local/bin/ffmpeg`) |
| node | `node -v` | **v26.8.1** |
| pnpm | `pnpm -v` | **11.8.0** |
| cargo | `cargo --version` | **1.100.0** (Homebrew) |

⚠️ **ffmpeg 8.x 주의**: HLS 파이프라인(M1b B-2)은 **8.x 기준으로 작성**하고, 로컬 개발과 배포 서버의
ffmpeg 메이저 버전을 고정한다. 오래된 플래그(`-vsync` 등)는 deprecation 경고가 난다.

## 2. 크레이트 기준선 (openlive-rs, branch `rust`)

| 항목 | 실측 (이번 세션) |
|---|---|
| HEAD | `4e2f6f8` (docs(C1b-1): 발주문 정정) |
| 작업 트리 | clean |
| `cargo check --workspace` | ✅ Finished, error 0 |

| 크레이트 | 테스트 | 비고 |
|---|---|---|
| ol-core | 24 | golden_diff 11 포함 |
| ol-live | 18 | A0 4상태 |
| ol-acp | 18 | |
| ol-voice | 89 | `--features vad-silero` 96 |
| ol-cap | 14 | C1 로더 9 포함 |
| ol-tel | 8 | |
| ol-server | 26 | |
| ol-memory | **31** | ✅ **이번 세션 재확인 — 초록** |

### 2.1 이전 초안의 "ol-memory 컴파일 실패"는 **오류였다**

초안 §3 은 `ol-memory` 가 컴파일 실패한다고 적었으나, 그것은 **다른 크레이트별 `cargo test` 루프를
돌릴 때의 일시적 상태(워크스페이스 락/부분 빌드)** 였다. 단독 실행 결과:

```
$ cargo test -p ol-memory
test result: ok. 31 passed; 0 failed
```

→ **기준선은 건강하다.** `PLAN-subconscious-integration.md` 의 "31 passed" 기록은 **정확**하다.
M8 에 **G-0(기준선 복구) 는 불필요** — 이 초안의 가정을 철회한다.

## 3. 완료 기준 검증 방식 (각 단계)

| 단계 | 기준 | **측정 명령** | 통과값 |
|---|---|---|---|
| M0-dev | dev 백엔드 문서화 | `ls docs/DEV-INFERENCE.md` | 존재 + "프로덕션 금지" 문자열 |
| M1a | 라이브 지연 < 1s | §3.1 측정 절차 | p95 < 1000ms |
| M1a | HLS 폴백 재생 | `curl -sI <hls.m3u8>` | 200 |
| M1b | 업로드 E2E | `b3sum`/`sha256sum` + DB `content_id` | **일치** |
| M1b | 원본 다운로드 | `curl -o /dev/null -w '%{http_code} %{size_download}'` | 200 + 원본 크기 |
| M1c | 단축키 | 수동 체크리스트(§3.2) | 10/10 |
| M2 | 1,000편 임포트 | 임포터 출력 | 성공 + 실패 목록 표시 |
| M3 | 검색 p95 | `EXPLAIN ANALYZE` + 반복 쿼리 | 목표 이내 |
| M5 | 복구 리허설 | cold → 재생 | 1회 성공 |
| M8 | 기억 참조 | `cargo test -p ol-memory` | 31 초록 유지 |

### 3.1 라이브 지연 측정 (M1a)

방법: **송신 타임스탬프 → 수신 타임스탬프** 차이.
- `@moq/publish` 로 초당 1회 `epoch_ms` JSON 트랙 송신
- `@moq/watch` 수신 즉시 `Date.now() - epoch_ms` 기록
- **같은 머신**(네트워크 제외)으로 측정 → 파이프라인 지연
- 통과: 60초 측정 중 **p95 < 1000ms**

> **측정 스크립트 없이 "지연 < 1s 달성" 이라 쓰지 않는다.** 측정 불가 = 미완료.

### 3.2 UI 수동 체크리스트 (M1c)

| # | 항목 | 확인 |
|---|---|---|
| 1 | `J`/`L` 10초 이동 | |
| 2 | `K` 재생/정지 | |
| 3 | `,`/`.` 프레임 이동 | |
| 4 | `T` 극장 모드 | |
| 5 | `F` 전체화면 | |
| 6 | 자막 on/off | |
| 7 | 챕터 클릭 이동 | |
| 8 | PiP 진입/복귀 | |
| 9 | Autoplay 토글 | |
| 10 | 2-column → 좁은 창 1-column | |

## 4. 금지 문구 grep (상시)

```bash
grep -rInE 'arweave|irys|permanent storage|영구 보관' \
  --include='*.md' --include='*.ts' --include='*.tsx' --include='*.js' --include='*.rs' \
  apps/ src/ server/ docs/ deploy/ 2>/dev/null | grep -v '금지\|제거\|하지 말'
```
→ **0건이어야 한다**(예외: 금지를 서술하는 문맥).

## 5. 오염 회피 규칙

- `cargo test -p <crate>` 는 **단독으로** 실행한다. 여러 크레이트를 for-loop 로 돌리면
  워크스페이스 락·부분 빌드로 **거짓 실패**가 날 수 있다(§2.1 의 실제 사례).
- 수치를 문서에 적기 전에 **그 세션에서 다시 측정**한다. 이전 세션 수치는 참고값일 뿐이다.
