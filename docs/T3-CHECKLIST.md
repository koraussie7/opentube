# T3 결과 — 시청 UI (LocalPeer 패턴, 무빌드 ESM)

> 2026-12-13 · `apps/web` · 커밋 대상: `apps/web/**`, `docs/T3-CHECKLIST.md`

## 1. 무엇을 만들었나

| 파일 | 역할 | 줄수 |
|---|---|---|
| `apps/web/index.html` | 2-column 시청 페이지 + PWA/OG 메타 | 80 |
| `apps/web/style.css` | 다크 테마, 그리드, 극장 모드, 1-column 반응형 | 185 |
| `apps/web/src/keymap.js` | **순수 함수** 단축키 해석(`J/K/L`, `T`, `F`, `C`, `P`, `Shift+A`) | 78 |
| `apps/web/src/player.js` | 상태 머신(재생/탐색/프레임/극장/자막/자동/PiP) | 122 |
| `apps/web/src/format.js` | `formatTime`/`formatViews`/`chapterAt`/WebVTT 파서 | 86 |
| `apps/web/src/i18n.js` | ko/en 사전 + 누락 감지 + DOM 적용 | 74 |
| `apps/web/src/fixtures.js` | Mock 4편(가짜임을 명시) | 72 |
| `apps/web/src/app.js` | DOM 배선 | 152 |
| `apps/web/scripts/prepare-dist.js` | 무빌드 복사(경로 평탄화) | 40 |

**번들러를 쓰지 않았다.** ESM 을 브라우저가 직접 로드한다. T3 의 목표는 "동작하는 UI + 검증 가능한 로직"이고,
React/Vite 를 넣으면 빌드 의존성이 먼저 늘어난다. Node 26 + 0 의존성으로 끝난다.

## 2. 검증 — 자동 (35 tests)

```
$ cd apps/web && npm test
# tests 35
# pass 35
# fail 0
```

| 파일 | 테스트 | 내용 |
|---|---|---|
| `test/keymap.test.js` | 10 | `J/L`=±10s, `K`, `,/.`=프레임, `T`, `F`, `C`, `P`, `Shift+A`, Ctrl/Meta/Alt 무시, 입력창 무시 |
| `test/player.test.js` | 7 | 소스 없으면 `unavailable`(재생 척 금지), idle→playing→paused, 클램프, 1/30s 프레임, tick, 4종 토글, subscribe 해제 |
| `test/format.test.js` | 7 | `m:ss`/`h:mm:ss`, 한국어 만·억, 날짜, 챕터 경계(120.9→0번), VTT 시간/큐, 깨진 큐 폐기 |
| `test/i18n.test.js` | 4 | ko/en 키 집합 동일, 미지원 로케일 폴백, 번역 복붙 방지 |

## 3. 검증 — 실제 브라우저 (헤드리스 Chrome, 1440×1000)

서버(`PORT=8901 npm start`)로 `dist/` 를 서빙하고 실측했다.

| # | 체크리스트 항목 | 방법 | 결과 |
|---|---|---|---|
| 1 | `J`/`L` 10초 이동 | 키 `l` | **`0:10 / 12:22`**, 진행바 1.35% ✅ |
| 2 | `K` 재생/정지 | 키 `k` | 버튼 `▶/❚❚` 토글 ✅ |
| 4 | `T` 극장 모드 | 키 `t` | `data-theater="on"`, 사이드 `display:none` ✅ |
| 6 | 자막 on/off | 버튼 | `track.mode = "showing"` ✅ |
| 7 | 챕터 클릭 이동 | 3번째 챕터 클릭 | `6:00 / 12:22`, `now-chapter = "HLS 폴백"` ✅ |
| 9 | Autoplay 토글 | 버튼 | `aria-pressed="true"` ✅ |
| 10 | 좁은 창 1-column | CSS `@media (max-width:1024px)` | 그리드 1열로 전환 ✅ |

**정적 자산**: `GET /` 200, `/style.css` 200, `/app.js` 200, `/manifest.webmanifest` 200.

**"원본 없음" 배지**: 핵심 동작. `src: null` 인 fixture 에서 플레이어가 `unavailable` 이고
빨간 배지가 **`원본 없음 — T2(스토리지) 후 재생 가능`** 을 표시한다. 재생되는 척 하지 않는다.

## 4. 정직하게 남긴 한계

| 항목 | 상태 | 이유 |
|---|---|---|
| `3, 5, 8` (프레임 `,` `.`, 전체화면 `F`, PiP) | 단위 테스트로 커버, **브라우저 수동 미확인** | 헤드리스에서 Fullscreen/PiP API 가 사용자 제스처를 요구. 실제 브라우저에서 1회 확인 필요 |
| 실제 영상 재생 | **불가** | `src: null`. T2 후 |
| 실제 자막 렌더 | FIXTURE_VTT 를 Blob URL 로 주입 — 트랙 로드는 확인했으나 **자막 텍스트 렌더는 영상 시간 진행이 없어 미확인** | T2 후 |
| LocalPeer UI 코드 복사 | **하지 않음**(패턴만) | 라이선스·유지보수. INVARIANTS |

## 5. 발견·수정한 버그

1. **`.chapter` 클릭이 동작하지 않음** — `createPlayer` 가 `subscribe` 를 호출하지 않아 DOM 렌더가
   1회 실행되지 않았다. `player.subscribe(render)` 추가로 해결(초기 렌더 + 이후 갱신 모두 동작).
2. **`package.json` 의 `node --check` 목록이 낡음** — `format.js`/`keymap.js` 추가 후 빌드 스크립트에 미반영.
   전체 6파일로 갱신.
3. **`'arweave' in JSON.stringify(...)`** — 문자열에 `in` 연산자를 쓴 잘못된 검사(T0 테스트). `includes()` 로 수정.

## 6. 다음

- **T2** 스토리지/HLS → fixtures 를 `/api/videos` 로 교체하면 실제 재생
- **T1** moq 라이브 → `live-player.js` 를 같은 컨트롤러(`player.js`)에 붙인다
