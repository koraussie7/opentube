# OpenTube

탈중앙 지향 비디오 플랫폼. **OpenLive 와는 별개의 프로젝트다.**

- 스택: Node + Express(서버) / 정적 웹 클라이언트 / SQLite(초기) + S3·R2(미디어)
- 라이브: [moq](https://github.com/moq-dev/moq) (`moq-relay` + `@moq/watch`)
- 미디어 원본: **한 곳**(S3 또는 R2) — Arweave 없음
- UI 패턴: [LocalPeer](https://github.com/ricafort/LocalPeer) 의 시청 UX(패턴 참고, 코드 복사 아님)

## 문서

| 문서 | 내용 |
|---|---|
| `docs/PLAN.md` | 통합 계획(T0~T7) — **정본** |
| `docs/INVARIANTS.md` | 아키텍처 불변식 = 리뷰 체크리스트 |
| `docs/VERSIONS.md` | 도구 버전·측정 절차 |
| `docs/DEV-INFERENCE.md` | 로컬 추론 백엔드(개발 전용) |

## 개발

```bash
npm install
npm run dev      # http://127.0.0.1:8900
npm test
```

## 상태

- [x] T0 저장소 골격
- [x] T3 시청 UI (LocalPeer 패턴)
- [x] T2 스토리지 — 업로드 → HLS(fMP4) → 매니페스트 → 원본 다운로드
- [ ] T1 moq 라이브 (다음)
- [ ] T4 임포터
- [ ] T5 검색
- [ ] T6 보관 정책
- [ ] T7 에이전트·기억
