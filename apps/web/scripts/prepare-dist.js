/**
 * scripts/prepare-dist.js — 무빌드 UI 를 apps/web/dist 로 복사한다.
 *
 * 왜 번들러가 없는가
 *  - T3 의 목표는 **동작하는 시청 UI + 검증 가능한 로직**이다. React/Vite 를 넣으면
 *    빌드 의존성이 먼저 생기고, UI 자체는 나중이 된다.
 *  - 소스는 ESM 이고 브라우저가 직접 로드한다. 배포 시 그대로 정적 서빙하면 된다.
 *
 * 하는 일
 *  - index.html, style.css, manifest.webmanifest, src/*.js 를 dist/ 로 복사
 *  - index.html 의 `/src/x.js` 경로를 `/x.js` 로 평탄화(import 상대경로 유지)
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// ── 빌드 해시 (캐시 무효화) ──────────────────────────────────────────────
// Cloudflare 는 오리진이 no-cache 여도 기본 규칙으로 max-age 를 붙여 캐시한다.
// 파일명을 바꾸지 않고 **쿼리 버전**을 붙이면 CF 캐시 키가 달라져 즉시 반영된다.
const srcFiles = readdirSync(join(root, 'src')).filter((f) => f.endsWith('.js'));
const buildHash = createHash('sha256')
  .update(srcFiles.sort().map((f) => f + readFileSync(join(root, 'src', f), 'utf8')).join('\n'))
  .digest('hex')
  .slice(0, 10);

// index.html — src 경로 평탄화 + 버전 쿼리
const html = readFileSync(join(root, 'index.html'), 'utf8')
  .replace(/\/src\/([a-z0-9-]+\.js)/g, '/$1')
  .replace(/src="\/(app\.js)"/g, `src="/$1?v=${buildHash}"`);
writeFileSync(join(dist, 'index.html'), html);

// ESM 내부 import 에도 같은 버전을 붙인다(모듈 그래프 전체가 새 객체가 되도록).
for (const f of srcFiles) {
  const file = join(root, 'src', f);
  const out = readFileSync(file, 'utf8')
    .replace(/from '\.\/([a-z0-9-]+\.js)'/g, `from './$1?v=${buildHash}'`);
  writeFileSync(join(dist, f), out);
}

// 정적 자산(아바타 이미지 등)
if (existsSync(join(root, 'assets'))) cpSync(join(root, 'assets'), join(dist, 'assets'), { recursive: true });
if (existsSync(join(root, 'vendor'))) cpSync(join(root, 'vendor'), join(dist, 'vendor'), { recursive: true });

for (const f of ['tokens.css', 'style.css', 'proposals-panel.css', 'iptv-panel.css', 'recommended-panel.css', 'host-panel.css', 'nowplaying-panel.css', 'manifest.webmanifest']) {
  cpSync(join(root, f), join(dist, f));
}
// vendor: hls.js (브라우저 네이티브 HLS 가 없을 때). 라이선스 파일도 함께 배포한다.
if (existsSync(join(root, 'vendor'))) {
  cpSync(join(root, 'vendor'), join(dist, 'vendor'), { recursive: true });
}
// src 는 위에서 개별 복사(버전 쿼리 주입)했다.

console.log(`dist: ${dist} (build ${buildHash})`);
