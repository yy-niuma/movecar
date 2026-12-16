/** 随机 id 生成（Workers 与 Node 22 都有 crypto.getRandomValues）。 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz0123456789';

function randomString(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/** 车主 token（16 位）—— 二维码/管理页用 */
export function genToken() {
  return randomString(16);
}

/** 扫码 id（8 位）—— 印在车窗上的二维码里，只用来发起通知 */
export function genScanId() {
  return randomString(8);
}

/** 车主确认用的 key（24 位）—— 只出现在推送里的确认链接 */
export function genConfirmKey() {
  return randomString(24);
}
