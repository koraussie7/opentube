/**
 * server/src/content-id.js — 원본 바이트의 단일 주소.
 *
 * ⚠️ **알고리즘 정정 (T2 실측)**
 *   T0 스키마는 `blake3:<hex>` 를 적었지만, Node 는 blake3 를 내장하지 않는다
 *   (`crypto.getHashes()` → blake3 false). T0 의 `hashFile()` 은 `createHash('blake3')`
 *   호출이 런타임에 throw 하는 **실행 불가 코드**였다. 테스트가 blake2b512 로 우회해
 *   그 사실을 가렸다.
 *
 *   → **`sha256:` 로 전환한다.** 근거:
 *     1) Node 내장(의존성 0), 어디서나 재현 가능
 *     2) 파일 무결성·다운로드 검증 용도로 충분
 *     3) 브라우저 `crypto.subtle.digest('SHA-256')` 로 **클라이언트에서도 재계산 가능**
 *        → "검증 가능한 매니페스트" 약속을 실제로 지킬 수 있다 (blake3 는 wasm 필요)
 *
 *   형식: `sha256:<64 hex>` — 형식 검증은 `isContentId()` 가 단일 출처.
 *   Arweave/Irys 등 외부 저장 주소는 **만들지 않는다**(v2 결정).
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export const CONTENT_ID_ALGO = 'sha256';
export const CONTENT_ID_PREFIX = `${CONTENT_ID_ALGO}:`;

/** 스트리밍 해시. 영상을 메모리에 올리지 않는다. */
export async function hashFile(path) {
  const h = createHash(CONTENT_ID_ALGO);
  await new Promise((resolve, reject) => {
    createReadStream(path)
      .on('data', (chunk) => h.update(chunk))
      .on('end', resolve)
      .on('error', reject);
  });
  return `${CONTENT_ID_PREFIX}${h.digest('hex')}`;
}

/** 이미 메모리에 있는 바이트용(테스트·소형 파일). */
export function hashBuffer(buf) {
  return `${CONTENT_ID_PREFIX}${createHash(CONTENT_ID_ALGO).update(buf).digest('hex')}`;
}

/** `sha256:<64 hex>` 형식 검증. */
export function isContentId(s) {
  return typeof s === 'string' && /^sha256:[0-9a-f]{64}$/.test(s);
}

/** content_id 에서 hex 부분만. 형식이 아니면 null. */
export function contentIdHex(s) {
  return isContentId(s) ? s.slice(CONTENT_ID_PREFIX.length) : null;
}
