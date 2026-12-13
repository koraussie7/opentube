/**
 * src/app.js — 시청 페이지 조립(DOM). T3 골격 + T2 실데이터 배선.
 *
 * 데이터 경로
 *  1) 페이지는 **Mock(fixtures)** 으로 즉시 렌더한다 → 서버 없이도 UI 확인 가능
 *  2) `/api/videos` 응답이 오면 **카탈로그를 교체**하고 `<video>` 에 HLS 를 붙인다
 *  3) 실패하면 화면 상단 배지가 `오프라인(Mock)` 으로 바뀐다 — 조용히 Mock 으로 되돌아가지 않는다
 *
 * 재생
 *  - HLS 재생은 브라우저 지원 차이 때문에 `hls.js` 가 필요하다(Chrome/Firefox).
 *    Safari 는 네이티브 HLS 를 쓴다. 둘 다 없으면 **재생 불가를 명시**한다.
 *  - `timeupdate` 를 player 상태에 반영해 진행바·챕터가 실제 영상과 동기화된다.
 */
import { createPlayer } from './player.js';
import { resolve, isTypingTarget } from './keymap.js';
import { formatTime, formatViews, formatDate, chapterAt } from './format.js';
import { FIXTURE_VIDEOS, FIXTURE_VTT, findVideo, upNext } from './fixtures.js';
import { t, apply } from './i18n.js';
import { fetchVideos, fetchManifest, toUiVideo } from './api.js';

const $ = (sel, root = document) => root.querySelector(sel);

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
  const player = createPlayer({ duration: video.durationSec ?? 0, src: video.src });

  const videoEl = $('#video');

  // ── HLS 부착 ─────────────────────────────────────────────────────────
  let hls = null;
  async function attachSource(src) {
    if (hls) { hls.destroy(); hls = null; }
    videoEl.removeAttribute('src');
    if (!src) return { ok: false, reason: 'no_source' };

    // Safari 네이티브 HLS
    if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = src;
      return { ok: true, engine: 'native' };
    }
    // hls.js (동적 import — 없으면 재생 불가를 명시)
    try {
      const mod = await import('./vendor/hls.min.js').catch(() => import('/vendor/hls.min.js'));
      const Hls = mod.default?.default ?? mod.default ?? mod.Hls ?? window.Hls;
      if (!Hls?.isSupported?.()) return { ok: false, reason: 'hls_unsupported' };
      hls = new Hls({ maxBufferLength: 30 });
      hls.loadSource(src);
      hls.attachMedia(videoEl);
      return { ok: true, engine: 'hls.js' };
    } catch (e) {
      return { ok: false, reason: `hls_missing: ${e?.message ?? e}` };
    }
  }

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

    $('#time').textContent = `${formatTime(s.time)} / ${formatTime(s.duration)}`;
    const pct = s.duration ? (s.time / s.duration) * 100 : 0;
    $('#progress-fill').style.width = `${Math.min(100, pct)}%`;

    $('#captions-toggle').setAttribute('aria-pressed', String(s.captions));
    $('#caption-track').mode = s.captions ? 'showing' : 'hidden';
    $('#autoplay-toggle').setAttribute('aria-pressed', String(s.autoplay));
    $('#pip-btn').setAttribute('aria-pressed', String(s.pip));

    const badge = $('#status-badge');
    badge.hidden = s.play !== 'unavailable';
    if (s.play === 'unavailable') {
      badge.textContent =
        catalog.source === 'mock'
          ? 'Mock — 업로드된 영상 없음'
          : '재생 불가 — 원본 미처리 또는 HLS 미지원';
    }

    const { index } = chapterAt(video.chapters ?? [], s.time);
    for (const btn of root.querySelectorAll('.chapter')) {
      btn.classList.toggle('active', Number(btn.dataset.chapterIndex) === index);
    }
    $('#now-chapter').textContent = index >= 0 ? video.chapters[index].title : '';

    // 실제 <video> 요소와 상태 동기화(무한 루프 방지: 값이 다를 때만).
    if (!videoEl.hidden) {
      if (s.play === 'playing' && videoEl.paused) videoEl.play().catch(() => {});
      if (s.play !== 'playing' && !videoEl.paused) videoEl.pause();
      if (Math.abs((videoEl.currentTime || 0) - s.time) > 0.35) {
        try { videoEl.currentTime = s.time; } catch { /* seek 불가 시 무시 */ }
      }
    }
  };
  player.subscribe(render);

  // ── 실제 <video> 이벤트 → 상태 ───────────────────────────────────────
  videoEl.addEventListener('timeupdate', () => {
    if (!videoEl.paused) player.seekTo(videoEl.currentTime);
    const d = Number(videoEl.duration);
    if (Number.isFinite(d) && d > 0 && Math.abs(d - player.state.duration) > 0.5) {
      player.load({ src: video.src, duration: d });
    }
  });
  videoEl.addEventListener('ended', () => {
    if (player.state.autoplay) {
      const next = catalog.videos.find((v) => v.id !== video.id);
      if (next) location.search = `?v=${encodeURIComponent(next.id)}`;
    }
  });
  videoEl.addEventListener('error', () => {
    const badge = $('#status-badge');
    badge.hidden = false;
    badge.textContent = '재생 오류 — HLS 매니페스트를 확인하세요';
  });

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
    sourceBadge.textContent = `서버 ${catalog.videos.length}편`;
    sourceBadge.dataset.state = 'live';

    const wanted = currentId();
    video = findInCatalog(wanted) || catalog.videos[0];
    paintMeta(); paintChapters(); paintUpNext(); paintCaptions();

    const attached = await attachSource(video.src);
    if (attached.ok) {
      player.load({ src: video.src, duration: video.durationSec ?? 0 });
      $('#poster').hidden = true;
    } else {
      player.load({ src: null });
      const badge = $('#status-badge');
      badge.hidden = false;
      badge.textContent = `재생 불가 (${attached.reason})`;
    }

    // 검증 패널: 매니페스트 해시를 보여준다(외부 대조 가능).
    const m = await fetchManifest(video.id);
    const panel = $('#verify-panel');
    if (m.ok) {
      panel.hidden = false;
      $('#verify-content-id').textContent = m.manifest.content_id;
      $('#verify-count').textContent = String(m.manifest.derived?.length ?? 0);
    }
  })();

  return player;
}

if (typeof window !== 'undefined' && document.getElementById('app')) {
  mount(document);
}
