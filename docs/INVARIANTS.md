# INVARIANTS — 리뷰 체크리스트

모든 PR 은 이 목록을 확인한다. 하나라도 어기면 **머지하지 않는다.**

| # | 불변식 | 확인 방법 |
|---|---|---|
| 1 | `moq-relay` 에 비즈니스 로직 없음 — 권한은 JWT | `deploy/moq/` 에 DB 접근·사용자 판정 코드 0건 |
| 2 | 영상 원본은 **한 곳**(S3/R2) | `videos.media_path` 만 존재. 파생물은 `derived_prefix` |
| 3 | P2P는 선택 — 시드 0 에서도 재생 | HLS 폴백 경로가 항상 존재 |
| 4 | **Arweave 없음** | `grep -riE 'arweave\|irys' .` → 0건(이 문서 제외) |
| 5 | **"영구 보관" 문구 없음** | `grep -riE 'permanent\|forever\|영구 보관' .` → 0건 |
| 6 | 로컬 추론·SwarmLLM 은 **dev 전용** | `deploy/`, `server/src/` 에 해당 엔드포인트 0건 |
| 7 | `content_id` 는 `blake3:<hex>` | `isContentId()` 를 통과하지 않는 값 저장 금지 |
| 8 | 미구현 엔드포인트는 **501 + error**, 빈 200 금지 | `/api/*` 각 라우트 |
| 9 | 보관 등급은 **등급·만료일만** 노출, 영구성 약속 금지 | `/api/videos/:id` 응답 |

## 왜 8번이 중요한가

빈 200 은 "있다"는 거짓 신호다. UI 가 빈 목록을 정상으로 렌더하고, 장애가 조용히 사라진다.
**501 + `{error:'not_implemented', feature, plan}`** 이 정직한 응답이다.
