/**
 * server/src/index.js — OpenTube API 서버 (T0 골격).
 *
 * 이 파일이 지키는 것
 *  - 정적 UI 는 apps/web/dist 가 있으면 서빙, 없으면 안내만(빌드 없이도 부팅).
 *  - `/api/health` 는 DB 마이그레이션 상태를 그대로 보고한다(조용한 실패 금지).
 *  - Arweave 관련 엔드포인트·환경변수는 존재하지 않는다.
 */
import express from 'express';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { openDb, migrate, DB_PATH } from '../../scripts/migrate.js';
import { videosRouter } from './routes/videos.js';
import { proposalsRouter } from './routes/proposals.js';
import { iptvRouter } from './routes/iptv.js';
import { modelsRouter } from './routes/models.js';
import { MEDIA_ROOT } from './media.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const PORT = Number(process.env.PORT || 8900);

const db = openDb();
migrate(db);

export const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  const applied = db.prepare('SELECT COUNT(*) AS n FROM _migrations').get().n;
  const videos = db.prepare('SELECT COUNT(*) AS n FROM videos').get().n;
  res.json({
    ok: true,
    service: 'opentube',
    db: { path: DB_PATH, migrations: applied, videos },
    media: { root: MEDIA_ROOT },
    // 이 서비스는 Arweave 를 쓰지 않는다 — 필드를 만들어 두지 않는다.
  });
});

// T2: 업로드·HLS·매니페스트·원본 다운로드
app.use(videosRouter(db));
app.use(proposalsRouter(db));
app.use(iptvRouter());
// 로컬 LLM: OpenLive(/api/models) 로의 얇은 프록시. 토큰은 서버가 주입한다.
app.use(modelsRouter());

// T1 에서 채운다. 지금은 501 로 "없다"를 명시한다(빈 200 금지).
app.get('/api/live', (_req, res) => {
  res.status(501).json({ error: 'not_implemented', feature: 'live', plan: 'T1' });
});

const webDist = join(root, 'apps', 'web', 'dist');
if (existsSync(webDist)) {
  // ⚠ 무빌드 UI 는 파일명에 해시가 없다. 길게 캐시하면 배포 후에도 브라우저가
  //   옛 app.js 를 계속 쓴다(실측: max-age=14400 로 4시간 고정).
  //   → html/js/css/manifest 는 **매번 재검증**(no-cache + ETag).
  //   → vendor(hls.min.js) 처럼 버전이 고정된 파일만 길게 캐시한다.
  app.use(express.static(webDist, {
    setHeaders(res, filePath) {
      const longLived = filePath.includes(`${sep}vendor${sep}`) || filePath.includes(`${sep}posters${sep}`);
      res.setHeader('cache-control', longLived
        ? 'public, max-age=31536000, immutable'
        : 'no-cache');
    },
  }));
  app.get('*', (_req, res) => res.sendFile(join(webDist, 'index.html')));
} else {
  app.get('/', (_req, res) => {
    res.type('text/plain').send('OpenTube API. UI: cd apps/web && npm run build\nAPI: /api/health /api/videos');
  });
}

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`opentube listening on http://127.0.0.1:${PORT}`);
    console.log(`db: ${DB_PATH}`);
  });
}
