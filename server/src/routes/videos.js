/**
 * server/src/routes/videos.js — T2 API.
 *
 *  POST /api/videos              업로드(스트림) → 원본 저장 → 해시 → (선택) HLS
 *  GET  /api/videos              공개 목록
 *  GET  /api/videos/:id          단건 + 보관 등급
 *  GET  /api/videos/:id/manifest 매니페스트(원본·세그먼트 해시)
 *  GET  /api/videos/:id/original 원본 다운로드(= "영구성" 대체)
 *  GET  /api/videos/:id/poster   썸네일
 *  GET  /media/:id/:file         HLS(파생물) — 경로 검증 필수
 *
 * **없는 것은 501/404 로 명시한다.** 빈 200 금지(INVARIANTS #8).
 */
import { Router } from 'express';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, extname, join } from 'node:path';
import {
  DERIVED, ORIGINALS, POSTERS, buildManifest, derivedDir, findOriginal,
  isValidId, listDerived, safeJoin, saveOriginal, transcodeToHls,
} from '../media.js';
import { hashFile, CONTENT_ID_PREFIX } from '../content-id.js';
import { createVideoRepo } from '../videos.js';

const MIME = {
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.m3u8': 'application/vnd.apple.mpegurl', '.m4s': 'video/iso.segment', '.mp4.init': 'video/mp4',
};
const MIME_BY_NAME = (name) => (name === 'init.mp4' ? 'video/mp4' : MIME[extname(name)] || 'application/octet-stream');

