/**
 * src/host-panel.js — 메인화면 아바타 호스트 (추천을 말로 전달)
 *
 * 흐름
 *   1) GET /api/iptv/recommended → 1순위 채널
 *   2) 아바타가 "지금 Arirang TV가 잘 나오고 있어요. 볼까요?" 라고 말한다(TTS, 클릭 후)
 *   3) [▶ 지금 보기] 또는 음성 "응" → 채널 재생
 *   4) [다음 채널] → 2순위로 넘어가 다시 말함
 *
 * 원칙
 *  · 추천 판정은 서버(probe)가 이미 했고, 여기서는 고르지 않는다 — 소개만.
 *  · 음성 없이도 완전히 동작: 텍스트 말풍선 + 버튼.
 *  · 자동재생 정책: 사용자가 페이지를 건드리기 전에는 말하지 않고 "말로 듣기" 버튼을 보여준다.
 */
import { createTts, createVoiceConfirm, speakLine } from './host-avatar.js';

function initials(name) {
  return (name || '?').replace(/\([^)]*\)/g, '').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
}

/**
 * @param {HTMLElement} host
 * @param {{fetch?:Function, onPlay:Function, onPreview?:(items:Array)=>void, limit?:number}} opts
 */
export function mountHostPanel(host, opts = {}) {
  const doFetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const tts = createTts(globalThis);
  const confirm = createVoiceConfirm(globalThis);

  const state = { items: [], index: 0, spoken: false, ready: false };

  const root = document.createElement('div');
  root.className = 'host';

  const portrait = document.createElement('div');
  portrait.className = 'host-portrait';
  const img = new Image();
  img.src = '/assets/host.jpg';
  img.alt = 'OpenTube 호스트';
  img.decoding = 'async';
  const wave = document.createElement('div');
  wave.className = 'host-wave';
  for (let i = 0; i < 5; i += 1) {
    const b = document.createElement('span');
    b.style.setProperty('--i', String(i));
    wave.append(b);
  }
  portrait.append(img, wave);

  const bubble = document.createElement('div');
  bubble.className = 'host-bubble';
  const bubbleText = document.createElement('p');
  bubbleText.className = 'host-text';
  bubbleText.textContent = '지금 볼 만한 채널을 찾고 있어요…';
  bubble.append(bubbleText);

  const actions = document.createElement('div');
  actions.className = 'host-actions';
  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'host-play';
  playBtn.textContent = '지금 보기';
  playBtn.disabled = true;
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'host-next';
  nextBtn.textContent = '다음 채널';
  nextBtn.disabled = true;
  actions.append(playBtn, nextBtn);

  const footer = document.createElement('div');
  footer.className = 'host-foot';
  const speakBtn = document.createElement('button');
  speakBtn.type = 'button';
  speakBtn.className = 'host-speak';
  speakBtn.textContent = tts.supported ? '🔊 말로 듣기' : '🔇 음성 미지원';
  speakBtn.disabled = !tts.supported;
  const micBtn = document.createElement('button');
  micBtn.type = 'button';
  micBtn.className = 'host-mic';
  micBtn.textContent = confirm.supported ? '🎙 "응" 이라고 말하기' : '🎙 음성인식 미지원';
  micBtn.disabled = !confirm.supported;
  footer.append(speakBtn, micBtn);

  root.append(portrait, bubble, actions, footer);
  host.replaceChildren(root);

  const current = () => state.items[state.index] ?? null;

  function render() {
    const ch = current();
    playBtn.disabled = !ch;
    nextBtn.disabled = state.items.length < 2;
    playBtn.textContent = ch ? `${ch.name} 보기` : '지금 보기';
    if (!state.ready) return;
    bubbleText.textContent = ch
      ? `지금 ${ch.name} — 잘 나오고 있어요. 볼까요?`
      : '지금 재생 가능한 채널을 찾지 못했어요.';
  }

  function setSpeaking(on) {
    root.dataset.speaking = on ? 'true' : 'false';
  }

  function say() {
    const ch = current();
    if (!ch) return;
    if (!tts.supported) {
      bubbleText.textContent = speakLine(ch);
      return;
    }
    const alt = state.items[state.index + 1]?.name;
    const ok = tts.speak(speakLine(ch, alt), {
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
    });
    if (!ok) bubbleText.textContent = speakLine(ch, alt);
    state.spoken = true;
  }

  playBtn.addEventListener('click', () => {
    const ch = current();
    if (!ch) return;
    tts.stop();
    opts.onPlay?.(ch);
    bubbleText.textContent = `${ch.name} 재생을 시작했어요.`;
  });

  nextBtn.addEventListener('click', () => {
    if (state.items.length < 2) return;
    state.index = (state.index + 1) % state.items.length;
    render();
    say();
  });

  speakBtn.addEventListener('click', say);

  micBtn.addEventListener('click', () => {
    micBtn.dataset.listening = 'true';
    bubbleText.textContent = '듣고 있어요… "응" 이라고 말해 보세요.';
    confirm.start(
      (t) => {
        micBtn.dataset.listening = 'false';
        bubbleText.textContent = `"${t}" — ${current()?.name ?? '채널'} 재생합니다.`;
        playBtn.click();
      },
      (t) => {
        micBtn.dataset.listening = 'false';
        bubbleText.textContent = `"${t}" — 다음 채널로 넘어갈게요.`;
        nextBtn.click();
      },
    );
    setTimeout(() => { micBtn.dataset.listening = 'false'; confirm.stop(); }, 6000);
  });

  async function refresh() {
    try {
      const res = await doFetch('/api/iptv/recommended?limit=12');
      if (!res.ok) throw new Error(`recommended ${res.status}`);
      const data = await res.json();
      state.items = data.items ?? [];
      state.stats = data.stats ?? null;
      state.total = data.count ?? data.total ?? state.items.length;
      state.index = 0;
      state.ready = true;
      render();
      if (!state.items.length) {
        bubbleText.textContent = '지금 바로 재생되는 채널이 없어요. 아래 목록에서 골라 주세요.';
      } else {
        // 데모 플레이스홀더 대신 **실제 방송**을 플레이어에 올린다(음소거 미리보기).
        // 자동재생 정책 때문에 소리는 내지 않는다 — 볼 사람이 [보기]로 켠다.
        state.items.forEach((c) => { c.preview = true; });
        opts.onPreview?.(state.items);
      }
    } catch (e) {
      bubbleText.textContent = `추천을 불러오지 못했어요: ${e?.message ?? e}`;
    }
  }

  /** 미리보기가 다음 채널로 넘어갔을 때 소개도 맞춘다. 사용자가 이미 다른 채널로 넘겼으면 그대로 둔다. */
  function follow(from, to) {
    const i = state.items.indexOf(to);
    if (i < 0 || current() !== from) return;
    state.index = i;
    render();
  }

  /** 말풍선 안내를 바꾼다(음성 없음). */
  function announce(text) {
    bubbleText.textContent = text;
  }

  return { refresh, say, follow, announce, destroy: () => tts.stop(), state };
}
