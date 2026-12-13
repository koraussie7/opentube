/**
 * server/src/media.js — T2 스토리지 계층.
 *
 * 역할 분리
 *  - 이 모듈은 **파일 시스템만** 안다. DB 는 `videos.js` 가 맡는다.
 *  - 저장 레이아웃(단일 원본 규칙, INVARIANTS #2):
 *
 *      <MEDIA_ROOT>/originals/<videoId>/<원본파일명>      ← 원본 1개. 파생물 아님
 *      <MEDIA_ROOT>/derived/<videoId>/                    ← HLS(init.mp4/seg*.m4s/index.m3u8)
 *      <MEDIA_ROOT>/posters/<videoId>.jpg                 ← 썸네일
 *
 *  - 파생물(HLS)은 언제든 원본에서 다시 만들 수 있다 ⇒ 보관 정책의 "hot" 대상은 원본이다.
 *  - `MEDIA_ROOT` 는 `$OPENTUBE_MEDIA` (기본 ./data/media). 이 경로는 서빙 루트와 분리되지
 *    않도록 라우트에서 **경로 검증**(`safeJoin`)을 반드시 거친다.
 */
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, normalize, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

export const MEDIA_ROOT = resolve(process.env.OPENTUBE_MEDIA || join(process.cwd(), 'data', 'media'));
export const ORIGINALS = join(MEDIA_ROOT, 'originals');
export const DERIVED = join(MEDIA_ROOT, 'derived');
export const POSTERS = join(MEDIA_ROOT, 'posters');

for (const d of [ORIGINALS, DERIVED, POSTERS]) mkdirSync(d, { recursive: true });

/** HLS 세그먼트 길이(초). */
export const HLS_SEGMENT_SECONDS = Number(process.env.OPENTUBE_HLS_SEGMENT || 4);

/**
 * 경로 탈출 방지. `..` 로 root 밖을 가리키면 null.
 * @param {string} root
 * @param {string} rel
 * @returns {string|null}
 */
export function safeJoin(root, rel) {
  if (typeof rel !== 'string' || rel.length === 0 || rel.includes('\0')) return null;
  const abs = resolve(root, normalize(rel));
  const rootAbs = resolve(root);
  if (abs !== rootAbs && !abs.startsWith(rootAbs + sep)) return null;
  return abs;
}

/** videoId 는 경로에 들어가므로 화이트리스트만 허용. */
export function isValidId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

export function originalDir(videoId) {
  if (!isValidId(videoId)) throw new Error(`invalid video id: ${videoId}`);
  const d = join(ORIGINALS, videoId);
  mkdirSync(d, { recursive: true });
  return d;
}

export function derivedDir(videoId) {
  if (!isValidId(videoId)) throw new Error(`invalid video id: ${videoId}`);
  const d = join(DERIVED, videoId);
  mkdirSync(d, { recursive: true });
  return d;
}

export function posterPath(videoId) {
  if (!isValidId(videoId)) throw new Error(`invalid video id: ${videoId}`);
  return join(POSTERS, `${videoId}.jpg`);
}

/**
 * 업로드 스트림을 원본 경로에 저장한다.
 * 파일명은 **원본 basename 만** 남긴다(사용자 경로 주입 차단).
 * @returns {Promise<{file:string, relPath:string, sizeBytes:number, sha256:string}>}
 */
export async function saveOriginal(videoId, filename, stream) {
  const dir = originalDir(videoId);
  const safeName = basename(String(filename || 'upload.bin')).replace(/[^\w.\-]+/g, '_');
  const file = join(dir, safeName);
  const hash = createHash('sha256');
  let size = 0;

  await new Promise((res, rej) => {
    const out = createWriteStream(file);
    stream.on('data', (chunk) => {
      hash.update(chunk);
      size += chunk.length;
    });
    stream.on('error', rej);
    out.on('error', rej);
    out.on('close', res);
    stream.pipe(out);
  });

  return {
    file,
    relPath: `${videoId}/${safeName}`,
    sizeBytes: size,
    sha256: hash.digest('hex'),
  };
}

