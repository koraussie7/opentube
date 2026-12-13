/**
 * server/src/videos.js — DB 읽기/쓰기 (videos · video_segments · retention).
 *
 * 규칙
 *  - 모든 쓰기는 이 모듈을 거친다(라우트가 SQL 을 직접 쓰지 않는다).
 *  - `content_id` 를 **검증 없이 저장하지 않는다**(`isContentId`).
 *  - 삭제는 DB 행만 지우고 파일은 남긴다(보관 정책 T6 이 파일 수명을 소유).
 */
import { isContentId } from './content-id.js';

export function createVideoRepo(db) {
  const insertVideo = db.prepare(`
    INSERT INTO videos (id, channel_id, content_id, title, duration_ms, media_path,
                        size_bytes, mime, derived_prefix, poster_path, hashed_at, visibility)
    VALUES (@id, @channel_id, @content_id, @title, @duration_ms, @media_path,
            @size_bytes, @mime, @derived_prefix, @poster_path, datetime('now'), @visibility)
  `);
  const insertSegment = db.prepare(`
    INSERT INTO video_segments (video_id, path, kind, bytes, sha256)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(video_id, path) DO UPDATE SET bytes=excluded.bytes, sha256=excluded.sha256, kind=excluded.kind
  `);
  const get = db.prepare('SELECT * FROM videos WHERE id = ?');
  const byContent = db.prepare('SELECT * FROM videos WHERE content_id = ?');
  const list = db.prepare(`
    SELECT v.*, c.title AS channel_title, c.handle AS channel_handle
    FROM videos v JOIN channels c ON c.id = v.channel_id
    WHERE v.visibility = 'public'
    ORDER BY v.created_at DESC LIMIT ?
  `);
  const segmentsOf = db.prepare('SELECT * FROM video_segments WHERE video_id = ? ORDER BY path');

  return {
    ensureUser(handle, displayName) {
      db.prepare(`INSERT OR IGNORE INTO users (id, handle, display_name) VALUES (?, ?, ?)`)
        .run(`u_${handle}`, handle, displayName);
      return db.prepare('SELECT * FROM users WHERE handle = ?').get(handle);
    },
    ensureChannel(handle, title, ownerUserId) {
      db.prepare(`INSERT OR IGNORE INTO channels (id, owner_user_id, handle, title) VALUES (?, ?, ?, ?)`)
        .run(`c_${handle}`, ownerUserId, handle, title);
      return db.prepare('SELECT * FROM channels WHERE handle = ?').get(handle);
    },
    create(row) {
      if (!isContentId(row.content_id)) {
        throw new Error(`create: invalid content_id ${row.content_id}`);
      }
      insertVideo.run({ visibility: 'public', ...row });
      return get.get(row.id);
    },
    upsertSegments(videoId, segments) {
      for (const s of segments) insertSegment.run(videoId, s.path, s.kind, s.bytes, s.sha256);
    },
    get: (id) => get.get(id),
    byContent: (cid) => byContent.get(cid),
    list: (limit = 20) => list.all(limit),
    segments: (id) => segmentsOf.all(id),
    setRetention(videoId, tier, expiresAt = null) {
      db.prepare(`
        INSERT INTO retention (video_id, tier, expires_at) VALUES (?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET tier=excluded.tier, expires_at=excluded.expires_at, updated_at=datetime('now')
      `).run(videoId, tier, expiresAt);
    },
    retention: (videoId) => db.prepare('SELECT * FROM retention WHERE video_id = ?').get(videoId) ?? null,
    search(q, limit = 20) {
      // FTS5. 입력이 비면 최근 목록과 동일하게 동작하지 않도록 빈 배열.
      if (!q || !q.trim()) return [];
      return db.prepare(`
        SELECT v.*, c.title AS channel_title, c.handle AS channel_handle
        FROM videos_fts f
        JOIN videos v ON v.id = f.video_id
        JOIN channels c ON c.id = v.channel_id
        WHERE videos_fts MATCH ? AND v.visibility = 'public'
        LIMIT ?
      `).all(`"${q.replace(/"/g, '""')}"*`, limit);
    },
  };
}
