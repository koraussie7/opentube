/**
 * src/recommended-panel.js — "지금 바로 재생되는" 채널 (에이전트 추천)
 *
 * 데이터: GET /api/iptv/recommended?limit=12
 * 원천: 세그먼트 실제 GET 성공만 alive 로 판정(server/src/iptv/probe.js).
 *
 * 원칙
 *  · 카드마다 **근거**(세그먼트 수, 응답 ms)를 노출한다 — 왜 추천인지 사람이 판단.
 *  · 재생 실패는 즉시 카드에 표시하고 목록에서 제거하지 않는다(거짓 성공 금지).
 *  · 추론 없음 — 규칙 기반 판정 결과만 보여준다.
 */
function clock(ms) {
  const s = Math.round(Number(ms) / 1000);
  return s < 1 ? '<1s' : `${s}s`;
}

function initials(name) {
  return (name || '?')
    .replace(/\([^)]*\)/g, '')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';
}

/**
 * @param {HTMLElement} host
 * @param {{fetch?:Function, video?:HTMLVideoElement, limit?:number, onPlay?:Function}} opts
 */
export function mountRecommendedPanel(host, opts = {}) {
  const doFetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const video = opts.video ?? null;
  const limit = opts.limit ?? 12;

  const head = document.createElement('div');
  head.className = 'rec-head';
  const list = document.createElement('div');
  list.className = 'rec-list';
  const note = document.createElement('p');
  note.className = 'rec-note';
  host.replaceChildren(head, note, list);

  let data = null;

  async function refresh(force = false) {
    note.textContent = force ? '채널 생존 여부를 다시 확인하는 중… (최대 45초)' : '추천을 불러오는 중…';
    head.replaceChildren();
    try {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (force) qs.set('force', '1');
      const res = await doFetch(`/api/iptv/recommended?${qs}`);
      if (!res.ok) throw new Error(`recommended ${res.status}`);
      data = await res.json();
      render();
    } catch (e) {
      note.textContent = `추천을 불러오지 못했습니다: ${e?.message ?? e}`;
    }
  }

  function render() {
    const items = data?.items ?? [];
    const stats = data?.stats ?? {};

    head.replaceChildren();
    const title = document.createElement('h3');
    title.className = 'rec-title';
    title.textContent = '지금 바로 볼 수 있는 채널';
    const meta = document.createElement('span');
    meta.className = 'rec-meta';
    meta.textContent = `${stats.alive ?? 0}/${stats.probed ?? 0} 생존 · ${clock(stats.elapsedMs ?? 0)}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rec-refresh';
    btn.textContent = '다시 확인';
    btn.title = '채널 생존 여부를 새로 검사합니다 (약 20~45초)';
    btn.addEventListener('click', () => refresh(true));
    head.append(title, meta, btn);

    note.textContent = data
      ? `실제 세그먼트 응답으로 검증${data.cached ? ' (캐시)' : ''} · ${new Date(data.at).toLocaleTimeString('ko-KR')} 갱신`
      : '';

    list.replaceChildren();
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'rec-empty';
      p.textContent = '지금 재생 가능한 채널을 찾지 못했습니다. "다시 확인"을 눌러 재검사하세요.';
      list.append(p);
      return;
    }

    if (items.length > 6) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'rec-more';
      more.dataset.expanded = 'false';
      more.textContent = `전체 ${items.length}개 보기`;
      for (const ch of items) appendCard(ch);
      list.append(more);
      more.addEventListener('click', () => {
        const expanded = list.dataset.expanded === 'true';
        list.dataset.expanded = expanded ? 'false' : 'true';
        more.textContent = expanded ? `전체 ${items.length}개 보기` : '접기';
      });
    } else {
      list.dataset.expanded = 'true';
      for (const ch of items) appendCard(ch);
    }
  }

  function appendCard(ch) {
    const card = document.createElement('button');
      card.type = 'button';
      card.className = 'rec-card';
      if (ch.country === 'KR') card.dataset.kr = 'true';
      card.dataset.id = ch.id;

      const logo = document.createElement('span');
      logo.className = 'rec-logo';
      logo.textContent = initials(ch.name);
      if (ch.logo) {
        const img = new Image();
        img.loading = 'lazy';
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.onload = () => { logo.textContent = ''; logo.append(img); };
        img.onerror = () => img.remove();
        img.src = ch.logo;
      }

      const body = document.createElement('span');
      body.className = 'rec-body';
      const name = document.createElement('span');
      name.className = 'rec-name';
      name.textContent = ch.name;
      const why = document.createElement('span');
      why.className = 'rec-why';
      const ml = ch.meta
        ? [ch.meta.country, ch.meta.category?.isGeneric ? null : ch.meta.category?.label].filter(Boolean).join(' · ')
        : '';
      why.textContent = [ml, ch.rationale].filter(Boolean).join('  ·  ');
      body.append(name, why);

      const tag = document.createElement('span');
      tag.className = 'rec-tag';
      tag.textContent = ch.country === 'KR' ? 'KR' : 'LIVE';

      card.append(logo, body, tag);
      card.addEventListener('click', () => play(ch, card));
    list.append(card);
  }

  async function play(ch, card) {
    list.querySelectorAll('.rec-card[data-playing]').forEach((n) => n.removeAttribute('data-playing'));
    card.dataset.playing = 'true';
    note.textContent = `${ch.name} 재생 중…`;
    if (opts.onPlay) return opts.onPlay(ch);

    const src = `/api/iptv/play/${encodeURIComponent(ch.id)}`;
    const Hls = window.Hls;
    if (video && Hls && Hls.isSupported()) {
      if (window.__recHls) window.__recHls.destroy();
      const h = new Hls({ lowLatencyMode: true });
      window.__recHls = h;
      h.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        card.classList.add('is-error');
        card.removeAttribute('data-playing');
        note.textContent = `재생 실패: ${ch.name} — 다음 채널을 선택하세요.`;
      });
      h.loadSource(src);
      h.attachMedia(video);
      video.muted = true;
      video.play().catch(() => {});
      note.textContent = `${ch.name} 재생 중`;
    } else if (video) {
      video.src = src;
      video.play().catch(() => {});
    }
  }

  return { refresh, destroy() { if (window.__recHls) window.__recHls.destroy(); } };
}
