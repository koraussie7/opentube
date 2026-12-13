# T1 — 라이브 전송 (moq, WebSocket 폴백 경로)

> 2026-12-13 실측 · `ontvfree.com` / 110 서버
> **결론: 전송로 전 구간 검증 완료. 재생(비디오 트랙)은 미완.**

---

## 0. 한 줄

Cloudflare → charon(Caddy) → nginx(8080) → moq-relay(4443) → **WebSocket 101** → **방송 발견 성공**.
브라우저가 `announced: add=live/demo` 를 받는다. **다만 송출된 트랙에 비디오가 없어 화면이 나오지 않는다.**

---

## 1. 왜 WebTransport 가 아닌 WebSocket 인가

| 제약 | 실측 | 결론 |
|---|---|---|
| UDP/443 | `charon` 컨테이너가 `0.0.0.0:443/udp` 점유(`docker-proxy`) | QUIC 불가 |
| Cloudflare Proxied | TCP 만 통과 | UDP 경로 없음 |
| iptables | 8899/8900 등 DROP 목록 | 새 UDP 포트 개방 필요 |

→ **`wss://` WebSocket 경로가 유일한 현실 책임 경로**(T1-a).
정공법(WebTransport)이 필요하면 `live.ontvfree.com` 을 **DNS only** 로 돌리고 UDP 포트를 여는 T1-b.

---

## 2. 최종 구성 (실측 동작)

```
브라우저 ──wss──> Cloudflare ──> charon/TLS(443)
                                  └─ reverse_proxy 172.17.0.1:8080
                                       └─ nginx server_name ontvfree.com
                                            ├─ /       → 127.0.0.1:8901 (OpenTube)
                                            ├─ /media/ → 127.0.0.1:8901
                                            └─ /moq    → 127.0.0.1:4443 (WebSocket)
                                                          └─ moq-relay (web.http.listen)
                                                               └─ auth: MOQ_AUTH_PUBLIC=""
```

### 2.1 relay systemd (`/etc/systemd/system/moq-relay.service`)

```
ExecStart=/opt/moq/bin/moq-relay \
  --listen 127.0.0.1:4499 \
  --listen-tls-generate localhost \
  --web-http-listen 127.0.0.1:4443
Environment=MOQ_AUTH_PUBLIC=""
```

| 플래그 | 이유 |
|---|---|
| `--web-http-listen` | **평문 HTTP + WebSocket 폴리필**. `--web-https-listen` 은 QUIC/443 이라 불가 |
| `--listen 127.0.0.1:4499` | QUIC 리스너를 비기본 포트로(443 은 charon 점유) |
| `MOQ_AUTH_PUBLIC=""` | **빈 접두어 = 모든 경로 익명 허용**. `anon` 으로 두면 role 없는 JS 세션이 거부됨 |

### 2.2 nginx (`/etc/nginx/sites-available/ontvfree.com.conf`)

```nginx
location /moq {
    proxy_pass http://127.0.0.1:4443;
    proxy_http_version 1.1;
    proxy_set_header Upgrade    $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_read_timeout 3600s;
    proxy_buffering off;
}
```

> ⚠ `map $http_upgrade $connection_upgrade` 는 **`/etc/nginx/conf.d/ws-upgrade.conf` 에 이미 정의**되어 있다.
> 이 파일에 다시 정의하면 `nginx -T` 에 2번 나오고 프록시가 깨진다(실측).

---

## 3. 검증 증거

| 검증 | 명령 | 결과 |
|---|---|---|
| 외부 WSS 업그레이드 | `curl --http1.1 -H 'Upgrade: websocket' ... -H 'Sec-WebSocket-Protocol: qmux-02' https://ontvfree.com/moq` | **HTTP 101** |
| relay 로그 (publisher) | `journalctl -u moq-relay` | `moq-net-rs accepted ... request.role=Some(Publisher) root=Path("")` |
| relay 로그 (subscriber) | 동일 | `moq-net-js accepted ... request.role=None root=Path("moq")` |
| 방송 목록 | `moq --connect http://127.0.0.1:4443 announced` | **`+ live/demo`** |
| 브라우저 | console | **`announced: add=live/demo`** |
| 기존 사이트 | `curl -H 'Host: muhantube.com'` | 200 (무영향) |

### 3.1 WebSocket 규칙 (추측 불가였던 것)

`@moq/qmux/session.js` 에서 확인:

```
Sec-WebSocket-Protocol: qmux-02
URL path: 그대로 (relay 루트 기준)
```

`qmux-01`, `moql`, `moq-lite` 는 모두 400/404.

---

## 4. ❌ 미완 — 재생이 안 되는 이유

### 4.1 증상

```
announced: add=live/demo            ✅
subscribe ... unauthorized / timeout ❌
```

### 4.2 원인 (관측된 트랙)

송출(`moq import ts`)이 만든 트랙:

```
catalog.json
1.aac
0x0011-0x42.si
```

**비디오 트랙이 없다.** `moq import ts` 가 ffmpeg 의 H.264 elementary stream 을
비디오 트랙으로 잡지 못하고 `.si`(system info)만 만든 상태다.
따라서 `@moq/watch`(= `hang` 카탈로그 기반)이 재생할 비디오를 찾지 못한다.

### 4.3 다음에 시도할 것 (우선순위)

| # | 시도 | 근거 |
|---|---|---|
| 1 | `moq import ts` 대신 **`moq-cli --features capture,transcode`** 로 직접 publish | `hang` 카탈로그를 만들도록 설계된 경로 |
| 2 | ffmpeg 출력을 **fMP4/CMAF**(`-f mp4 -movflags frag_keyframe+empty_moov`)로 변경 | TS demuxer 가 H.264 를 못 잡는 문제 회피 |
| 3 | `moq --features ffmpeg` 빌드 사용 | 릴리스 바이너리에 ffmpeg 피처가 없을 수 있음 |
| 4 | `@moq/publish`(브라우저)로 브라우저가 직접 송출 | 서버 인코더 문제를 우회해 재생 경로만 먼저 검증 |

**권고: 4 → 2 → 1 순**. 4번은 서버 인코딩을 건너뛰고 **재생 경로가 맞는지** 먼저 확인한다.

---

## 5. 코드 변경 요약

| 파일 | 변경 |
|---|---|
| `apps/web/src/live.js` | 신규 — `relayBase()`= `/moq`, `broadcastName()`= `<room>/<id>`, `mountLive()` |
| `apps/web/test/live.test.js` | 신규 — URL 규칙 3 테스트 |
| `apps/web/index.html` | 라이브 패널(`#live-panel`, `#live-host`) |
| `apps/web/style.css` | 라이브 패널 스타일 |
| `apps/web/src/app.js` | `?live=<id>` 일 때만 마운트 |
| `deploy/nginx-ontvfree.conf` | `map` 중복 제거, `/moq` WSS 프록시 |
| `deploy/moq/relay.service` | relay systemd |
| `deploy/moq/stream.service` | 데모 송출 systemd(ffmpeg→moq) |

### 5.1 함정 기록

- `relayBase()` 에 `/moq/anon` 을 넣으면 경로가 **이중**이 되어 404.
  `--connect` 는 **relay 루트**를 받고 broadcast 경로가 `/` 아래 붙는다.
- `<moq-watch paused>` 를 처음부터 걸면 구독을 시작하지 않는다.
- Cloudflare 는 HTTP/2 로 WebSocket 업그레이드를 통과시키지 않는다(`curl --http1.1` 필요).
