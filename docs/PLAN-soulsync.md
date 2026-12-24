# PLAN — SoulSync 통합: OpenTube 채택 (UI + 오디오 플레이어)

> 작성 2026-12-13 · 대상: [`Nezreka/SoulSync`](https://github.com/Nezreka/SoulSync) (**MIT**)
> 실측: `webui/` 는 **React 19 + TanStack Router + Vite**, 그러나 **플레이어 본체는 바닐라 JS**
> `static/media-player.js` **4,267줄**, `media-player-v2.css`, **155개 테스트**(플레이어 7종)
>
> **결론**: SoulSync 의 가치는 **"전역 오디오 플레이어 + 큐 + 재생 기록"** 이고, 이건 OpenTube 에
> **정확히 없는 것**이다. UI 는 **패턴·CSS·계약을 차용**하고, React 앱 전체는 가져오지 않는다.

---

## 0. 한 장

| SoulSync 자산 | 줄수/규모 | OpenTube 현황 | 판정 |
|---|---|---|---|
| **`media-player.js`** | **4,267** | 없음(영상만) | ✅ **이식 대상** — 바닐라 JS 라 우리 ESM 과 맞는다 |
| `media-player-v2.css` | ~1,000 | 없음 | ✅ **그대로 채용** |
| `#audio-player` 전역 엘리먼트 | 1개 | 없음 | ✅ 계약으로 채택 |
| `np-modal-overlay` (Now Playing) | 1 | 없음 | ✅ UI 채용 |
| 큐·반복·셔플 상태 | `npRepeatMode: off\|all\|one` | 없음 | ✅ 채택 |
| 재생 기록(scrobble) | 있음 | 없음 | 🟡 **T6 이후**(개인정보 검토) |
| React 19 앱 전체 | 155 테스트 | 무빌드 ESM | ❌ **미채택** |
| 서버(Flask/Spotify/Deezer) | 대규모 | OpenTube 자체 서버 | ❌ 미채택 |

> **핵심**: SoulSync 의 플레이어가 **바닐라 JS** 라서 우리 **무빌드 ESM 전제와 호환**된다.
> React 앱은 버리고 **플레이어 레이어만** 가져온다 — 이게 가능한 이유이자 유일한 안전한 경로.

---

## 1. 왜 이 통합이 지금 맞는가

### 1.1 우리의 공백 (실측)

| 영역 | OpenTube 현재 |
|---|---|
| 영상 재생 | ✅ `hls.js` + `player.js`(상태머신) |
| **오디오 재생** | ❌ **없음** |
| **재생 큐** | ❌ 없음(Up Next 는 링크 목록일 뿐) |
| **재생 상태 지속** | ❌ 없음(새로고침하면 처음부터) |
| **Now Playing 전역 UI** | ❌ 없음 |

`app.js` 의 `ended` 처리는 `location.search = '?v=...'` 로 **페이지를 이동**합니다.
SoulSync 는 **페이지 이동 없이 오디오를 이어서** 재생합니다. 이게 진짜 격차입니다.

### 1.2 SoulSync 의 계약 (실측)

```
#audio-player                        전역 <audio> 하나
media-player.js:15   audioPlayer = document.getElementById('audio-player')
media-player.js:18   audioPlayer.addEventListener('timeupdate', updateAudioProgress)   ← 6개 핸들러
media-player.js:1498 npRepeatMode = 'off' | 'all' | 'one'
media-player.js:2528 updateNpProgress()
media-player.js:2639 repeatOn / repeatOne 로직
index.html:3250      <div class="np-modal-overlay hidden" id="np-modal-overlay">
```

**테스트 계약**(`src/test/media-player-contract.test.ts`): `startAudioPlayback`, `playQueueItem`, `playTrackList`
— 이 세 함수가 **서버 실패/디코드 실패/자동재생 거부** 각각의 경로를 검증합니다.

---

## 2. 통합 설계

### 2.1 채택 방식 — "전역 엘리먼트 + 순수 큐 로직"

```
apps/web/
  index.html            ← <audio id="audio-player" hidden> + Now Playing 오버레이 추가
  src/
    queue.js            ← 신규: 큐·반복·셔플 **순수 상태** (SoulSync npQueue 규칙)
    audio-player.js     ← 신규: #audio-player 제어 (SoulSync 이벤트 바인딩 패턴)
    now-playing.js      ← 신규: 오버레이 UI (SoulSync np-modal CSS 채용)
  style.css             ← media-player-v2.css 의 클래스만 이식
```

**이유**: SoulSync 4,267줄은 Spotify/Deezer/다운로드/크로스페이드 등 **외부 통합**이 대부분이다.
우리에게 필요한 건 그 중 **큐·반복·진행률·전역 엘리먼트** 부분(추정 600~800줄)이고,
나머지를 끌어오면 MIT 고지 이상의 **유지보수 부담**이 생긴다.

### 2.2 큐 규칙 (SoulSync 실측 → 우리 순수 함수)

| SoulSync | 우리 `queue.js` |
|---|---|
| `npQueue`, `npQueueIndex` | `{ items, index }` |
| `npRepeatMode: 'off'\|'all'\|'one'` | `repeat: 'off'\|'all'\|'one'` |
| `npQueueIndex < npQueue.length - 1 \|\| repeatMode === 'all'` (13·22·1792행) | `hasNext(state)` 동일 규칙 |
| `npRadioMode` | `radio: boolean` |

**이 규칙이 핵심**이다. "다음 곡이 있는가" 판정이 세 곳에서 **중복 구현**되어 있었고, 우리는 **한 함수**로 만든다.

### 2.3 전역 오디오 계약 (채택)

```js
// audio-player.js
const EL_ID = 'audio-player';      // SoulSync 와 동일한 id — CSS/테스트 호환
// 이벤트: timeupdate(6개 핸들러 대신 1개로 통합), ended, loadedmetadata, error
```

**SoulSync 의 실수를 반복하지 않는다**: 그들은 `timeupdate` 에 **6개 핸들러**를 붙였습니다.
우리는 **1개**로 통합하고(`app.js` 의 `durationFixed` 패턴 재사용) 각 관심사를 콜백으로 넘긴다.

### 2.4 Now Playing UI (채용)

| SoulSync 클래스 | 우리 적용 |
|---|---|
| `.np-modal-overlay` | `#now-playing` 오버레이 |
| 큐 목록·진행 바·반복 버튼 | 동일 형태 |
| 미니 플레이어 | 🟡 2단계(모바일) |

---

## 3. 단계 (의존성 순)

| 단계 | 작업 | 검증 | 위험 |
|---|---|---|---|
| **S1** | `queue.js` — 큐·반복·셔플 **순수 함수** | 단위 테스트 15+ (SoulSync 규칙 재현) | 낮음 |
| **S2** | `<audio id="audio-player">` + `audio-player.js` (이벤트 1개 통합) | 실제 파일 재생 | 낮음 |
| **S3** | `now-playing.js` + CSS 이식 | 브라우저 확인 | 낮음 |
| **S4** | `app.js` 의 `ended` → **페이지 이동 대신 큐 다음 곡** | 큐 연속 재생 | 중(기존 동작 변경) |
| **S5** | 상태 지속(localStorage: 반복모드·볼륨) | 새로고침 후 유지 | 낮음 |
| **S6** | 오디오 전용 업로드(`mime` audio/*) | mp3 업로드 → 재생 | 중 |

> **S4 가 가장 중요**: 지금은 영상이 끝나면 **페이지가 이동**합니다.
> SoulSync 처럼 **오디오는 페이지 이동 없이 이어진다**로 바꾸는 것이 이 통합의 본질이다.

---

## 4. 라이선스 (MIT — 고지 필수)

SoulSync 는 **MIT** 입니다. 코드를 복사하는 모든 파일에:

```js
// Portions derived from SoulSync (MIT)
// https://github.com/Nezreka/SoulSync
```

`THIRD_PARTY_NOTICES` 추가. **AGPL 회피 결정 유지**(MIT 는 고지만 하면 된다).

---

## 5. 하지 말 것 (정직하게)

| 항목 | 이유 |
|---|---|
| **React 19 앱 전체 이식** | 우리는 무빌드 ESM. 빌드 도구 도입은 T3 의 결정(번들러 없음)을 뒤집는다 |
| SoulSync **서버**(Flask, Spotify/Deezer/yt-dlp) | OpenTube 자체 서버와 정면 충돌. 저작권·약관 위험 |
| **크로스페이드·다운로드 자동화** | 우리에게 오디오 라이선스 체계가 없다 |
| `timeupdate` 핸들러 6개 | 그들의 실수. 1개로 통합 |
| scrobble(재생 기록) | 개인정보·감사 요건. **T6 이후 별도 검토** |

---

## 6. 검증 기준 (실측 가능)

| 단계 | 통과 조건 |
|---|---|
| S1 | `hasNext` 가 `off`(마지막곡=false) / `all`(마지막곡=true) / `one`(항상=true) 를 정확히 반환 |
| S2 | `<audio>` 의 `currentTime` 진행이 UI 에 0.1초 이내 반영 |
| S3 | 오버레이 열기/닫기, 큐 항목 클릭 → 해당 곡 재생 |
| S4 | 영상 1편 종료 → **페이지 이동 없이** 다음 곡 재생(URL 불변) |
| S5 | 반복모드 변경 후 새로고침 → 유지 |

---

## 7. 남은 확인 (착수 전)

| Q | 질문 |
|---|---|
| **Q1** | 오디오 파일을 **업로드**할 것인가, 아니면 영상의 **오디오 트랙만 재생**할 것인가? (S6 범위 결정) |
| **Q2** | `ended` 동작 변경(S4)이 기존 "다음 영상으로 이동" UX 를 대체해도 되는가? |
| **Q3** | 미니 플레이어(모바일 하단 바)를 1단계에 넣을 것인가? |

**권고**: Q1=오디오 업로드 포함, Q2=영상은 이동 유지·오디오는 이어재생, Q3=2단계로.
