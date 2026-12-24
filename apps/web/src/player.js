/**
 * src/player.js — `<video>` 를 감싸는 얇은 컨트롤러.
 *
 * 설계
 *  - DOM 을 직접 조작하지 않고 **상태만** 바꾼다(테스트가 브라우저 없이 돈다).
 *  - `src` 가 없으면 "재생 불가" 상태를 명시한다 — 가짜로 재생되는 척 하지 않는다.
 *  - 극장 모드/PiP/자막/자동재생은 **상태 플래그**이며, 실제 DOM 반영은 `app.js` 가 한다.
 */

/** @typedef {'idle'|'playing'|'paused'|'unavailable'} PlayState */

export const FRAME_STEP = 1 / 30;

/**
 * @param {object} init
 * @param {number} [init.duration] 초
 * @param {string|null} [init.src]
 */
export function createPlayer({ duration = 0, src = null } = {}) {
  const state = {
    /** @type {PlayState} */
    play: src ? 'idle' : 'unavailable',
    time: 0,
    duration: duration || 0,
    theater: false,
    captions: false,
    autoplay: false,
    pip: false,
    /** 라이브 방송: 길이·되감기가 없다. */
    live: false,
    /** 사용자가 위치를 옮길 때마다 1씩 는다. DOM 은 이 값이 바뀔 때만 currentTime 을 맞춘다. */
    seeks: 0,
    /** 마지막으로 무시된 이유(디버그용) */
    note: src ? null : 'no_source',
  };

  const listeners = new Set();
  const emit = () => {
    for (const fn of listeners) fn({ ...state });
  };
  const clamp = (t) => Math.min(Math.max(t, 0), state.duration || Infinity);
  /** 사용자가 옮긴 위치. 라이브는 움직이지 않는다. */
  const seek = (t) => {
    if (state.live) return state.time;
    state.time = clamp(t);
    state.seeks += 1;
    emit();
    return state.time;
  };

  return {
    get state() {
      return { ...state };
    },
    subscribe(fn) {
      listeners.add(fn);
      fn({ ...state });
      return () => listeners.delete(fn);
    },

    /** 재생/정지 토글. 소스가 없으면 아무 일도 하지 않고 note 를 남긴다. */
    togglePlay() {
      if (state.play === 'unavailable') {
        state.note = 'no_source';
        emit();
        return state.play;
      }
      state.play = state.play === 'playing' ? 'paused' : 'playing';
      state.note = null;
      emit();
      return state.play;
    },

    /** 초 단위 이동. */
    seekDelta(delta) {
      return seek(state.time + delta);
    },

    /** 절대 위치. */
    seekTo(t) {
      return seek(t);
    },

    /** 프레임 이동(±1). */
    frame(delta) {
      return seek(state.time + delta * FRAME_STEP);
    },

    /**
     * 실제 미디어의 현재 위치를 받아 적는다. **이동이 아니다** — 길이로 자르지도 않는다.
     * (예전에는 seekTo 로 받아 적어, 잘못된 6초 길이로 라이브가 되감겼다.)
     */
    syncTime(t) {
      if (!Number.isFinite(t) || t < 0) return state.time;
      state.time = t;
      emit();
      return state.time;
    },

    /** 실제 미디어의 재생/정지를 받아 적는다. */
    syncPlaying(on) {
      const next = on ? 'playing' : 'paused';
      if (state.play === 'unavailable' || state.play === next) return state.play;
      if (!on && state.play === 'idle') return state.play;
      state.play = next;
      emit();
      return state.play;
    },

    /** 재생목록을 읽고 나서 라이브 여부를 확정한다. */
    setLive(on) {
      if (state.live === Boolean(on)) return state.live;
      state.live = Boolean(on);
      if (state.live) state.duration = 0;
      emit();
      return state.live;
    },

    toggleTheater() {
      state.theater = !state.theater;
      emit();
      return state.theater;
    },

    toggleCaptions() {
      // 자막 트랙이 없으면 켜도 표시할 것이 없다 — 그래도 상태는 사용자 의사대로.
      state.captions = !state.captions;
      emit();
      return state.captions;
    },

    toggleAutoplay() {
      state.autoplay = !state.autoplay;
      emit();
      return state.autoplay;
    },

    /** PiP 는 브라우저 지원 여부와 무관하게 "요청됨" 상태만 관리한다. */
    togglePip() {
      state.pip = !state.pip;
      emit();
      return state.pip;
    },

    /**
     * 카탈로그 교체(실데이터 도착). src 가 생기면 `unavailable` 에서 벗어난다.
     * src 가 없으면 **다시 unavailable 로 되돌린다**(가짜 재생 방지).
     * 라이브(`live: true`)는 이전 영상의 길이를 물려받지 않는다.
     * @param {{src?:string|null, duration?:number, live?:boolean}} next
     */
    load(next = {}) {
      const src = next.src ?? null;
      state.play = src ? 'idle' : 'unavailable';
      state.note = src ? null : 'no_source';
      state.live = Boolean(src && next.live);
      if (state.live) state.duration = 0;
      else if (typeof next.duration === 'number' && Number.isFinite(next.duration) && next.duration > 0) {
        state.duration = next.duration;
      }
      state.time = 0;
      emit();
      return state.play;
    },

    /** 실제 미디어에서 읽은 duration 을 반영한다(재생 상태는 건드리지 않는다). */
    setDuration(d) {
      if (state.live || typeof d !== 'number' || !Number.isFinite(d) || d <= 0) return state.duration;
      state.duration = d;
      if (state.time > d) state.time = d;
      emit();
      return state.duration;
    },

    /** 시간 진행 시뮬레이션(테스트·데모). 실제 `<video>` 는 timeupdate 로 대체. */
    tick(sec) {
      if (state.play !== 'playing') return state.time;
      state.time = clamp(state.time + sec);
      emit();
      return state.time;
    },
  };
}
