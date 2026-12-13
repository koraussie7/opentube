/**
 * server/src/content-id.js — 원본 바이트의 단일 주소.
 *
 * 규칙: `content_id = 'blake3:' || <hex>`
 *  - 스트리밍으로 계산한다(영상을 메모리에 올리지 않는다).
 *  - Arweave/Irys 등 외부 저장 주소는 **만들지 않는다**(v2 결정).
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export const CONTENT_ID_PREFIX = 'blake3:';

/**
 * Node 의 기본 crypto 는 blake2b512 만 제공한다(blake3 미내장).
 * 따라서 알고리즘 이름을 명시적으로 받아, 호출측이 `blake3` 를 선택할 수 있게 한다.
 * blake3 패키지가 없으면 **blake2b512 로 조용히 대체하지 않고 실패**한다
 * — 해시 알고리즘이 몰래 바뀌면 content_id 가 무의미해지기 때문이다.
 */
export async function hashFile(path, { algo = 'blake3' } = {}) {
  const h = createHash(algo);
  await new Promise((resolve, reject) => {
    createReadStream(path)
      .on('data', (chunk) => h.update(chunk))
      .on('end', resolve)
      .on('error', reject);
  });
  return `${CONTENT_ID_PREFIX}${h.digest('hex')}`;
}

/** 이미 계산된 버퍼용(테스트·소형 파일). */
export function hashBuffer(buf, { algo = 'blake3' } = {}) {
  return `${CONTENT_ID_PREFIX}${createHash(algo).update(buf).digest('hex')}`;
}

/** `blake3:<hex>` 형식 검증. */
export function isContentId(s) {
  return typeof s === 'string' && /^blake3:[0-9a-f]{64,128}$/.test(s);
}
