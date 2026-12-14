/**
 * server/src/agents/proposals.js — 제안 저장소(agent_proposals) + 승인 적용.
 *
 * PLAN-AGENT-PUBLISHER §2·§4.
 *
 * 왜 별도 모듈인가
 *  - 라우터(tests 용 HTTP)와 워커(제안 생성)가 같은 규칙을 쓰도록 한 곳에 모은다.
 *  - 승인 적용은 **반영된 필드를 정확히 반환**해야 한다(INVARIANTS #8: 빈 200 금지).
 *
 * 승인 시 하는 일
 *  - metadata → videos.title UPDATE. 값이 이미 같으면 반영 대상에서 제외한다.
 *    (videos_fts_au 트리거가 UPDATE OF title 에만 걸리므로 불필요한 UPDATE 를 하지 않는다.)
 *  - chapters → video_chapters 에 INSERT OR REPLACE(같은 video_id 챕터는 대체).
 *  - poster   → payload.candidates[].path 중 선택(path) → videos.poster_path UPDATE.
 *
 * 시간: 전부 epoch ms.
 */
import { randomUUID } from 'node:crypto';

export const AGENT_NAME = 'publisher@v1';
export const KINDS = ['metadata', 'chapters', 'poster'];

/** 제목 길이 상한 — videos.title 은 CHECK 가 없지만 UI·검색 안정성을 위해 제한한다. */
export const MAX_TITLE = 200;

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createProposalRepo(db) {
  const insert = db.prepare(`
    INSERT INTO agent_proposals (id, video_id, kind, payload, status, rationale, agent, created_at)
    VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
  `);
  const get = db.prepare('SELECT * FROM agent_proposals WHERE id = ?');
  const byVideo = db.prepare(
    'SELECT * FROM agent_proposals WHERE video_id = ? AND status = ? ORDER BY created_at DESC, id'
  );
  const byStatus = db.prepare(
    'SELECT * FROM agent_proposals WHERE status = ? ORDER BY created_at DESC, id LIMIT ?'
  );
  const decide = db.prepare(
    'UPDATE agent_proposals SET status = ?, decided_at = ? WHERE id = ? AND status = ?'
  );
  const updateTitle = db.prepare('UPDATE videos SET title = ? WHERE id = ?');
  const updatePoster = db.prepare('UPDATE videos SET poster_path = ? WHERE id = ?');
  const deleteChapters = db.prepare('DELETE FROM video_chapters WHERE video_id = ?');
  const insertChapter = db.prepare(
    'INSERT OR REPLACE INTO video_chapters (video_id, start_ms, title) VALUES (?, ?, ?)'
  );
  const listChapters = db.prepare(
    'SELECT start_ms, title FROM video_chapters WHERE video_id = ? ORDER BY start_ms'
  );
  const videoTitle = db.prepare('SELECT title FROM videos WHERE id = ?');

  return {
    /** 제안 1건 추가. `payload` 는 kind 별 스키마를 따른다. */
    create({ videoId, kind, payload, rationale = null, agent = AGENT_NAME }) {
      if (!KINDS.includes(kind)) throw new Error(`proposals.create: invalid kind ${kind}`);
      const id = `ap_${randomUUID()}`;
      insert.run(id, videoId, kind, JSON.stringify(payload), rationale, agent, Date.now());
      return get.get(id);
    },

    get: (id) => get.get(id),

    list({ videoId = null, status = 'pending', limit = 50 } = {}) {
      if (videoId) return byVideo.all(videoId, status);
      return byStatus.all(status, limit);
    },

    /**
     * 승인 → 실제 반영.
     * @returns {{ applied: string[], skipped: string[] }}  반영/생략된 필드 목록
     * @throws 승인 불가(없음/이미 처리됨) 시 Error(code)
     */
    approve(id) {
      const row = get.get(id);
      if (!row) throw Object.assign(new Error('proposal not found'), { code: 'not_found' });
      if (row.status !== 'pending') {
        throw Object.assign(new Error(`proposal already ${row.status}`), { code: 'conflict' });
      }
      const payload = JSON.parse(row.payload);
      const applied = [];
      const skipped = [];

      if (row.kind === 'metadata') {
        const title = typeof payload.title === 'string' ? payload.title.trim() : '';
        if (!title) throw Object.assign(new Error('metadata: empty title'), { code: 'invalid' });
        if (title.length > MAX_TITLE) {
          throw Object.assign(new Error(`metadata: title > ${MAX_TITLE}`), { code: 'invalid' });
        }
        const current = videoTitle.get(row.video_id);
        if (!current) throw Object.assign(new Error('video not found'), { code: 'not_found' });
        if (current.title === title) skipped.push('title');
        else {
          updateTitle.run(title, row.video_id); // → videos_fts_au 트리거가 재색인
          applied.push('title');
        }
        // description/tags 는 스키마에 컬럼이 없다(검색은 title 만) → 반영 대상 아님.
        if (payload.description) skipped.push('description');
        if (Array.isArray(payload.tags) && payload.tags.length) skipped.push('tags');
      } else if (row.kind === 'chapters') {
        const chapters = Array.isArray(payload.chapters) ? payload.chapters : [];
        const clean = chapters
          .filter((c) => Number.isFinite(c.start_ms) && c.start_ms >= 0 && typeof c.title === 'string')
          .sort((a, b) => a.start_ms - b.start_ms);
        if (!clean.length) throw Object.assign(new Error('chapters: empty'), { code: 'invalid' });
        deleteChapters.run(row.video_id);
        for (const c of clean) insertChapter.run(row.video_id, c.start_ms, c.title.slice(0, 200));
        applied.push('chapters');
      } else if (row.kind === 'poster') {
        const path = typeof payload.path === 'string' ? payload.path : null;
        const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
        const chosen = path || candidates[0]?.path;
        if (!chosen) throw Object.assign(new Error('poster: no candidate'), { code: 'invalid' });
        updatePoster.run(chosen, row.video_id);
        applied.push('poster_path');
      }

      const now = Date.now();
      decide.run('approved', now, id, 'pending');
      return { applied, skipped, decided_at: now };
    },

    reject(id, reason = null) {
      const row = get.get(id);
      if (!row) throw Object.assign(new Error('proposal not found'), { code: 'not_found' });
      if (row.status !== 'pending') {
        throw Object.assign(new Error(`proposal already ${row.status}`), { code: 'conflict' });
      }
      const now = Date.now();
      decide.run('rejected', now, id, 'pending');
      return { status: 'rejected', reason, decided_at: now };
    },

    chapters: (videoId) => listChapters.all(videoId),
  };
}
