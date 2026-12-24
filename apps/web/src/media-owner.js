/**
 * src/media-owner.js — `<video>` 하나에 스트림을 붙이는 **유일한** 통로.
 *
 * 왜 필요한가
 *  - 시청 화면·첫 화면 미리보기·추천 패널·IPTV 패널이 각자 `new Hls()` 를 만들어
 *    한 `<video>` 에 hls.js 가 둘 이상 붙었고, 서로의 버퍼를 지우며 재생이 멈췄다.
 *  - 치명적 오류 때 복구가 없어 잠깐 끊긴 방송도 그대로 죽었다.
 *
 * 규칙
 *  - `new Hls()` 는 이 파일에만 있다. 새 스트림을 붙이면 이전 스트림은 먼저 해제된다.
 *  - 네트워크 오류는 1·2·3초 뒤 다시 시도하고, 미디어 오류는 디코더를 되살린다.
 *    그래도 안 되면 `onFail` 로 알린다(조용히 멈추지 않는다).
 *  - 사용자가 고른 채널은 미리보기가 빼앗지 못한다(`OWNER_RANK`).
 *  - 밀려난 스트림의 콜백은 더 이상 불리지 않는다(`onReplaced` 한 번만).
 */

/** 네트워크 오류 재시도 간격. 조각을 다시 받으면 횟수는 0 으로 돌아간다. */
export const RETRY_DELAYS_MS = [1000, 2000, 3000];
/** 이 시간 안에 되풀이된 미디어 오류만 "연속"으로 센다. */
export const MEDIA_RECOVERY_WINDOW_MS = 30_000;
export const MAX_MEDIA_RECOVERIES = 2;
/** 미리보기 채널이 안 나올 때 이어서 시도할 추천 채널 수. */
export const MAX_NEXT_PREVIEWS = 3;

/** 숫자가 큰 쪽이 화면을 가진다. 작은 쪽은 큰 쪽을 밀어내지 못한다. */
export const OWNER_RANK = { catalog: 0, preview: 1, linked: 2, user: 3 };

export const HLS_CONFIG = {
  lowLatencyMode: false,
  maxBufferLength: 30,
  // 기본값(false)이면 라이브 길이가 "지금 받은 구간 끝"(예: 75초)으로 보고된다.
  liveDurationInfinity: true,
};

/** video → { session, rank } */
const owners = new WeakMap();

/** hls.js 는 UMD 전역 빌드다. index.html 이 미리 싣지만, 없으면 한 번 주입한다. */
let loadingHls = null;
export function loadHls() {
  if (globalThis.Hls) return Promise.resolve(globalThis.Hls);
  if (!globalThis.document) return Promise.resolve(null);
  loadingHls ??= new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = '/vendor/hls.min.js';
    s.onload = () => resolve(globalThis.Hls ?? null);
    s.onerror = () => { loadingHls = null; resolve(null); };
    document.head.append(s);
  });
  return loadingHls;
}

/**
 * `<video>` 에 스트림을 붙인다. 이전 스트림은 해제한다.
 *
 * @param {HTMLVideoElement} video
 * @param {string|null} src
 * @param {object} [opts]
 * @param {'catalog'|'preview'|'linked'|'user'} [opts.owner]
 * @param {boolean} [opts.autoplay] 붙인 뒤 재생을 시작한다(음소거)
 * @param {number} [opts.startTimeoutMs] 이 시간 안에 첫 화면이 안 나오면 실패로 본다
 * @param {(live:boolean)=>void} [opts.onLive] 재생목록에서 확인한 라이브 여부
 * @param {()=>void} [opts.onStarted] 첫 화면이 나왔다
 * @param {(reason:string)=>void} [opts.onFail] 복구까지 실패했다
 * @param {()=>void} [opts.onReplaced] 다른 스트림이 화면을 가져갔거나 정지했다
 * @param {()=>any} [opts.getHls] 테스트용
 * @returns {{active:boolean, owner:string, stop:()=>void,
 *            ready:Promise<{ok:boolean, engine?:string, reason?:string}>}}
 */
export function attachStream(video, src, opts = {}) {
  const owner = opts.owner ?? 'catalog';
  const rank = OWNER_RANK[owner] ?? 0;
  const held = owners.get(video);
  if (held && held.rank > rank) return refused(owner, 'owned');

  held?.session?.stop();
  const session = createSession(video, src, owner, opts);
  owners.set(video, { session, rank });
  return session;
}

function refused(owner, reason) {
  return { active: false, owner, stop() {}, ready: Promise.resolve({ ok: false, reason }) };
}

