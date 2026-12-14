/**
 * server/src/routes/proposals.js — 에이전트 제안 API (PLAN-AGENT-PUBLISHER §4).
 *
 *  GET  /api/proposals?video_id=&status=pending   목록
 *  GET  /api/proposals/:id                        단건
 *  POST /api/proposals/:id/approve                승인 → videos 반영
 *  POST /api/proposals/:id/reject                 거부
 *  GET  /api/videos/:id/chapters                  승인된 챕터
 *
 * 규칙(INVARIANTS #8: 빈 200 금지)
 *  - 승인 결과는 반영된 필드를 정확히 돌려준다. 반영 0건이면 409.
 *  - 이 라우터에는 **추론이 없다**. 제안 생성은 워커(server/src/agents/publisher.js) 소관이며
 *    라우터는 저장된 제안을 읽고 적용할 뿐이다.
 */
import { Router } from 'express';
import { createProposalRepo } from '../agents/proposals.js';

export function proposalsRouter(db) {
  const repo = createProposalRepo(db);
  const router = Router();

  const fail = (res, err) => {
    const code = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : 400;
    res.status(code).json({ error: err.message, code: err.code ?? 'invalid' });
  };

  router.get('/api/proposals', (req, res) => {
    const videoId = req.query.video_id ? String(req.query.video_id) : null;
    const status = req.query.status ? String(req.query.status) : 'pending';
    if (!['pending', 'approved', 'rejected', 'expired'].includes(status)) {
      return res.status(400).json({ error: 'invalid status', code: 'invalid' });
    }
    const items = repo.list({ videoId, status });
    // payload 는 JSON 문자열로 저장되어 있으므로 클라이언트 편의를 위해 파싱해 준다.
    res.json({
      items: items.map((p) => ({ ...p, payload: JSON.parse(p.payload) })),
      count: items.length,
    });
  });

  router.get('/api/proposals/:id', (req, res) => {
    const p = repo.get(req.params.id);
    if (!p) return res.status(404).json({ error: 'proposal not found', code: 'not_found' });
    res.json({ ...p, payload: JSON.parse(p.payload) });
  });

  router.post('/api/proposals/:id/approve', (req, res) => {
    try {
      const result = repo.approve(req.params.id);
      // 반영된 것이 없으면 409 — "성공했지만 아무 일도 안 일어남"을 성공으로 위장하지 않는다.
      if (result.applied.length === 0) {
        return res.status(409).json({
          error: 'nothing applied',
          code: 'nothing_applied',
          skipped: result.skipped,
        });
      }
      res.json(result);
    } catch (err) {
      fail(res, err);
    }
  });

  router.post('/api/proposals/:id/reject', (req, res) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : null;
      res.json(repo.reject(req.params.id, reason));
    } catch (err) {
      fail(res, err);
    }
  });

  router.get('/api/videos/:id/chapters', (req, res) => {
    const chapters = repo.chapters(req.params.id);
    // 승인된 챕터가 없으면 404 가 아니라 빈 배열 + count 0 (목록 계약은 비어 있어도 정상).
    res.json({ items: chapters, count: chapters.length });
  });

  return router;
}
