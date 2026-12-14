/**
 * src/iptv-panel.js — 무료 IPTV (한국 우선) 브라우저
 *
 * 데이터: GET /api/iptv/catalog?country=KR   (서버가 iptv-org 한국 피드 73채널 중계)
 *        GET /api/iptv/groups                (Korea 가 최상단 = pinned)
 * 재생:   /api/iptv/play/:id  (HLS 프록시 — Referer/UA 패스스루 + 플레이리스트 재작성)
 *
 * 원칙
 *  · 기본 화면은 **한국**(🇰🇷 Korea) — 다른 그룹은 탭으로 이동.
 *  · 로고가 깨지면 이름 이니셜로 대체(빈 <img> 를 남기지 않는다).
 *  · 재생 실패는 채널 카드에 표시하고, 다음 채널을 시도하지 않는다(사용자 의도 존중).
 */
/**
 * hls.js 는 **UMD 전역 빌드**(vendor/hls.min.js)다 — ESM import 가 아니라
 * <script> 로 로드되어 window.Hls 에 붙는다. 없으면 지연 주입한다.
 * (index.html 에서 defer 로 미리 로드하지만, 없을 때도 패널이 죽지 않게 방어.)
 */
function getHls() {
  return window.Hls ?? null;
}

async function ensureHls() {
  if (window.Hls) return window.Hls;
  await new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = '/vendor/hls.min.js';
    s.async = true;
    s.onload = resolve;
    s.onerror = resolve;
    document.head.append(s);
  });
  return window.Hls ?? null;
}

export const KR_FLAG = 'KR';  // 이모지 국기는 폰트 없으면 □ 로 보여서 텍스트 칩으로.
export const PINNED_GROUP = 'Korea';

/** 로고 URL → 안전한 <img>; 실패 시 이니셜로 교체 */
function logoNode(channel, size = 40) {
  const holder = document.createElement('span');
  holder.className = 'iptv-logo';
  holder.style.width = `${size}px`;
  holder.style.height = `${size}px`;
  const initials = (channel.name || '?')
    .replace(/\([^)]*\)/g, '')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  holder.textContent = initials || '?';
  if (channel.logo) {
    const img = new Image();
    img.loading = 'lazy';
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      holder.textContent = '';
      holder.append(img);
    };
    img.onerror = () => {
      img.remove();
    };
    img.src = channel.logo;
  }
  return holder;
}

/** 그룹 탭: Korea 고정 + 나머지 (상위 N개) */
function renderTabs(host, groups, active, onPick) {
  host.replaceChildren();
  for (const g of groups) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'iptv-tab';
    b.dataset.group = g.name;
    b.setAttribute('aria-pressed', String(g.name === active));
    b.textContent = g.pinned ? `${KR_FLAG} ${g.name}` : g.name;
    b.title = `${g.count} 채널`;
    b.addEventListener('click', () => onPick(g.name));
    host.append(b);
  }
  if (groups._more > 0) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'iptv-tab iptv-tab-more';
    more.textContent = `+${groups._more}`;
    more.title = '나머지 그룹은 아래 카드의 검색으로 찾을 수 있습니다';
    host.append(more);
  }
}

/**
 * IPTV 브라우저를 마운트한다. 플레이어가 주어지면 채널 선택 시 그 플레이어로 재생.
 * @param {HTMLElement} host
 * @param {{fetch?:Function, load?:Function, video?:HTMLVideoElement,
 *          initialGroup?:string, limit?:number}} opts
 */