export function videosRouter(db) {
  const repo = createVideoRepo(db);
  const r = Router();

  // 데모용 기본 채널(없으면 만든다). 인증은 T4 이후.
  const user = repo.ensureUser('opentube', 'OpenTube');
  const channel = repo.ensureChannel('default', 'OpenTube Default', user.id);

  r.post('/api/videos', async (req, res) => {
    const id = (req.query.id && isValidId(String(req.query.id))) ? String(req.query.id) : randomUUID();
    const title = String(req.query.title || 'Untitled').slice(0, 200);
    const filename = String(req.query.filename || req.get('x-filename') || 'upload.mp4');
    const wantHls = String(req.query.hls ?? '1') !== '0';

    if (!req.is('application/octet-stream') && !req.is('video/*') && !req.is('*/*')) {
      return res.status(415).json({ error: 'expected_body', hint: 'application/octet-stream' });
    }
    if (!req.readable) return res.status(400).json({ error: 'no_body' });

    let saved;
    try {
      saved = await saveOriginal(id, filename, req);
    } catch (e) {
      return res.status(400).json({ error: 'save_failed', message: e.message });
    }
    if (saved.sizeBytes === 0) {
      return res.status(400).json({ error: 'empty_body', message: '0 bytes' });
    }

    const contentId = `${CONTENT_ID_PREFIX}${saved.sha256}`;
    const dup = repo.byContent(contentId);
    if (dup) {
      // 같은 바이트를 두 번 저장하지 않는다. 기존 항목을 알려준다.
      return res.status(409).json({ error: 'duplicate', content_id: contentId, existing_id: dup.id });
    }

    // duration 은 ffprobe 없이 얻기 어렵다 → HLS 생성 실패 시 null 로 둔다(추측 금지).
    let derived = null;
    let transcodeError = null;
    if (wantHls) {
      try {
        derived = await transcodeToHls(id, saved.file);
      } catch (e) {
        transcodeError = e.message;
      }
    }

    const row = repo.create({
      id,
      channel_id: channel.id,
      content_id: contentId,
      title,
      duration_ms: null,
      media_path: saved.relPath,
      size_bytes: saved.sizeBytes,
      mime: MIME[extname(filename)] || null,
      derived_prefix: derived ? `${id}/` : null,
      poster_path: derived?.posterOk ? `${id}.jpg` : null,
    });
    if (derived?.segments?.length) repo.upsertSegments(id, derived.segments);
    repo.setRetention(id, 'hot');

    res.status(201).json({
      video: publicVideo(row),
      manifest: buildManifest(row),
      hls: derived ? { playlist: `/media/${id}/index.m3u8`, segments: derived.segments.length } : null,
      transcode_error: transcodeError,
    });
  });

  r.get('/api/videos', (req, res) => {
    const q = req.query.q ? String(req.query.q) : '';
    const rows = q ? repo.search(q) : repo.list(Number(req.query.limit) || 20);
    res.json({ videos: rows.map(publicVideo) });
  });

  r.get('/api/videos/:id', (req, res) => {
    const row = repo.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    res.json({ video: publicVideo(row), retention: repo.retention(row.id) });
  });

  r.get('/api/videos/:id/manifest', (req, res) => {
    const row = repo.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const manifest = buildManifest(row);
    // LocalPeer 브리지: BLAKE3 주소가 있을 때만 클라이언트가 localpeer:// 링크를 만든다.
    manifest.content_blake3 = row.content_blake3 ?? null;
    const segs = repo.segments(row.id);
    if (segs.length) manifest.derived = segs.map((s) => ({ path: s.path, kind: s.kind, bytes: s.bytes, sha256: s.sha256 }));
    res.json(manifest);
  });

  // 원본 다운로드 — "영구 보관" 약속 대신 **원본 소유**를 제공한다(PLAN §4).
  r.get('/api/videos/:id/original', (req, res) => {
    const row = repo.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const orig = findOriginal(row.id);
    if (!orig?.path) {
      return res.status(409).json({
        error: 'original_missing',
        files: orig?.count ?? 0,
        message: '원본이 1개가 아니다(0=없음, 2+=규칙 위반)',
      });
    }
    const st = statSync(orig.path);
    res.setHeader('content-type', 'application/octet-stream');
    res.setHeader('content-length', String(st.size));
    res.setHeader('content-disposition', `attachment; filename="${basename(orig.path)}"`);
    // 검증 가능성: 헤더로 해시를 노출해 다운로드 직후 대조할 수 있게 한다.
    res.setHeader('x-content-sha256', row.content_id.slice(CONTENT_ID_PREFIX.length));
    createReadStream(orig.path).pipe(res);
  });

  r.get('/api/videos/:id/poster', (req, res) => {
    const p = safeJoin(POSTERS, `${req.params.id}.jpg`);
    if (!p || !existsSync(p)) return res.status(404).json({ error: 'not_found' });
    res.setHeader('content-type', 'image/jpeg');
    createReadStream(p).pipe(res);
  });

  // HLS 파생물 서빙. **safeJoin 필수** — `..` 로 원본 디렉터리 탈출 차단.
  r.get('/media/:id/:file', (req, res) => {
    const { id, file } = req.params;
    if (!isValidId(id)) return res.status(400).json({ error: 'bad_id' });
    const abs = safeJoin(join(DERIVED, id), file);
    if (!abs || !existsSync(abs) || !statSync(abs).isFile()) {
      return res.status(404).json({ error: 'not_found' });
    }
    res.setHeader('content-type', MIME_BY_NAME(file));
    res.setHeader('cache-control', 'public, max-age=31536000, immutable');
    createReadStream(abs).pipe(res);
  });

  /** 파일시스템 진단(개발용). 원본 개수 규칙 위반을 드러낸다. */
  r.get('/api/storage/health', (_req, res) => {
    const rows = repo.list(200);
    const bad = [];
    for (const v of rows) {
      const orig = findOriginal(v.id);
      if (!orig || orig.count !== 1) bad.push({ id: v.id, originals: orig?.count ?? 0 });
      const d = existsSync(join(DERIVED, v.id)) ? listDerived(v.id) : null;
      if (!d || d.segments.length === 0) bad.push({ id: v.id, derived: 0 });
    }
    res.json({ ok: bad.length === 0, videos: rows.length, problems: bad, roots: { originals: ORIGINALS, derived: DERIVED } });
  });

  return r;
}

/** DB 행 → API 표현. 내부 경로는 노출하지 않는다. */
export function publicVideo(v) {
  return {
    id: v.id,
    contentId: v.content_id,
    title: v.title,
    channel: { handle: v.channel_handle ?? '@default', title: v.channel_title ?? 'OpenTube Default' },
    durationSec: v.duration_ms ? Math.round(v.duration_ms / 1000) : null,
    sizeBytes: v.size_bytes,
    visibility: v.visibility,
    createdAt: v.created_at,
    poster: v.poster_path ? `/api/videos/${v.id}/poster` : null,
    hls: v.derived_prefix ? `/media/${v.id}/index.m3u8` : null,
    // LocalPeer 교차 참조 (docs/PLAN-LOCALPEER-BRIDGE.md §2).
    // 0004 이후 행에만 존재 — 없으면 undefined 가 아니라 null 로 내보낸다.
    content_blake3: v.content_blake3 ?? null,
  };
}

export { hashFile, derivedDir };
