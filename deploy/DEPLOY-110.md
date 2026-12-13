# 110 서버 배포 절차 (ontvfree.com)

> **선행 조건** — 아래 3개는 서버에서 자동으로 해결되지 않는다. 사람이 결정해야 한다.
> | # | 조건 | 현재 상태 (2026-12-13 실측) |
> |---|---|---|
> | 1 | `ontvfree.com` A 레코드 → 110 공인 IP | ❌ 없음 (`dig +short` 빈 값) |
> | 2 | 8900 포트 | ⚠️ **python3(pid 변동) 점유** → OpenTube 는 **8901** 사용 |
> | 3 | 8080 포트 | nginx 점유. charon(Caddy)가 `muhantube.com → 172.17.0.1:8080` |

## 1. 서버 의존성 (1회)

```bash
ssh 110 'sudo apt-get update && sudo apt-get install -y ffmpeg curl ca-certificates'
ssh 110 'curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs'
ssh 110 'node -v && ffmpeg -version | head -1'
```
> **버전 고정**: 로컬 맥은 ffmpeg **8.1.1** 에서 HLS 인자를 검증했다. 서버 ffmpeg 가 6.x 이하이면
> `-hls_segment_type fmp4` 파라미터가 다를 수 있으므로, 배포 후 **`/api/storage/health` 가 ok:true** 인지 확인한다.

## 2. 사용자·디렉터리

```bash
ssh 110 'sudo useradd -r -s /usr/sbin/nologin opentube || true'
ssh 110 'sudo mkdir -p /opt/opentube /var/lib/opentube/media && sudo chown -R opentube:opentube /opt/opentube /var/lib/opentube'
```

## 3. 코드 배포 (rsync — dist 는 포함, node_modules 는 서버에서 설치)

```bash
rsync -az --delete \
  --exclude node_modules --exclude data --exclude .git \
  ~/opentube/ 110:/tmp/opentube-stage/
ssh 110 'sudo rsync -a --delete /tmp/opentube-stage/ /opt/opentube/ && sudo chown -R opentube:opentube /opt/opentube'
ssh 110 'cd /opt/opentube && sudo -u opentube npm ci --omit=dev'
```

## 4. systemd

```bash
scp ~/opentube/deploy/opentube.service 110:/tmp/
ssh 110 'sudo cp /tmp/opentube.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now opentube'
ssh 110 'systemctl status opentube --no-pager | head -12; curl -s http://127.0.0.1:8901/api/health'
```

## 5. nginx 조각 (8080)

```bash
scp ~/opentube/deploy/nginx-ontvfree.conf 110:/tmp/
ssh 110 'sudo cp /tmp/nginx-ontvfree.conf /etc/nginx/conf.d/ontvfree.conf && sudo nginx -t'
ssh 110 'sudo systemctl reload nginx'   # ← 기존 라우트 영향 없음(server_name 분기)
```

## 6. Caddy(charon) 라우트 — **수동 검토 후**

charon 은 `/opt/charon/charon-data/caddy/config-<ts>.json` 을 Namu 에이전트가 관리한다.
**직접 편집하면 다음 동기화에서 덮어써질 수 있으므로**, 먼저 백업하고 변경 사유를 남긴다.

```bash
ssh 110 'sudo cp /opt/charon/charon-data/caddy/config-*.json /tmp/caddy-backup-$(date +%s).json'
```

추가할 라우트(개념):
```json
{ "match": [{ "host": ["ontvfree.com", "www.ontvfree.com"] }],
  "handle": [{ "handler": "reverse_proxy", "upstreams": [{ "dial": "172.17.0.1:8080" }] }] }
```

## 7. E2E 검증

```bash
# 헬스
curl -s https://ontvfree.com/api/health

# 업로드(스트림)
curl -T /tmp/sample.mp4 -H 'content-type: application/octet-stream' \
  'https://ontvfree.com/api/videos?id=e2e&title=E2E&filename=sample.mp4'

# HLS 재생 매니페스트
curl -s https://ontvfree.com/media/e2e/index.m3u8 | head -5

# 원본 다운로드 해시 대조
curl -sD- -o /tmp/back.mp4 https://ontvfree.com/api/videos/e2e/original | grep -i x-content-sha256
sha256sum /tmp/sample.mp4
```
