/**
 * 每 isolate 的内存限流（固定窗口）。
 *
 * 为什么读接口不用 KV 记数：扫码 / 二维码 / 历史 / 状态这些读接口的调用量远大于通知，
 * 每次都在 KV 上写一次会把免费额度（1000 次写/天）烧光 —— 所以这一层零 KV 写。
 * 代价是每个 isolate 各算各的、冷启动清零，属于 best-effort 兜底（防脚本刷与手滑刷新）。
 * 真正需要记账的写接口（notify / register）走 KV 计数，见 ratelimit.js。
 *
 * ⚠️ 状态必须在模块作用域：entry 每个请求都会 `createApp()`，挂在 app 实例上的计数
 * 等于没限流。
 */
const buckets = new Map(); // `${bucket}:${ip}` → { windowStart, count }
const MAX_BUCKETS = 10_000; // 防攻击者用海量 IP 把 isolate 内存撑满

export function memLimitAllowed(bucket, ip, { limit, windowMs, nowMs }) {
  if (!limit || limit <= 0) return true;
  // 防攻击者用海量 IP 把 isolate 内存撑满：满了整体清空再记账。
  // ⚠️ 顺序必须是「先清空、再取记录」—— 之前把 clear 写在 get 之后，于是
  // 刚被清空的桶还拿陈旧的 entry 判 count >= limit，白白多拒一次请求。
  if (buckets.size > MAX_BUCKETS) buckets.clear();
  const key = `${bucket}:${ip}`;
  const entry = buckets.get(key);

  if (!entry || nowMs - entry.windowStart >= windowMs) {
    buckets.set(key, { windowStart: nowMs, count: 1 });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

/** 测试用：清空所有计数桶（生产不需要）。 */
export function resetMemLimits() {
  buckets.clear();
}
