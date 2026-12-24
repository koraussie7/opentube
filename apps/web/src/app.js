/**
 * src/app.js — 시청 페이지 조립(DOM). T3 골격 + T2 실데이터 배선.
 *
 * 데이터 경로
 *  1) 페이지는 **Mock(fixtures)** 으로 즉시 렌더한다 → 서버 없이도 UI 확인 가능
 *  2) `/api/videos` 응답이 오면 **카탈로그를 교체**하고 `<video>` 에 HLS 를 붙인다
 *  3) 실패하면 화면 상단 배지가 `오프라인(Mock)` 으로 바뀐다 — 조용히 Mock 으로 되돌아가지 않는다
 *
 * 재생
 *  - `<video>` 에 스트림을 붙이는 일은 **`media-owner.js` 의 attachStream 하나**만 한다.
 *    hls.js 를 먼저 쓰고, 안 되는 브라우저는 네이티브 HLS, 둘 다 없으면 **재생 불가를 명시**한다.
 *  - `timeupdate` 를 player 상태에 받아 적어 진행바·챕터가 실제 영상과 동기화된다.
 */
import { createPlayer } from './player.js';
import { attachStream, startPreview } from './media-owner.js';
import { resolve, isTypingTarget } from './keymap.js';
import { formatTime, formatViews, formatDate, chapterAt } from './format.js';
import { FIXTURE_VIDEOS, FIXTURE_VTT, findVideo, upNext } from './fixtures.js';
import { t, apply } from './i18n.js';
import { fetchVideos, fetchManifest, toUiVideo } from './api.js';
import { mountLive } from './live.js';
import { mountModelsPanel } from './models-panel.js';
import { mountChatPanel } from './chat-panel.js';
import { mountProposalsPanel } from './proposals-panel.js';
import { mountIptvPanel } from './iptv-panel.js';
import { mountRecommendedPanel } from './recommended-panel.js';
import { mountHostPanel } from './host-panel.js';
import { mountNowPlaying } from './nowplaying-panel.js';

const $ = (sel, root = document) => root.querySelector(sel);

/** 미리보기 채널이 이 시간 안에 안 나오면 다음 추천 채널로 넘어간다. */
const PREVIEW_START_TIMEOUT_MS = 15_000;

/** 카탈로그: Mock 으로 시작, API 응답으로 교체된다. */
const catalog = {
  videos: FIXTURE_VIDEOS,
  source: 'mock', // 'mock' | 'api'
};

function currentId() {
  return new URLSearchParams(location.search).get('v') || catalog.videos[0]?.id || 'v1';
}

function findInCatalog(id) {
  return catalog.videos.find((v) => v.id === id) ?? findVideo(id) ?? null;
}

