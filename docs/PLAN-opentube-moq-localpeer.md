# PLAN — OpenTube × LocalPeer × MoQ 통합 (재생·보관·인제스트)

> 작성 2026-12-13 · 대상 제품: **OpenTube**(탈중앙 비디오 플랫폼, `opentube_businessplan.md` §3.1)
> 참조 소스: [ricafort/LocalPeer](https://github.com/ricafort/LocalPeer) · [moq-dev/moq](https://github.com/moq-dev/moq)
> 이 문서는 **제안서**다. 코드 변경 없음(§7 확인 항목 통과 후 구현).
> 기존 계획서와의 관계: `opentube_businessplan.md` §3.1 의 세 칸(재생 P2P / 저장 / 인제스트)을 **대체 제안**한다. 나머지 결정(LBRY 체인 폐기, 토큰 미발행, AGPL 회피)은 **변경 없이 유지**.

---

## 0. 한 줄

**MoQ(moq-lite + hang)가 "라이브 지연 + CDN 규모"를, LocalPeer(iroh-blobs)가 "P2P 보관 + 시드"를 맡고, OpenTube는 "사용자·크리에이터·정산·에이전트"만 소유한다.** 셋 다 MIT/Apache-2.0 이라 §3.3 라이선스 결정(AGPL 회피)을 깨지 않는다.

---

## 1. 두 소스의 실제 제공물 (README 실측)

### 1.1 moq-dev/moq

스택은 **계층 분리**가 핵심이고, 그 규칙이 우리 설계에 그대로 도움이 된다.

```
┌─────────────────┐
│   Application   │  ← OpenTube: 사용자·크리에이터·정산·에이전트 (우리가 소유)
├─────────────────┤
│      hang       │  미디어 카탈로그·프레임 (codecs/timestamps/captions/JSON 트랙)
├─────────────────┤
│    moq-lite     │  일반 라이브 pub/sub (broadcasts/tracks/groups/frames)
├─────────────────┤
│  WebTransport   │  브라우저 호환 QUIC
└─────────────────┘
```

> **Rule 1 (moq README)**: *"the relay MUST NOT know anything about your application, media codecs, or even the available tracks. … **No business logic in the relay.**"*

우리에게 필요한 크레이트만 추린 목록:

| 목적 | 크레이트 / 패키지 | 비고 |
|---|---|---|
| 라이브 pub/sub | `moq-net`, `moq-tokio` | 릴레이 불필요, 클라이언트↔릴레이 |
| 미디어 카탈로그·컨테이너 | `hang`, `moq-mux` | fMP4/CMAF·HLS |
| 캡처·코덱·재생 | `moq-video`, `moq-audio`, `moq-transcode` | ABR 사다리 온디맨드 |
| 룸·JSON 상태·아카이브 | `moq-json`, `moq-archive` | 채팅·자막·텔레메트리 공존 |
| 인증 | `moq-auth` | JWT |
| 인제스트 게이트웨이 | `moq-rtmp`, `moq-srt`, `moq-webrtc`(WHIP/WHEP), `moq-rtsp` | 기존 방송 도구 유지 |
| 릴레이 | `moq-relay` | RAM 캐시·JWT·멀티리전 클러스터 |
| CLI | `moq` (`moq-cli`, features `capture`,`play`,`transcode`) | FFmpeg 파이프 |
| 웹 | `@moq/net`, `@moq/hang`, `@moq/watch`, `@moq/publish`, `@moq/room`, `@moq/auth` | WebTransport + WebCodecs, WebSocket 폴백 |
| 네이티브 바인딩 | Swift/Kotlin/Python/Go/C++/C (`rs/moq-ffi`, UniFFI) | 모바일 앱 신규 개발 대체 가능 |

### 1.2 ricafort/LocalPeer (`iroh 1.5` 계열, MIT OR Apache-2.0)

| 기능 | 실체 | OpenTube 접점 |
|---|---|---|
| 영상 P2P 전송 | `iroh-blobs 0.105` — **BLAKE3 Bao chunk-range**, `HTTP 206`, QUIC pooled 커넥션, 시크 1초 | VOD 핫 캐시·시드 |
| 발견 | LAN mDNS + `iroh-gossip 0.103` mesh + BEP-44 DHT + `@handle#TAG` | 크리에이터 채널 발견(§4) |
| 채널 소유 | 영구 Ed25519 `LP1-…` 채널 ID, `@handle#TAG`, DNS TXT/`.well-known/localpeer.json` 검증, lookalike `pHash` | "채널 보험"(§5 리스크 완화) |
| Studio 임포트 | Google Takeout `.zip`, YouTube `subscriptions.csv`/FreeTube `.db`/NewPipe/OPML, 100% 오프라인 | 크리에이터 이주 경로 |
| 인코딩 | `av1_nvenc`/`av1_amf`/`av1_qsv`/`videotoolbox`, `-movflags +faststart` | 로컬 GPU AV1 |
| 라이브 | OBS `rtmp://127.0.0.1:19350/live`, 2초 CMAF/fMP4 P2P 청크 | MoQ 인제스트와 병행 가능 |
| AI | `tantivy 0.27`(발화 `.vtt` 인덱싱), 로컬 Whisper `.vtt`, 9 MCP 도구 | 로컬 검색·자막 |
| 피드/웹 | WebFinger/ActivityPub/RSS 정적 채널 사이트, OpenGraph 카드 | Odysee 대체 라이트 프론트 |
| 수익화 | XChaCha20-Poly1305 회원 전용, `LP_PASS1` 토큰, BOLT12 Zap | 장기 옵션(§6 보류) |

---

## 2. 통합 후 구조 (OpenTube 관점)

```
[크리에이터]
  OBS / 브라우저 ──RTMP/SRT/WHIP──┐            ┌── LocalPeer Studio (로컬 인코딩·임포트·보관)
                                  ▼            ▼
                        ┌───────────────────────────────┐
                        │  인제스트 게이트                  │
                        │  moq-rtmp / moq-srt / moq-webrtc │
                        │  moq-cli --features transcode    │
                        └───────────────┬───────────────┘
                                        ▼
  ┌──────────────┐   JWT(moq-auth)   ┌──────────────────┐
  │ OpenTube API │ ───────────────► │ moq-relay (바보)  │ ──► 시청자 (@moq/watch)
  │ (사용자·정산·  │                  │ 라우팅·캐시·팬아웃 │      · 100ms / 10s 지연 예산 선택
  │  에이전트)    │                  └──────────────────┘      · WebSocket 폴백
  └──────┬───────┘
         │ content_id = {blake3, arweave_txid}
         ▼
  ┌──────────────────────────┐        ┌────────────────────┐
  │ 핫 스토리지 (S3/R2)       │◄──────►│ iroh-blobs (LocalPeer │
  │                          │        │  seed 노드 / 시청자)   │
  └──────────┬───────────────┘        └────────────────────┘
             │ 인기작만 고정
             ▼
        Arweave (ANS-104)  ← 영구 보관 (인기작·크리에이터 옵션)
```

**핵심 불변식 3개**
1. **relay에는 로직 없음** — 권한은 OpenTube API가 발급한 JWT에 담는다(`moq-auth`).
2. **content_id 는 이중 주소** — `{blake3, arweave_txid?}`. 둘 다 없으면 **재생 불가로 명시**(조용한 실패 금지).
3. **P2P는 가속기** — 시드 0 이어도 HLS/MoQ 오리진 폴백으로 항상 재생(기존 §4 원칙 유지).

---

## 3. 시너지 장점 (근거 → 효과 → 비용)

| # | 장점 | 근거 | OpenTube 효과 | 비용/리스크 |
|---|---|---|---|---|
| 1 | **시청자별 지연 예산 분리** | moq "per-viewer latency budgets: 100ms / 10s / archive" | 라이브·VOD·숏폼을 한 파이프라인에서. §6.5 `재생 시작 p95`·`재버퍼링률` 목표에 직접 | 학습 곡선(QUIC/WebTransport), 초기 릴레이 1대 운영 |
| 2 | **P2P가 의존성에서 완전히 제거** | moq pull 모델 + `hang import capture --video demand` | §5 "P2P swarm 비어 있음" + "트랜스코딩 비용" 동시 완화 | 없음(오히려 비용 감소) |
| 3 | **크리에이터 이탈 방지 UX 확보** | LocalPeer Takeout 임포트 + `LP1-` 채널 소유 + 동결 방지 재업로드 | §1 "YouTube 수익화 차단 크리에이터" 타겟의 핵심 요구 | LocalPeer 데스크톱 앱 배포 부담(§7 Q3) |
| 4 | **시크 1초 내 P2P 스트리밍** | `iroh-blobs` BLAKE3 Bao chunk-range + `HTTP 206` | M3 `p95 재생 시작 < 2.5s` 목표 | iroh-blobs 의존(버전 고정 필요) |
| 5 | **검색·자막을 로컬에서** | `tantivy` + 로컬 Whisper `.vtt` | 프롬프트 로깅 리스크(§5 "무료 프로바이더 로깅") 없이 검색·캡션 | 크레이트 도입 심사(§7 Q4) |
| 6 | **OBS 인제스트 그대로** | `moq-dev/obs` 플러그인 + `moq-rtmp`/`moq-srt`/WHIP | 크리에이터 도구 변경 없음 | 게이트웨이 운영 1개 추가 |
| 7 | **모바일 네이티브 재사용** | moq Swift/Kotlin/C 바인딩 | §3.1 "모바일 앱 신규(RN/Flutter)" 결정 대체 가능 | 바인딩 최소 지원 확인(§7 Q5) |
| 8 | **CDN을 직접 짓지 않음** | `moq-relay` 클러스터 or Cloudflare/moq.pro | §3.1 "인프라 단일 리전 → CDN → 리전2" 단순화 | 벤더 종속(관리형 선택 시) |
| 9 | **오픈소스 사회 신뢰** | WebFinger/ActivityPub/RSS/NIP-71 | Fediverse·Nostr 확장 옵션 | 지금은 범위 외 |

---

## 4. 계층별 역할 분담 (누가 무엇을 소유하는가)

| 계층 | 오너 | 만들 것 | 만들지 말 것 |
|---|---|---|---|
| 미디어 전송 | moq (`moq-relay`, `moq-net`) | 릴레이 1대 + JWT | 앱 로직·DB·사용자 테이블 |
| 미디어 컨테이너 | moq (`hang`, `moq-mux`) | 카탈로그·fMP4 | 커스텀 프로토콜 |
| P2P 보관·시드 | LocalPeer (`iroh-blobs`) | 크리에이터 노드 / 팬 seed | **제품 백엔드로 사용 금지** |
| 로컬 인코딩 | LocalPeer Studio | AV1 GPU 인코딩·임포트 | 서버 트랜스코딩 대체(불가) |
| 검색·자막 | LocalPeer (`tantivy`, Whisper) | 로컬 인덱스 스키마 | 서버 전체 검색 대체(별도 구현) |
| API·정산·에이전트 | **OpenTube** | 사용자·크리에이터·포인트·MCP | — |

---

## 5. 지켜야 할 경계 (실패 지점)

| 경계 | 규칙 | 근거 |
|---|---|---|
| relay 불변식 | `moq-relay` 에 영상별 권한 판정·결제·에이전트 로직 **금지**. 입력은 JWT만 | moq README Rule 1 |
| 저장 이중화 | `content_id = {blake3, arweave_txid?}`, 둘 다 없으면 `unavailable` **명시적 상태** | §5 "Arweave 비용" + "조용한 실패 금지" |
| 시청자 P2P 기여 ≠ 포인트 | LocalPeer "Unlinkable 30s Swarm View Receipts" 를 **원장에 직결 금지**. 절감 지표로만 | §7/§14.11 포인트 어뷰징 |
| 에이전트 노출 | LocalPeer 9 MCP 도구는 **Studio 채널로만**. 제품 이벤트 경로 미개입, `draft-only` 유지 | §5 프롬프트 인젝션 |
| 라이선스 | moq·LocalPeer 모두 MIT/Apache-2.0 → **AGPL 회피 결정 유지**. `THIRD_PARTY_NOTICES` 에 기재 | §3.3 |
| HLS 폴백 | `moq-hls` / `moq import` 로 HLS 생성 → 기존 재생 경로 유지 | "시드 0 재생" 원칙 |
| LocalPeer 신뢰 | 크리에이터 개인키 서명 미러를 **자동 인덱싱 금지**. OpenTube 측 검증 후 인덱싱 | §7 무결성 |

---

## 6. 하지 말 것 / 지금 보류할 것

- ✅ **하지 말 것**: LocalPeer 를 OpenTube 백엔드로 사용(§12.6 "Moltis 오용 비용 10~30배" 와 같은 함정)
- ✅ **하지 말 것**: moq-relay 에 비즈니스 로직 이식
- ✅ **하지 말 것**: 시청자 P2P 기여를 포인트로 직접 보상(봇 파밍)
- ⏸ **보류**: LocalPeer BOLT12 Zap / XChaCha20 회원 전용 결제 — §3.1 "Stripe + 비양도 포인트" 결정과 충돌. **Phase 4 이후**
- ⏸ **보류**: Nostr/Blossom/R2 미러 — 지금은 OpenTube 자체 핫 스토리지로 충분
- ⏸ **보류**: moq-studio(네이티브 GPU 스튜디오) — LocalPeer Studio 와 역할 중복, 택1은 §7 Q3

---

## 7. 확인이 필요한 항목 (구현 전 블로커)

| Q | 질문 | 왜 지금 정해야 하나 |
|---|---|---|
| **Q1** | 재생 1차 프로토콜을 **MoQ로 할 것인가, HLS 1차 + MoQ는 라이브 전용**으로 할 것인가? | §4 "시드 0 재생 보장" 원칙상 **후자 권장**(라이브만 MoQ, VOD는 HLS+MoQ 병행). 결정 전 구현 착수 금지 |
| **Q2** | Arweave가 계속 **영구 저장 정본**인가, `iroh-blobs`를 정본으로 승격하는가? | §5 비용 vs "데이터가 플랫폼 밖" 증명의 트레이드오프 |
| **Q3** | LocalPeer 배포 형태: **독립 데스크톱 앱**(권장, 리스크 최소) / Studio 번들 / 팬용 경량 seed 노드 | 배포·업데이트·서명 키 관리가 제품 범위를 바꾼다 |
| **Q4** | `tantivy`·`iroh-*` 크레이트를 직접 의존할 것인가, **스키마·알고리즘만 차용**할 것인가? | §3.1 "기술은 60% 이미 있다" 원칙과 "업스트림 유지보수 의존" 리스크의 균형 |
| **Q5** | iOS/Android 바인딩을 **moq Swift/Kotlin 사용**으로 갈 것인가 RN/Flutter 신규로 갈 것인가? | 모바일 M4~M7 일정에 직접 영향 |

---

## 8. 마일스톤 삽입 (기존 §6.4 에 추가)

| M | 기존 | 통합 추가 | 완료 기준 |
|---|---|---|---|
| **M1′** | 아키텍처 확정 + HLS PoC | `moq-relay` 1대 + `moq-cli` OBS 인제스트 PoC + `@moq/watch` 재생 1건 | **로컬 라이브 1건 지연 < 1s** + HLS 폴백 1건 동시 |
| **M1″** | MCP 서버 + 웹훅 | LocalPeer **MCP 9 도구를 Studio 전용** MCP 서버로 노출 | 승인 플로우 유지, 제품 경로 미개입 |
| **M2′** | 업로드→재생 E2E | `content_id` 테이블 + `iroh-blobs` Bao range 서빙 PoC | 시드 0 재생 + **시크 1초 내** |
| **M3′** | 페이지·피드·검색 | `tantivy` 로컬 인덱스 **스키마 차용**(크레이트 도입 여부는 Q4) | 검색 p95 목표 |
| **M8′** | 에이전트 | LocalPeer 임포터(Takeout/subscriptions.csv)를 크리에이터 온보딩에 연결 | 크리에이터 50명 이주 테스트 |

---

## 9. 리스크 추가분 (기존 §7 레지스터에 append)

| 리스크 | 영향 | 완화 |
|---|---|---|
| moq 생태계가 표준 이전(moq-lite 는 IETF moq-transport 의 **포워드 호환 부분집합**) | 중간 | `hang`/`moq-lite` 버전 고정, HLS 폴백 유지 |
| WebTransport 브라우저 지원 격차 | 중간 | `moq-webrtc` 게이트웨이 + WebSocket 폴백(`moq.dev` 가 제공) |
| LocalPeer 단일 메인테이너 | 중간 | `iroh-blobs`/`iroh-gossip` 자체는 iroh 생태계. LocalPeer 는 **앱**이며 교체 가능(Q4) |
| iroh-blobs 의존 시 QUIC 네트워크 운영 | 중간 | 시드 노드만 운영, 오리진은 S3/R2 유지 |
| AV1 인코딩 장비 현황 | 중간 | 소프트웨어 폴백(H.264/HEVC) 유지 |

---

## 10. 다음 (문서 승인 후)

1. §7 Q1~Q5 답을 이 문서에 기록(결정 로그).
2. **M1′ PoC 체크리스트** 작성 — 명령 단위(`moq-relay` 기동, OBS RTMP → MoQ, `@moq/watch` 재생, HLS 폴백).
3. `THIRD_PARTY_NOTICES` 에 moq / LocalPeer / iroh 크레이트 기재.