export function mountIptvPanel(host, opts = {}) {
  const doFetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const player = opts.video ? { video: opts.video, load: opts.load } : null;
  const limit = opts.limit ?? 100;

  const state = {
    groups: [],
    active: opts.initialGroup ?? PINNED_GROUP,
    channels: [],
    playingId: null,
    hls: null,
    error: null,
  };

  const tabsEl = document.createElement('div');
  tabsEl.className = 'iptv-tabs';
  const listEl = document.createElement('div');
  listEl.className = 'iptv-grid';
  const statusEl = document.createElement('p');
  statusEl.className = 'iptv-status';
  host.replaceChildren(tabsEl, statusEl, listEl);

  async function loadGroups() {
    const res = await doFetch('/api/iptv/groups');
    if (!res.ok) throw new Error(`groups ${res.status}`);
    const data = await res.json();
    state.groups = data.groups ?? [];
  }

  async function loadChannels(group) {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (group === PINNED_GROUP) qs.set('country', 'KR');
    else qs.set('group', group);
    const res = await doFetch(`/api/iptv/catalog?${qs}`);
    if (!res.ok) throw new Error(`catalog ${res.status}`);
    const data = await res.json();
    state.channels = data.items ?? [];
    state.total = data.total ?? 0;
  }

  function stopPlayback() {
    if (state.hls) {
      state.hls.destroy();
      state.hls = null;
    }
    state.playingId = null;
  }

  async function play(channel, card) {
    if (!player) return;
    const wasPlaying = state.playingId === channel.id;
    stopPlayback();
    listEl.querySelectorAll('.iptv-card[data-playing]').forEach((n) => n.removeAttribute('data-playing'));
    if (wasPlaying) return;
    state.playingId = channel.id;
    card?.setAttribute('data-playing', 'true');
    // 한국/프록시 필요 여부와 무관하게 프록시 경유(HTTP 혼합 콘텐츠 차단 회피).
    const src = `/api/iptv/play/${encodeURIComponent(channel.id)}`;
    const Hls = await ensureHls();
    if (Hls && typeof Hls.isSupported === 'function' && Hls.isSupported()) {
      if (state.hls) state.hls.destroy();
      state.hls = new Hls({ lowLatencyMode: true });
      state.hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        state.error = `재생 실패: ${channel.name}`;
        card?.classList.add('is-error');
        statusEl.textContent = state.error;
      });
      state.hls.loadSource(src);
      state.hls.attachMedia(player.video);
    } else if (player.video) {
      player.video.src = src;
      player.video.play?.().catch(() => {});
    } else {
      player.load?.({ src });
    }
    state.error = null;
    statusEl.textContent = `${channel.name} 재생 중`;
  }

  function renderChannels() {
    listEl.replaceChildren();
    if (!state.channels.length) {
      const empty = document.createElement('p');
      empty.className = 'iptv-empty';
      empty.textContent = state.active === PINNED_GROUP
        ? '한국 채널을 불러오지 못했습니다.'
        : '이 그룹에 채널이 없습니다.';
      listEl.append(empty);
      return;
    }
    for (const c of state.channels) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'iptv-card';
      card.dataset.id = c.id;
      card.append(logoNode(c));
      const body = document.createElement('span');
      body.className = 'iptv-card-body';
      const name = document.createElement('span');
      name.className = 'iptv-name';
      name.textContent = c.name;
      const meta = document.createElement('span');
      meta.className = 'iptv-meta';
      // ③ group 이 'General' 일 때가 많아 정보가 없다 → 국가/카테고리로 대체.
      // 서버가 붙인 metaLine(한국 · 뉴스) 우선, 없으면 국가/그룹.
      meta.textContent = c.metaLine
        ?? (c.meta ? [c.meta.country, c.meta.category?.isGeneric ? null : c.meta.category?.label].filter(Boolean).join(' · ') : c.group || '해외');
      body.append(name, meta);
      card.append(body);
      card.addEventListener('click', () => play(c, card));
      listEl.append(card);
    }
  }

  async function refresh() {
    statusEl.textContent = '채널 목록을 불러오는 중…';
    try {
      if (!state.groups.length) await loadGroups();
      const cleanGroups = state.groups.filter((g) => g.name && g.name !== 'Undefined');
      const tabsShown = cleanGroups.slice(0, 6);
      tabsShown._more = Math.max(cleanGroups.length - 6, 0);
      renderTabs(tabsEl, tabsShown, state.active, (g) => {
        state.active = g;
        refresh();
      });
      await loadChannels(state.active);
      renderChannels();
      statusEl.textContent =
        state.active === PINNED_GROUP
          ? `${KR_FLAG} 한국 ${state.total}개 채널`
          : `${state.active} · ${state.total}개`;
    } catch (e) {
      statusEl.textContent = '';
      const p = document.createElement('p');
      p.className = 'iptv-empty';
      p.textContent = `IPTV 목록을 불러오지 못했습니다: ${e?.message ?? e}`;
      listEl.replaceChildren(p);
    }
  }

  return { refresh, destroy: stopPlayback, state };
}