export function mount(root = document) {
  const locale = navigator.language?.startsWith('ko') ? 'ko' : 'en';
  apply(root, locale);

  let video = findInCatalog(currentId()) || FIXTURE_VIDEOS[0];
  // ⚠ 초기 duration 은 **0** 으로 둔다.
  //   Mock fixture 의 길이(742초)를 넣으면 서버 응답 전·loadedmetadata 전에
  //   "0:00 / 12:22" 처럼 거짓 길이가 표시된다(실측 버그). 실제 값은 미디어에서 읽는다.
  const player = createPlayer({ duration: 0, src: video.src });
  // Mock 모드에서만 fixture 길이를 표시한다. 실데이터 모드에서는 미디어가 알려줄 때까지 0.
  let showFixtureDuration = false;

  const videoEl = $('#video');
  // duration 은 **한 번만** 확정한다(timeupdate 마다 갱신하면 길이가 튄다).
  let durationFixed = false;

  /** 재생할 스트림이 없을 때 배지에 보일 이유(실패·정지). */
  let notice = null;
  /** 스트림을 붙였지만 첫 화면이 아직 안 나왔다. */
  let connecting = false;
  /** `<video>` 에 이미 반영한 사용자 이동 횟수(player.state.seeks). */
  let appliedSeeks = 0;
  /** `?v=` 로 연 영상인가 — 첫 화면 미리보기가 빼앗지 않는다. */
  const openedByLink = Boolean(new URLSearchParams(location.search).get('v'));

  // ── 정적 텍스트 ──────────────────────────────────────────────────────
  function paintMeta() {
    $('#title').textContent = video.title;
    $('#channel').textContent = video.channel.title;
    $('#handle').textContent = video.channel.handle;
    const views = video.views == null ? null : formatViews(video.views);
    $('#meta').textContent = [views, formatDate(video.publishedAt)].filter(Boolean).join(' · ');
    $('#poster').textContent = video.title.slice(0, 24);
    $('#poster').hidden = Boolean(video.src);
  }

  // ── 챕터 ─────────────────────────────────────────────────────────────
  function paintChapters() {
    const list = $('#chapters');
    list.replaceChildren();
    for (const [i, ch] of (video.chapters ?? []).entries()) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chapter';
      btn.dataset.chapterIndex = String(i);
      btn.innerHTML = `<span class="chapter-time">${formatTime(ch.start)}</span><span>${ch.title}</span>`;
      btn.addEventListener('click', () => player.seekTo(ch.start));
      li.appendChild(btn);
      list.appendChild(li);
    }
    $('#chapters-panel').hidden = (video.chapters ?? []).length === 0;
  }

  // ── Up next ──────────────────────────────────────────────────────────
  function paintUpNext() {
    const list = $('#upnext-list');
    list.replaceChildren();
    const items = catalog.videos.filter((v) => v.id !== video.id).slice(0, 3);
    for (const v of items) {
      const li = document.createElement('li');
      li.className = 'upnext-item';
      li.innerHTML = `<a href="?v=${encodeURIComponent(v.id)}" class="upnext-link">
        <span class="upnext-thumb">${v.poster ? `<img src="${v.poster}" alt="" />` : v.title.slice(0, 18)}</span>
        <span class="upnext-title">${v.title}</span>
        <span class="upnext-meta">${v.channel.title} · ${v.durationSec ? formatTime(v.durationSec) : '—'}</span>
      </a>`;
      list.appendChild(li);
    }
  }

  // ── 자막 ─────────────────────────────────────────────────────────────
  function paintCaptions() {
    const track = $('#caption-track');
    if (video.captions) {
      track.src = video.captions;
    } else {
      // Mock 일 때만 샘플 VTT. 실데이터에 자막이 없으면 **비워 둔다**(가짜 자막 금지).
      if (catalog.source === 'mock') {
        track.src = URL.createObjectURL(new Blob([FIXTURE_VTT], { type: 'text/vtt' }));
      } else {
        track.removeAttribute('src');
      }
    }
  }

  // ── 상태 → DOM ───────────────────────────────────────────────────────
  const render = (s) => {
    root.documentElement.dataset.theater = s.theater ? 'on' : 'off';
    $('#stage').classList.toggle('theater', s.theater);
    $('#player').classList.toggle('theater', s.theater);

    $('#play-toggle').setAttribute('aria-pressed', String(s.play === 'playing'));
    $('#play-toggle').textContent = s.play === 'playing' ? '❚❚' : '▶';

    const shownDuration = s.duration > 0 ? s.duration : (showFixtureDuration ? (video.durationSec ?? 0) : 0);
    $('#time').textContent = s.live ? '● LIVE' : `${formatTime(s.time)} / ${formatTime(shownDuration)}`;
    $('#time').dataset.live = String(s.live);
    const pct = s.live ? 100 : (s.duration ? (s.time / s.duration) * 100 : 0);
    $('#progress-fill').style.width = `${Math.min(100, pct)}%`;
    $('#progress').setAttribute('aria-disabled', String(s.live)); // 라이브는 위치를 옮길 수 없다

    $('#captions-toggle').setAttribute('aria-pressed', String(s.captions));
    $('#caption-track').mode = s.captions ? 'showing' : 'hidden';
    $('#autoplay-toggle').setAttribute('aria-pressed', String(s.autoplay));
    $('#pip-btn').setAttribute('aria-pressed', String(s.pip));

    const badge = $('#status-badge');
    badge.hidden = s.play !== 'unavailable' && !s.live;
    if (s.live) {
      // 첫 화면이 나오기 전에는 방송이 나오는 척하지 않는다.
      badge.dataset.tone = connecting ? 'pending' : 'live';
      badge.textContent = connecting ? '연결 중…' : 'LIVE';
    } else if (s.play === 'unavailable' && notice) {
      badge.dataset.tone = 'pending';
      badge.textContent = notice;
    } else if (s.play === 'unavailable') {
      // 상태에 따라 셋을 구분한다. "재생 불가"는 빨강,
      // "HLS 준비 중"은 조용한 회색(원본만 올라온 정상 상태), 목업은 중립.
      // mock 소스는 "업로드된 영상 없음"이 정상 상태다(빨간 경고 아님).
      // 실데이터에서 재생 불가면 대부분 "아직 HLS 파생물이 없음" 이므로 조용히 알린다.
      if (catalog.source === 'mock') {
        badge.dataset.tone = 'muted';
        badge.textContent = 'Mock — 업로드된 영상 없음';
      } else {
        badge.dataset.tone = 'pending';
        badge.textContent = 'HLS 준비 중';
      }
    } else {
      badge.dataset.tone = 'live';
    }

    const { index } = chapterAt(video.chapters ?? [], s.time);
    for (const btn of root.querySelectorAll('.chapter')) {
      btn.classList.toggle('active', Number(btn.dataset.chapterIndex) === index);
    }
    // 라이브는 playChannel 이 채널 분류를 적어 둔다.
    if (!s.live) $('#now-chapter').textContent = index >= 0 ? video.chapters[index].title : '';

    // 실제 <video> 요소와 상태 동기화(무한 루프 방지: 값이 다를 때만).
    if (!videoEl.hidden) {
      if (s.play === 'playing' && videoEl.paused) videoEl.play().catch(() => {});
      if (s.play !== 'playing' && !videoEl.paused) videoEl.pause();
      // 위치는 **사용자가 옮겼을 때만** 맞춘다. 라이브는 seeks 가 늘지 않는다.
      if (s.seeks !== appliedSeeks) {
        appliedSeeks = s.seeks;
        try { videoEl.currentTime = s.time; } catch { /* seek 불가 시 무시 */ }
      }
    }
  };
  player.subscribe(render);

  // ── 실제 <video> 이벤트 → 상태 ───────────────────────────────────────
  // ⚠ 시간 진행은 실제 미디어를 따른다. duration 갱신은 fixDuration 만 담당.
  const fixDuration = () => {
    if (durationFixed) return;
    const d = Number(videoEl.duration);
    if (!Number.isFinite(d) || d <= 0) return;
    durationFixed = true;
    player.setDuration(d);
  };
  videoEl.addEventListener('loadedmetadata', fixDuration);
  videoEl.addEventListener('durationchange', fixDuration);
  // ⚠ 자동재생이 차단되면 timeupdate 가 오지 않는다. 길이는 canplay 에서도 확정한다.
  videoEl.addEventListener('canplay', fixDuration);
  videoEl.addEventListener('timeupdate', () => {
    // 받아 적기만 한다. seekTo 로 되돌려 보내면 잘못된 길이로 라이브가 되감긴다(실측 버그).
    if (!videoEl.paused && !videoEl.seeking) player.syncTime(videoEl.currentTime);
    fixDuration();
  });
  videoEl.addEventListener('play', () => player.syncPlaying(true));
  videoEl.addEventListener('pause', () => player.syncPlaying(false));
  videoEl.addEventListener('ended', () => {
    if (player.state.autoplay) {
      const next = catalog.videos.find((v) => v.id !== video.id);
      if (next) location.search = `?v=${encodeURIComponent(next.id)}`;
    }
  });
  // 'error' 는 여기서 듣지 않는다 — 복구할지 실패로 볼지는 media-owner 가 정하고 onFail 로 알린다.

  /** 스트림을 플레이어에 연결한다. 이전 스트림은 attachStream 이 해제한다. */
  function connect(src, { live = false, onStarted, onFail, ...opts }) {
    const session = attachStream(videoEl, src, {
      ...opts,
      onStarted: () => { connecting = false; render(player.state); onStarted?.(); },
      onLive: (on) => { player.setLive(on); if (!on) fixDuration(); },
      onFail: (reason) => {
        notice = '재생 실패 — 연결할 수 없습니다';
        player.load({ src: null });
        onFail?.(reason);
      },
    });
    if (!session.active) return session;
    notice = null;
    connecting = true;
    durationFixed = false;
    player.load({ src, live });
    return session;
  }

  // ── 버튼 ─────────────────────────────────────────────────────────────
  $('#play-toggle').addEventListener('click', () => player.togglePlay());
  $('#theater-btn').addEventListener('click', () => player.toggleTheater());
  $('#captions-toggle').addEventListener('click', () => player.toggleCaptions());
  $('#autoplay-toggle').addEventListener('click', () => player.toggleAutoplay());
  $('#pip-btn').addEventListener('click', async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (videoEl.requestPictureInPicture) await videoEl.requestPictureInPicture();
    } catch { /* 브라우저 거부 — 상태만 남긴다 */ }
    player.togglePip();
  });
  $('#fullscreen-btn').addEventListener('click', () => {
    const el = $('#stage');
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  });
  $('#verify-dl').addEventListener('click', (e) => {
    e.preventDefault();
    if (video?.id) location.href = `/api/videos/${encodeURIComponent(video.id)}/original`;
  });
  $('#progress').addEventListener('click', (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    player.seekTo(ratio * (player.state.duration || 0));
  });

  // ── 단축키 ───────────────────────────────────────────────────────────
  document.addEventListener('keydown', (ev) => {
    if (isTypingTarget(ev.target)) return;
    const action = resolve(ev);
    if (!action) return;
    ev.preventDefault();
    switch (action.type) {
      case 'seek-delta': player.seekDelta(action.delta); break;
      case 'toggle-play': player.togglePlay(); break;
      case 'frame': player.frame(action.delta); break;
      case 'theater': player.toggleTheater(); break;
      case 'fullscreen': $('#fullscreen-btn').click(); break;
      case 'captions': player.toggleCaptions(); break;
      case 'pip': $('#pip-btn').click(); break;
      case 'autoplay': player.toggleAutoplay(); break;
      default: break;
    }
  });

  // ── 초기 페인트 ──────────────────────────────────────────────────────
  // Mock(src 없음)만 fixture 길이 표시. 실데이터는 미디어가 알려줄 때까지 0.
  showFixtureDuration = !video.src;
  paintMeta();
  paintChapters();
  paintUpNext();
  paintCaptions();

  // ── 실데이터 로드 ────────────────────────────────────────────────────
  const sourceBadge = $('#source-badge');
  (async () => {
    const res = await fetchVideos();
    if (!res.ok) {
      sourceBadge.textContent = `오프라인(Mock) — ${res.error}`;
      sourceBadge.dataset.state = 'offline';
      // Mock 모드에서는 fixture 길이를 표시한다(가짜 재생은 여전히 없음: src=null).
      showFixtureDuration = true;
      player.load({ src: null, duration: video.durationSec ?? 0 });
      return;
    }
    if (res.videos.length === 0) {
      // 서버는 살아있지만 영상이 없다. Mock 으로 위장하지 않는다.
      sourceBadge.textContent = '업로드된 영상 없음';
      sourceBadge.dataset.state = 'empty';
      return;
    }
    catalog.videos = res.videos.map(toUiVideo);
    catalog.source = 'api';
    showFixtureDuration = false;  // 실데이터: Mock 길이 표시 금지
    sourceBadge.textContent = `서버 ${catalog.videos.length}편`;
    sourceBadge.dataset.state = 'live';

    const wanted = currentId();
    video = findInCatalog(wanted) || catalog.videos[0];
    paintMeta(); paintChapters(); paintUpNext(); paintCaptions();

    if (video.src) {
      // ⚠ duration 은 서버값(null 가능)이 아니라 **실제 미디어**에서 읽는다(fixDuration).
      //   서버 durationSec 은 아직 null 이고, Mock 잔여값(742초)이 남아 있으면
      //   UI 가 '12:22' 처럼 거짓 길이를 표시한다(실측 버그). 읽기 전까지는 0 으로 둔다.
      connect(video.src, { owner: openedByLink ? 'linked' : 'catalog' });
      $('#poster').hidden = true;
    } else {
      // 서버 영상에 HLS 파생물이 아직 없을 때(원본만 업로드됨).
      // 영상 위에 빨간 "재생 불가"를 띄우면 재생 중인 데모와 모순되어 신뢰를 깎는다.
      // 대신 poster 를 "준비 중" 안내로 바꾸고, 배지는 조용한 톤으로 남긴다.
      player.load({ src: null });
      const poster = $('#poster');
      if (poster) {
        poster.hidden = false;
        poster.textContent = '';
        const box = document.createElement('div');
        box.className = 'poster-pending';
        const t = document.createElement('strong');
        t.textContent = '영상 준비 중';
        const s2 = document.createElement('span');
        s2.textContent = '원본만 업로드됨 — HLS 파생물 생성 대기';
        box.append(t, s2);
        poster.append(box);
      }
      const badge = $('#status-badge');
      if (badge) {
        badge.hidden = false;
        badge.dataset.tone = 'pending';
        badge.textContent = 'HLS 준비 중';
      }
    }

    // 로컬 LLM 대화 패널
  mountChatPanel($('#chat-host')).catch((e) => {
    const host = $('#chat-host');
    if (host) host.textContent = `대화 패널 실패: ${e?.message ?? e}`;
  });

  // 로컬 LLM 패널: 항상 마운트(모델이 없으면 '미준비' 를 정직하게 표시).
  mountModelsPanel($('#models-host')).catch((e) => {
    const host = $('#models-host');
    if (host) host.textContent = `모델 패널 실패: ${e?.message ?? e}`;
  });
  // 에이전트 제안 패널 — 항상 표시. 제안이 없으면 .ap-empty 안내를 보여준다.
  // (섹션을 숨기는 것보다 "지금 제안 없음"을 보여주는 편이 상태를 오해하지 않게 한다)
  let hp = null;
  let np = null;
  // 방송 채널을 플레이어로 재생한다(IPTV 프록시 경유). 미리보기·호스트·추천·IPTV 패널이 모두 이 함수를 쓴다.
  // 자동재생 정책: 항상 음소거로 시작하고 소리는 사용자에게 맡긴다.
  function playChannel(ch, { onFail, ...opts }) {
    const session = connect(`/api/iptv/play/${encodeURIComponent(ch.id)}`, {
      live: true,
      autoplay: true,
      ...opts,
      onFail: (reason) => {
        const failed = document.querySelector('#title, .title');
        if (failed) failed.textContent = `${ch.name} — 재생 실패`;
        onFail?.(reason);
      },
    });
    if (!session.active) return session; // 사용자가 고른 채널이 이미 화면을 가졌다
    // 제목/부제를 채널에 맞춘다 — 남은 "Demo(moq)" 류 텍스트가 화면에 남지 않게.
    const title = document.querySelector('#title, .title');
    if (title) title.textContent = `${ch.name} — 라이브`;
    const meta = document.querySelector('.meta-line, #meta-line');
    if (meta) meta.textContent = 'LIVE 방송';
    const bylineChannel = document.querySelector('.channel');
    if (bylineChannel) bylineChannel.textContent = 'OpenTube IPTV';
    // poster(대체 텍스트)도 즉시 숨긴다.
    const poster = document.querySelector('#poster');
    if (poster) { poster.hidden = true; poster.textContent = ''; }
    const nowCh = document.querySelector('.now-chapter');
    if (nowCh) nowCh.textContent = ch.group && ch.group !== 'General' ? ch.group : (ch.country === 'KR' ? '한국 방송' : '해외 방송');
    // 검증 카드를 방송 맥락으로 전환 — 출처와 판정 근거를 숨기지 않는다.
    const srcEl = document.querySelector('#verify-source');
    if (srcEl) srcEl.textContent = `iptv-org · ${ch.country === 'KR' ? 'Korea' : ch.country || '해외'}`;
    const basisEl = document.querySelector('#verify-basis');
    if (basisEl) {
      basisEl.textContent = ch.probe
        ? `라이브 확인 · 세그먼트 ${ch.probe.segments}개 · ${ch.probe.elapsedMs}ms`
        : '프록시 경유 재생';
    }
    // 방송 채널은 HLS 파생물/해시가 없다. 남은 "sha256:..." 는 이 채널과 무관하므로 지운다.
    const cid = document.querySelector('#verify-content-id');
    if (cid) {
      cid.textContent = ch.tvgId || '—';
      cid.dataset.kind = 'tvg';
    }
    const cnt = document.querySelector('#verify-count');
    if (cnt) cnt.textContent = String(ch.probe?.segments ?? 0);
    const dl = document.querySelector('#verify-dl');
    if (dl) {
      // 원본 다운로드는 방송에 없다 → 프록시 재생 링크로 바꾼다.
      dl.textContent = '프록시로 재생';
      dl.href = `/api/iptv/play/${encodeURIComponent(ch.id)}`;
      dl.target = '_blank';
    }
    // 방송 채널에는 BLAKE3 주소가 없다 → 이전 영상의 LocalPeer 행을 남기지 않는다.
    const lpRow = document.querySelector('#localpeer-row');
    const lpDd = document.querySelector('#localpeer-dd');
    const lpLink = document.querySelector('#localpeer-link');
    if (lpRow) lpRow.hidden = true;
    if (lpDd) lpDd.hidden = true;
    if (lpLink) lpLink.removeAttribute('href');
    const vp = document.querySelector('#verify-panel');
    if (vp) vp.hidden = false;
    np?.set({ channel: ch, probe: ch.probe, stats: hp?.state.stats, total: hp?.state.total });
    return session;
  }

  // 플레이어 상단 스크림 — 소스에 그려진 디버그 라벨 대비를 눌러 준다.
  {
    const pl = document.querySelector('.player');
    if (pl && !pl.querySelector('.player-scrim')) {
      const scrim = document.createElement('div');
      scrim.className = 'player-scrim';
      pl.append(scrim);
    }
  }

  // 메인 아바타 호스트 — 추천을 말로 전달하고, 클릭/음성으로 재생.
  const hostPanelEl = $('#host-panel');
  const npHost = $('#np-mount');
  np = npHost ? mountNowPlaying(npHost, { onNext: () => hpNext?.() }) : null;
  function hpNext() {
    const btn = document.querySelector('.host-next');
    if (btn && !btn.disabled) btn.click();
  }
  if (hostPanelEl) {
    hp = mountHostPanel($('#host-mount'), {
      onPlay: (ch) => {
        playChannel(ch, { owner: 'user' });
        hp.say();
      },
      // 첫 화면: 추천 1순위를 음소거 미리보기로 올린다(플레이스홀더 대신 실제 방송).
      // `?v=` 로 연 영상은 사용자가 고른 것이므로 미리보기가 빼앗지 않는다.
      onPreview: (channels) => {
        if (openedByLink) return;
        startPreview(
          channels,
          (ch, onFail) => playChannel(ch, { owner: 'preview', startTimeoutMs: PREVIEW_START_TIMEOUT_MS, onFail }),
          {
            onNext: (from, to) => hp.follow(from, to),
            onExhausted: () => hp.announce('추천 채널이 지금은 나오지 않아요. 아래 목록에서 골라 주세요.'),
          },
        );
      },
    });
    hp.refresh().catch(() => {});
  }

  // 에이전트 추천: 실제 세그먼트 응답으로 검증된 "지금 재생 가능한" 채널.
  const recPanel = $('#rec-panel');
  if (recPanel) {
    const recHost = $('#rec-host');
    const rp = mountRecommendedPanel(recHost, {
      attach: (ch, callbacks) => playChannel(ch, { owner: 'user', ...callbacks }),
      limit: 12,
    });
    rp.refresh().catch(() => {
      if (recHost) recHost.textContent = '추천을 불러오지 못했습니다.';
    });
  }

  // 무료 IPTV (한국 기본) — 플레이어와 연결해 채널 클릭 시 즉시 재생.
  const iptvPanel = $('#iptv-panel');
  if (iptvPanel) {
    const iptvHost = $('#iptv-host');
    mountIptvPanel(iptvHost, {
      attach: (ch, callbacks) => playChannel(ch, { owner: 'user', ...callbacks }),
      onStop: () => { notice = '정지됨'; player.load({ src: null }); },
      initialGroup: 'Korea',
      limit: 100,
    })
      .refresh()
      .catch((e) => {
        if (!iptvHost) return;
        iptvHost.replaceChildren();
        const p = document.createElement('p');
        p.className = 'iptv-empty';
        p.textContent = `IPTV 를 불러오지 못했습니다: ${e?.message ?? e}`;
        iptvHost.append(p);
      });
  }

  const proposalsPanel = $('#proposals-panel');
  if (proposalsPanel) {
    const apHost = $('#proposals-host');
    const countEl = $('#proposals-count');
    // 데모 카탈로그는 fixture 이고 서버 영상은 demo1 이다 → 실제 src 가 있을 때만 videoId 로 좁힌다.
    const panel = mountProposalsPanel(apHost, { videoId: video.src ? video.id : null });
    panel
      .refreshAndCount()
      .then((n) => {
        if (countEl) countEl.textContent = n ? String(n) : '';
        // 카드가 실제로 렌더된 뒤에만 판정한다(이전엔 렌더 전에 n=0 으로 접혀 사라졌다).
        proposalsPanel.hidden = n === 0;
      })
      .catch((e) => {
        if (!apHost) return;
        apHost.replaceChildren();
        const p = document.createElement('p');
        p.className = 'ap-empty';
        p.textContent = `제안 목록을 불러오지 못했습니다: ${e?.message ?? e}`;
        apHost.append(p);
        proposalsPanel.hidden = false;
      });
  }

  // 라이브: `?live=<id>` 가 있을 때만 마운트한다.
    const liveId = new URLSearchParams(location.search).get('live');
    const livePanel = $('#live-panel');
    if (liveId) {
      livePanel.hidden = false;
      const r = await mountLive($('#live-host'), { id: liveId });
      if (!r.ok) livePanel.dataset.state = 'error';
    }

    // 검증 패널: 매니페스트 해시를 보여준다(외부 대조 가능).
    const m = await fetchManifest(video.id);
    const panel = $('#verify-panel');
    if (m.ok) {
      panel.hidden = false;
      // ⚠️ IPTV 방송이 재생 중이면 이 카드는 **방송 출처/근거**로 쓰인다.
      //    카탈로그(fixture) 매니페스트 해시로 덮어쓰면 "sha256:..." 가 방송 이름 옆에 남는다.
      const cidEl = $('#verify-content-id');
      if (cidEl && cidEl.dataset.kind !== 'tvg') {
        cidEl.textContent = m.manifest.content_id;
        $('#verify-count').textContent = String(m.manifest.derived?.length ?? 0);
      }
      // LocalPeer 브리지: BLAKE3 주소가 있을 때만 외부 앱 링크를 만든다(빈 링크 금지).
      // 서버(routes/p2p.js)와 같은 규칙: `localpeer://watch/<hex>` — 접두사 없음·인코딩 없음.
      const blake3 = m.manifest?.content_blake3;
      const rowEl = $('#localpeer-row');
      const ddEl = $('#localpeer-dd');
      const linkEl = $('#localpeer-link');
      if (rowEl && ddEl && linkEl) {
        const hex = typeof blake3 === 'string' ? blake3.replace(/^blake3:/i, '') : '';
        const has = /^[0-9a-f]{64}$/i.test(hex);
        rowEl.hidden = !has;
        ddEl.hidden = !has;
        if (has) {
          linkEl.href = `localpeer://watch/${hex}`;
          linkEl.textContent = `LocalPeer로 열기 (${blake3.slice(0, 10)}…)`;
        } else {
          linkEl.removeAttribute('href');
        }
      }
    }
  })();

  return player;
}

if (typeof window !== 'undefined' && document.getElementById('app')) {
  mount(document);
}
