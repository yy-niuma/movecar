/**
 * 事件统计（可选）：写 Cloudflare Analytics Engine，**不占 KV 写额度**。
 *
 * 为什么不用 KV 计数：KV 免费额度 1000 写/天，一个计数键就是一次写，
 * 统计比业务还费额度。Analytics Engine 免费额度是独立的（每天 10 万数据点），
 * 写进去之后用 SQL API 查「通知量 / 确认率 / 失败原因分布」。
 *
 * 绑定是可选的：env.STATS 没配（本地 dev、还没开通的部署）就静默跳过，
 * 绝不让统计把业务搞挂 —— 所以这里所有异常都吞掉，只返回 false。
 *
 * 数据结构（在 wrangler.jsonc 里绑定，dataset 名 movecar_stats）：
 *   blobs[0]  = 事件名：register | notify_ok | notify_fail | notify_muted | nudge_ok | nudge_fail | confirm | reject
 *   blobs[1]  = 场景（小区 / 路边 / …），没有就空串
 *   blobs[2]  = 原因码或渠道（timeout / http_500 / bark+webhook / …），没有就空串
 *   doubles[0] = 1（方便 SQL 里 SUM(double1) 计数）
 *   indexes[0] = 事件名（拿来当索引，SQL 里按事件过滤快）
 */

export const STATS_EVENTS = [
  'register',
  'notify_ok',
  'notify_fail',
  'notify_muted',
  'nudge_ok',
  'nudge_fail',
  'confirm',
  'reject',
];

/**
 * 写一个事件点。返回是否真的写了（没绑定 / 写失败都返回 false，不抛异常）。
 * @param {{env?: object}} ctx
 */
export function statsEvent(ctx, event, { scenario = '', reason = '' } = {}) {
  const ds = ctx && ctx.env ? ctx.env.STATS : null;
  if (!ds || typeof ds.writeDataPoint !== 'function') return false;
  try {
    ds.writeDataPoint({
      blobs: [String(event), String(scenario || ''), String(reason || '')],
      doubles: [1],
      indexes: [String(event)],
    });
    return true;
  } catch {
    return false;
  }
}

/** 把投递结果压成一个原因码（和 status.js 里给扫码者看的口径保持一致）。 */
export function deliveryReasonCode(results) {
  const list = Array.isArray(results) ? results : [];
  const failed = list.find((r) => !r.ok);
  if (!failed) return '';
  const err = String(failed.error || '');
  if (err === 'no_channel') return 'no_channel';
  if (err === 'timeout') return 'timeout';
  const m = /^HTTP (\d{3})$/.exec(err);
  if (m) return `http_${m[1]}`;
  return 'failed';
}