function createSession(video, src, owner, opts) {
  const getHls = opts.getHls ?? loadHls;
  let active = true;
  let hls = null;
  let started = false;
  let retries = 0;
  let recoveries = 0;
  let lastRecovery = -Infinity;
  let manifestReady = false;
  let retryTimer = null;
  let startTimer = null;
  const unlisten = [];

  const listen = (type, fn) => {
    video.addEventListener(type, fn);
    unlisten.push(() => video.removeEventListener(type, fn));
  };
  const play = () => { video.play?.()?.catch?.(() => {}); };

  /** 스트림을 떼고 `<video>` 를 비운다. 두 번 불러도 된다. */
  function release() {
    if (!active) return false;
    active = false;
    clearTimeout(retryTimer);
    clearTimeout(startTimer);
    unlisten.forEach((off) => off());
    hls?.destroy();
    hls = null;
    video.removeAttribute('src');
    video.load?.();
    return true;
  }
  function fail(reason) {
    if (release()) opts.onFail?.(reason);
  }
  function retryNetwork(reason, reload) {
    if (retryTimer) return;
    if (retries >= RETRY_DELAYS_MS.length) { fail(reason); return; }
    const wait = RETRY_DELAYS_MS[retries];
    retries += 1;
    retryTimer = setTimeout(() => { retryTimer = null; reload(); }, wait);
  }

  function attachHls(Hls) {
    hls = new Hls(HLS_CONFIG);
    hls.on(Hls.Events.MANIFEST_PARSED, () => { manifestReady = true; });
    hls.on(Hls.Events.LEVEL_LOADED, (_e, d) => { opts.onLive?.(Boolean(d?.details?.live)); });
    hls.on(Hls.Events.FRAG_BUFFERED, (_e, d) => {
      // 초기화 조각만 받고 본문이 계속 실패하는 방송은 "복구됨"이 아니다.
      if (d?.frag?.sn !== 'initSegment') retries = 0;
    });
    hls.on(Hls.Events.ERROR, (_e, d) => {
      if (!d?.fatal) return;
      const reason = d.details ?? d.type;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
        // 재생목록조차 못 받았으면 startLoad() 로는 다시 받지 않는다 → loadSource().
        retryNetwork(reason, () => (manifestReady ? hls.startLoad() : hls.loadSource(src)));
      } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) {
        recoverMedia(reason);
      } else {
        fail(reason);
      }
    });
    hls.loadSource(src);
    hls.attachMedia(video);
  }

  function recoverMedia(reason) {
    const now = Date.now();
    if (now - lastRecovery > MEDIA_RECOVERY_WINDOW_MS) recoveries = 0;
    if (recoveries >= MAX_MEDIA_RECOVERIES) { fail(reason); return; }
    recoveries += 1;
    lastRecovery = now;
    const wasPlaying = !video.paused; // 복구하면 <video> 가 멈추므로 먼저 적어 둔다
    // 두 번째는 오디오 코덱 표기가 잘못된 방송일 수 있다(hls.js 권장 순서).
    if (recoveries > 1) hls.swapAudioCodec();
    hls.recoverMediaError();
    if (wasPlaying) play();
  }

  function attachNative() {
    const load = () => { video.src = src; if (opts.autoplay) play(); };
    listen('error', () => retryNetwork(`native_${video.error?.code ?? 'error'}`, load));
    listen('loadedmetadata', () => opts.onLive?.(video.duration === Infinity));
    listen('playing', () => { retries = 0; });
    load();
  }

  async function start() {
    if (!src) { release(); return { ok: false, reason: 'no_source' }; }
    const Hls = await getHls();
    if (!active) return { ok: false, reason: 'replaced' };

    const useHls = Boolean(Hls?.isSupported?.());
    if (!useHls && !video.canPlayType?.('application/vnd.apple.mpegurl')) {
      fail('hls_unsupported');
      return { ok: false, reason: 'hls_unsupported' };
    }
    listen('loadeddata', () => {
      if (started) return;
      started = true;
      clearTimeout(startTimer);
      opts.onStarted?.();
    });
    if (opts.startTimeoutMs) {
      startTimer = setTimeout(() => fail('start_timeout'), opts.startTimeoutMs);
    }
    if (opts.autoplay) video.muted = true; // 자동재생 정책: 소리는 사용자가 켠다
    if (useHls) {
      attachHls(Hls);
      if (opts.autoplay) play();
    } else {
      attachNative();
    }
    return { ok: true, engine: useHls ? 'hls.js' : 'native' };
  }

  return {
    get active() { return active; },
    owner,
    stop() { if (release()) opts.onReplaced?.(); },
    ready: start(),
  };
}

/**
 * 미리보기: 첫 채널이 안 나오면 다음 추천 채널로 넘어간다(최대 `maxNext` 개).
 * 사용자가 다른 채널을 고르면 스트림이 밀려나 `onFail` 이 오지 않으므로 저절로 끝난다.
 *
 * @param {Array} items 추천 채널(순서대로)
 * @param {(ch:any, onFail:(reason:string)=>void)=>void} start
 * @param {{maxNext?:number, onNext?:(from:any,to:any)=>void, onExhausted?:(last:any)=>void}} [opts]
 */
export function startPreview(items, start, { maxNext = MAX_NEXT_PREVIEWS, onNext, onExhausted } = {}) {
  const queue = items.slice(0, 1 + maxNext);
  const tryAt = (i) => {
    start(queue[i], () => {
      if (i + 1 >= queue.length) { onExhausted?.(queue[i]); return; }
      onNext?.(queue[i], queue[i + 1]);
      tryAt(i + 1);
    });
  };
  if (queue.length) tryAt(0);
}
