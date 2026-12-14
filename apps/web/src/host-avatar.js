/**
 * src/host-avatar.js — "말하는 추천 호스트"
 *
 * 벤치마크: MSFT-Innovation-Hub-India/VoiceAgent-Avatar-Retail
 *   → 그쪽은 Azure Voice Live + WebRTC 아바타(FastAPI 사이드카). 우리는 **1단계**:
 *     브라우저 내장 TTS(Web Speech) + 정적 초상 + 말할 때 파형. 서버 의존 0.
 *
 * 원칙
 *  · 추천은 이미 서버(recommend.js)가 끝냈다. 여기선 **말로 전달**만 한다 → 추론 없음(INVARIANTS #6).
 *  · 소리는 사용자 제스처 이후에만 시작한다(자동재생 차단). 첫 클릭 전이면 조용히 대기.
 *  · 음성이 없거나 막히면 **조용히 텍스트로 대체**한다 — 기능이 죽지 않게.
 *  · "응" 같은 확인은 SpeechRecognition 이 지원될 때만. 지원 안 되면 버튼만.
 */
export const VOICE_LANG = 'ko-KR';

/** 추천 한 건 → 자연스러운 한국어 문장. */
export function speakLine(ch, alt) {
  if (!ch) return '지금 바로 볼 수 있는 채널을 찾고 있어요.';
  const name = String(ch.name).replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const parts = [];
  parts.push(`지금 ${name},`);
  parts.push(ch.country === 'KR' ? '잘 나오고 있어요.' : '재생이 잘 돼요.');
  parts.push('볼까요?');
  if (alt) parts.push(`${alt}도 바로 재생돼요.`);
  return parts.join('');
}

/** TTS 지원 여부 + utterance 생성 */
export function createTts(win = globalThis) {
  const synth = win.speechSynthesis;
  return {
    supported: Boolean(synth && win.SpeechSynthesisUtterance),
    speak(text, { onStart, onEnd } = {}) {
      if (!synth || !win.SpeechSynthesisUtterance) return false;
      try {
        synth.cancel();
        const u = new win.SpeechSynthesisUtterance(text);
        u.lang = VOICE_LANG;
        u.rate = 1.02;
        u.pitch = 1.0;
        if (onStart) u.onstart = () => onStart();
        if (onEnd) {
          u.onend = () => onEnd();
          u.onerror = () => onEnd();
        }
        synth.speak(u);
        return true;
      } catch {
        return false;
      }
    },
    stop() {
      try { synth?.cancel(); } catch { /* noop */ }
    },
  };
}

/** "응/재생/좋아" 같은 짧은 확인. 지원 브라우저에서만. */
export function createVoiceConfirm(win = globalThis) {
  const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!SR) return { supported: false, start() {}, stop() {} };
  let rec = null;
  return {
    supported: true,
    start(onYes, onNo) {
      try {
        this.stop();
        rec = new SR();
        rec.lang = VOICE_LANG;
        rec.continuous = false;
        rec.interimResults = false;
        rec.onresult = (e) => {
          const t = (e.results?.[0]?.[0]?.transcript ?? '').trim();
          if (/^(응|네|예|좋아|그래|재생|틀어)/.test(t)) onYes?.(t);
          else if (/^(아니|싫|다음|노)/.test(t)) onNo?.(t);
        };
        rec.onerror = () => {};
        rec.start();
      } catch {
        /* 권한 거부 등 — 버튼으로 계속 쓸 수 있다 */
      }
    },
    stop() {
      try { rec?.stop(); } catch { /* noop */ }
    },
  };
}
