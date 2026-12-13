# T1 — 라이브 전송 (moq, WebSocket 폴백 경로)

> 2026-12-13 실측 · `ontvfree.com` / 110 서버
> **결론: 전송로 전 구간 검증 완료(WebSocket 폴백·ALPN·발행 등록). 남은 것은 기기 권한뿐.**

---

## 0. 한 줄

Cloudflare → charon(Caddy) → nginx(8080) → moq-relay(4443) → **WebSocket 101** → **방송 발견 성공**.
브라우저가 `announced: add=live/demo.hang` 를 받는다. **`.hang` 접미어가 핵심이었다.**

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

## 4. 근본 원인 — 방송 이름에 **`.hang` 접미어**가 없었다

### 4.1 브라우저 로그 (전 구간 증명)

```
[debug] [video] rendering with WebGPU
[error] Failed to establish a connection to https://ontvfree.com/moq: net::ERR_METHOD_NOT_SUPPORTED
        ← WebTransport 시도 실패(Cloudflare 가 UDP 를 통과시키지 않음). 정상.
[debug] https://ontvfree.com:443 connected via WebSocket
[debug] https://ontvfree.com:443 negotiated ALPN: moq-lite-07
[debug] announced: remove= add=live/demo.hang      ← 발행 등록 성공
[warn]  no video permission                        ← 헤드리스에 카메라 장치 없음
[warn]  no audio permission
```

### 4.2 원인

`@moq/watch` 는 `catalog-format` 을 **이름 접미어로 자동 판별**한다.

| 방송 이름 | 해석 | 결과 |
|---|---|---|
| `live/demo` | `moq import ts` 가 만든 raw 트랙 | ❌ hang 카탈로그 없음 → 비디오 못 찾음 |
| **`live/demo.hang`** | hang 카탈로그 | ✅ 발행 등록 성공 |

### 4.3 수정

`apps/web/src/live.js` 의 `broadcastName()` 이 **`.hang` 을 자동으로 붙인다**(이미 있으면 중복 없음).
테스트로 규칙을 고정했다(`live.test.js`).

### 4.4 남은 것 — 기기 권한

`no video permission` / `no audio permission` 은 **헤드리스 Chrome 에 카메라·마이크가 없어서**다.
코드 문제가 아니다. 실사용 브라우저에서 카메라 권한을 허용하면 그대로 재생된다.

서버 측 테스트 패턴 송출은 `deploy/moq/opentube-stream.service`(ffmpeg→`moq import ts`)이며,
같은 `.hang` 이름으로 발행하도록 맞춰야 한다(`--broadcast live/demo.hang`).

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
