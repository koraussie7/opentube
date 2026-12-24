/**
 * server/src/routes/models.js — OpenLive 의 로컬 LLM API **프록시**.
 *
 * ## 왜 프록시인가 (경계)
 * OpenTube(Node)는 **OpenLive(Rust) 를 의존하지 않는다**(`PLAN-OPENTUBE-INTEGRATION.md` §0).
 * 로컬 LLM 선택·다운로드 로직은 `ol-server`(`/api/models`)에 있고,
 * OpenTube 는 **UI 가 쓸 얇은 창구**만 연다.
 *
 * ## 토큰은 브라우저로 내보내지 않는다 (중요)
 * `POST /api/models/pull` 은 `OPENLIVE_SECRET` 을 요구한다. 이 값을 브라우저에 주면
 * 누구나 읽을 수 있으므로, **우리 서버가 서버 간 헤더로 대신 붙인다**.
 * 브라우저는 OpenTube 에게만 요청하고, OpenTube 는 로컬 소켓으로 OpenLive 에 붙는다.
 *
 * ## 실패 규칙
 * OpenLive 가 내려가 있으면 **502 + 사유**를 준다(빈 200 금지).
 */
import { Router } from 'express';

/** OpenLive API 주소. `$OPENLIVE_API` 우선, 기본 로컬 8901. */
export function openliveBase(env = process.env) {
  return (env.OPENLIVE_API || 'http://127.0.0.1:8901').replace(/\/+$/, '');
}

/** 서버 간 인증 헤더(브라우저로 절대 나가지 않는다). */
function authHeaders(env = process.env) {
  const secret = (env.OPENLIVE_SECRET || '').trim();
  return secret ? { 'x-openlive-secret': secret } : {};
}

const TIMEOUT_MS = Number(process.env.OPENLIVE_TIMEOUT_MS || 4000);

async function call(fetcher, url, init) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetcher(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export function modelsRouter({ fetcher = globalThis.fetch, env = process.env } = {}) {
  const base = openliveBase(env);
  const r = Router();

  /** GET /api/models — 준비 상태·설치 목록·다운로드 후보. */
  r.get('/api/models', async (_req, res) => {
    try {
      const up = await call(fetcher, `${base}/api/models`, { headers: { accept: 'application/json' } });
      if (!up.ok) {
        return res.status(502).json({ error: 'openlive_unavailable', status: up.status });
      }
      const body = await up.json();
      res.json(body);
    } catch (e) {
      res.status(502).json({ error: 'openlive_unreachable', message: String(e?.message || e), base });
    }
  });

  /** POST /api/models/pull?model= — 다운로드 시작(토큰은 서버가 주입). */
  r.post('/api/models/pull', async (req, res) => {
    const model = String(req.query.model || '').trim();
    if (!model) return res.status(400).json({ error: 'model_required' });
    try {
      const up = await call(fetcher, `${base}/api/models/pull?model=${encodeURIComponent(model)}`, {
        method: 'POST',
        headers: { accept: 'application/json', ...authHeaders(env) },
      });
      const body = await up.json().catch(() => ({}));
      // OpenLive 의 403(토큰 오설정)은 그대로 전달 — 우리 쪽 문제가 아님을 드러낸다.
      res.status(up.status).json(body);
    } catch (e) {
      res.status(502).json({ error: 'openlive_unreachable', message: String(e?.message || e) });
    }
  });

  /** GET /api/models/pull/:job — 진행률. */
  r.get('/api/models/pull/:job', async (req, res) => {
    const job = encodeURIComponent(req.params.job);
    try {
      const up = await call(fetcher, `${base}/api/models/pull/${job}`, {
        headers: { accept: 'application/json', ...authHeaders(env) },
      });
      const body = await up.json().catch(() => ({}));
      res.status(up.status).json(body);
    } catch (e) {
      res.status(502).json({ error: 'openlive_unreachable', message: String(e?.message || e) });
    }
  });

  /** POST /api/models/cancel/:job — 다운로드 취소(즉시 아님, 청크 경계). */
  r.post('/api/models/cancel/:job', async (req, res) => {
    const job = encodeURIComponent(req.params.job);
    try {
      const up = await call(fetcher, `${base}/api/models/cancel/${job}`, {
        method: 'POST',
        headers: { accept: 'application/json', ...authHeaders(env) },
      });
      const body = await up.json().catch(() => ({}));
      res.status(up.status).json(body);
    } catch (e) {
      res.status(502).json({ error: 'openlive_unreachable', message: String(e?.message || e) });
    }
  });

  /**
   * POST /api/chat — 로컬 LLM 대화(프록시).
   * 수십 초 걸릴 수 있으므로 **이 라우트만 타임아웃을 길게** 잡는다.
   */
  r.post('/api/chat', async (req, res) => {
    const body = req.body ?? {};
    const warmup = Number(process.env.OPENLIVE_CHAT_TIMEOUT_MS || 180000);
    try {
      const up = await (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), warmup);
        try {
          return await fetcher(`${base}/api/chat`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json', ...authHeaders(env) },
            body: JSON.stringify(body),
            signal: ctrl.signal,
          });
        } finally {
          clearTimeout(t);
        }
      })();
      const out = await up.json().catch(() => ({}));
      res.status(up.status).json(out);
    } catch (e) {
      res.status(504).json({ error: 'chat_timeout_or_unreachable', message: String(e?.message || e) });
    }
  });

  return r;
}