/** ffmpeg 실행 헬퍼. 실패하면 stderr 를 붙여 throw — 조용한 실패 금지. */
function runFfmpeg(args, { cwd } = {}) {
  return new Promise((res, rej) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { cwd });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', (e) => rej(new Error(`ffmpeg spawn failed: ${e.message}`)));
    p.on('close', (code) => {
      if (code === 0) res();
      else rej(new Error(`ffmpeg exited ${code}: ${err.trim().slice(0, 800)}`));
    });
  });
}

/**
 * 원본 → HLS(fMP4) + 포스터.
 *
 * 실측(ffmpeg 8.1.1)에서 검증한 인자:
 *   -hls_segment_type fmp4 + -hls_fmp4_init_filename init.mp4
 *   → init.mp4 + seg0.m4s + index.m3u8 이 생성된다.
 */
export async function transcodeToHls(videoId, sourceFile) {
  const out = derivedDir(videoId);
  for (const f of readdirSync(out)) unlinkSync(join(out, f));

  await runFfmpeg([
    '-i', sourceFile,
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-movflags', '+faststart',
    '-f', 'hls',
    '-hls_time', String(HLS_SEGMENT_SECONDS),
    '-hls_playlist_type', 'vod',
    '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', 'init.mp4',
    '-hls_segment_filename', 'seg%d.m4s',
    'index.m3u8',
  ], { cwd: out });

  // 포스터: 1초 지점 프레임. 실패해도 파이프라인을 죽이지 않지만 **호출측이 알아야** 하므로 boolean 반환.
  const poster = posterPath(videoId);
  let posterOk = true;
  try {
    await runFfmpeg(['-ss', '1', '-i', sourceFile, '-frames:v', '1', '-vf', 'scale=640:-2', poster]);
  } catch {
    posterOk = false;
  }

  return { ...listDerived(videoId), posterOk, posterPath: posterOk ? poster : null };
}

/** HLS 디렉터리의 파일을 분류·해시한다(매니페스트 실체). */
export function listDerived(videoId) {
  const dir = derivedDir(videoId);
  const files = readdirSync(dir).sort();
  const segments = [];
  for (const name of files) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (!st.isFile()) continue;
    const kind = name.endsWith('.m3u8') ? 'playlist' : name === 'init.mp4' ? 'init' : 'segment';
    segments.push({
      path: name,
      kind,
      bytes: st.size,
      sha256: sha256Sync(abs),
    });
  }
  return { dir, segments, playlist: join(dir, 'index.m3u8') };
}

/**
 * 소형 파일용 동기 해시(HLS 세그먼트·플레이리스트).
 * ffmpeg 가 만든 세그먼트는 수 MB 이므로 동기 읽기가 허용된다.
 * 원본(수 GB)은 `hashFile()`(스트리밍)을 쓴다 — 여기 오면 메모리를 먹는다.
 */
function sha256Sync(path) {
  const st = statSync(path);
  if (st.size > 64 * 1024 * 1024) {
    throw new Error(`sha256Sync: ${path} is ${st.size} bytes; use streaming hash`);
  }
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** 원본 파일 경로 복원(단일 원본 규칙). */
export function findOriginal(videoId) {
  const dir = safeJoin(ORIGINALS, videoId);
  if (!dir || !existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile());
  if (files.length !== 1) {
    // 0개 = 없음, 2개 이상 = 규칙 위반. 둘 다 호출측이 알아야 한다.
    return { path: null, count: files.length, dir };
  }
  return { path: join(dir, files[0]), count: 1, dir };
}

/** 매니페스트: 원본 해시 + 파생물 해시 목록(외부 검증용). */
export function buildManifest(video) {
  const original = findOriginal(video.id);
  const derived = existsSync(join(DERIVED, video.id)) ? listDerived(video.id) : { segments: [] };
  return {
    id: video.id,
    content_id: video.content_id,
    size_bytes: video.size_bytes ?? null,
    mime: video.mime ?? null,
    original: original?.path
      ? { name: basename(original.path), bytes: statSync(original.path).size, sha256: video.content_id.slice('sha256:'.length) }
      : null,
    derived: derived.segments.map((s) => ({ path: s.path, kind: s.kind, bytes: s.bytes, sha256: s.sha256 })),
  };
}
