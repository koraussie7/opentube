/**
 * src/app.js — 시청 페이지 조립(DOM). T3.
 *
 * 최소 침습 원칙
 *  - 상태 로직은 `player.js`, 단축키는 `keymap.js`, 표시 형식은 `format.js`.
 *  - 이 파일은 **DOM 배선만** 한다.
 *  - 실데이터는 아직 없다. fixtures 를 쓰고, 화면에 "Mock 데이터" 를 명시한다.
 */
import { createPlayer } from './player.js';
import { resolve, isTypingTarget } from './keymap.js';
import { formatTime, formatViews, formatDate, chapterAt } from './format.js';
import { findVideo, upNext, FIXTURE_VTT } from './fixtures.js';
import { t, apply } from './i18n.js';

const $ = (sel, root = document) => root.querySelector(sel);

export function mount(root = document) {
  const video = findVideo(new URLSearchParams(location.search).get('v') || 'v1') || findVideo('v1');
  const player = createPlayer({ duration: video.durationSec, src: video.src });

  // ── 정적 텍스트 채우기 ────────────────────────────────────────────────
  const locale = navigator.language?.startsWith('ko') ? 'ko' : 'en';
  apply(root, locale);

  $('#title').textContent = video.title;
  $('#channel').textContent = video.channel.title;
  $('#handle').textContent = video.channel.handle;
  $('#meta').textContent = [
    t(locale, 'watch.views') === 'views'
      ? `${formatViews(video.views)} views`
      : `조회수 ${formatViews(video.views)}`,
    formatDate(video.publishedAt),
  ].join(' · ');
  $('#poster').textContent = video.title.slice(0, 24);

  // ── 챕터 ─────────────────────────────────────────────────────────────
  const chapterList = $('#chapters');
  for (const [i, ch] of video.chapters.entries()) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chapter';
    btn.dataset.chapterIndex = String(i);
    btn.innerHTML = `<span class="chapter-time">${formatTime(ch.start)}</span><span>${ch.title}</span>`;
    btn.addEventListener('click', () => player.seekTo(ch.start));
    li.appendChild(btn);
    chapterList.appendChild(li);
  }
  if (video.chapters.length === 0) {
    $('#chapters-panel').hidden = true;
  }

  // ── Up next ──────────────────────────────────────────────────────────
  const nextList = $('#upnext-list');
  for (const v of upNext(video.id)) {
    const li = document.createElement('li');
    li.className = 'upnext-item';
    li.innerHTML = `<a href="?v=${encodeURIComponent(v.id)}" class="upnext-link">
      <span class="upnext-thumb">${v.title.slice(0, 18)}</span>
      <span class="upnext-title">${v.title}</span>
      <span class="upnext-meta">${v.channel.title} · ${formatTime(v.durationSec)}</span>
    </a>`;
    nextList.appendChild(li);
  }

  // ── 자막 ─────────────────────────────────────────────────────────────
  const track = $('#caption-track');
  track.src = URL.createObjectURL(new Blob([FIXTURE_VTT], { type: 'text/vtt' }));

  // ── 렌더 루프(상태 → DOM) ────────────────────────────────────────────
  const render = (s) => {
    root.documentElement.dataset.theater = s.theater ? 'on' : 'off';
    $('#stage').classList.toggle('theater', s.theater);
    $('#player').classList.toggle('theater', s.theater);

    $('#play-toggle').setAttribute('aria-pressed', String(s.play === 'playing'));
    $('#play-toggle').textContent = s.play === 'playing' ? '❚❚' : '▶';

    $('#time').textContent = `${formatTime(s.time)} / ${formatTime(s.duration)}`;
    const pct = s.duration ? (s.time / s.duration) * 100 : 0;
    $('#progress-fill').style.width = `${pct}%`;

    $('#captions-toggle').setAttribute('aria-pressed', String(s.captions));
    $('#caption-track').mode = s.captions ? 'showing' : 'hidden';
    $('#autoplay-toggle').setAttribute('aria-pressed', String(s.autoplay));
    $('#pip-btn').setAttribute('aria-pressed', String(s.pip));

    // "재생 불가" 는 화면에 반드시 보여야 한다(조용한 실패 금지).
    const badge = $('#status-badge');
    badge.hidden = s.play !== 'unavailable';
    if (s.play === 'unavailable') badge.textContent = '원본 없음 — T2(스토리지) 후 재생 가능';

    const { index } = chapterAt(video.chapters, s.time);
    for (const btn of root.querySelectorAll('.chapter')) {
      btn.classList.toggle('active', Number(btn.dataset.chapterIndex) === index);
    }
    // 현재 챕터 라벨
    $('#now-chapter').textContent =
      index >= 0 ? video.chapters[index].title : '';
  };
  player.subscribe(render);

  // ── 버튼 ─────────────────────────────────────────────────────────────
  $('#play-toggle').addEventListener('click', () => player.togglePlay());
  $('#theater-btn').addEventListener('click', () => player.toggleTheater());
  $('#captions-toggle').addEventListener('click', () => player.toggleCaptions());
  $('#autoplay-toggle').addEventListener('click', () => player.toggleAutoplay());
  $('#pip-btn').addEventListener('click', async () => {
    const el = $('#player');
    // 실제 PiP 는 지원 시도, 실패해도 상태는 기록한다.
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (el.requestPictureInPicture) await el.requestPictureInPicture();
    } catch {
      /* 브라우저가 거부 — 상태만 남긴다 */
    }
    player.togglePip();
  });
  $('#fullscreen-btn').addEventListener('click', () => {
    const el = $('#stage');
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  });
  $('#progress').addEventListener('click', (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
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

  return player;
}

if (typeof window !== 'undefined' && document.getElementById('app')) {
  mount(document);
}
