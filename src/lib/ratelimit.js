/**
 * 限流。
 *
 * 只用「车主维度每天 20 次」一条闸是不够的：额度挂在车主 token 上，
 * 一个人反复刷新就能把车主当天额度打光，之后真需要挪车的人也发不出去。
 * 所以这里是三道闸：
 *   1. 请求方 IP → 对同一位车主的冷却时间（默认 5 分钟）
 *   2. 请求方 IP → 每小时总发送上限（防跨车主扫射）
 *   3. 车主维度 → 每天 20 次（防总骚扰）
 *
 * ⚠️ Cloudflare KV 是最终一致、无原子 increment 的，
 * 所以这是「软限流」：并发极高时可能多放过几条。要硬限流得换成 Durable Object，
 * 代价是每月最少 $5 且破坏「零成本」定位 —— 明确不做，写在这里备案。
 */

/** 取请求方 IP：Workers 上 CF-Connecting-IP 一定存在。 */
export function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0].trim() ||
    '0.0.0.0'
  );
}

export function dayKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function hourKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 13);
}

/**
 * 检查是否允许发送。返回 { allowed, reason, retryAfterSec }。
 * @param {{ip: string, ownerToken: string, nowMs: number}} args
 */
export async function checkNotifyAllowed(store, cfg, { ip, ownerToken, nowMs }) {
  const cooldownUntil = await store.getCooldownUntil(ip, ownerToken);
  if (cooldownUntil > nowMs) {
    return {
      allowed: false,
      reason: 'requester_cooldown',
      detail: `同一位置已通知过，请 ${Math.ceil((cooldownUntil - nowMs) / 1000)} 秒后再试`,
      retryAfterSec: Math.ceil((cooldownUntil - nowMs) / 1000),
    };
  }

  const hourly = await store.getHourlyCount(ip, hourKey(nowMs));
  if (hourly >= cfg.maxPerHourPerIp) {
    return {
      allowed: false,
      reason: 'ip_hourly_quota',
      detail: `本小时通知次数已达上限（${cfg.maxPerHourPerIp} 次），请稍后再试`,
      retryAfterSec: 300,
    };
  }

  const daily = await store.getDailyCount(ownerToken, dayKey(nowMs));
  if (daily >= cfg.maxPerDay) {
    return {
      allowed: false,
      reason: 'owner_daily_quota',
      detail: `该车主今日通知次数已达上限（${cfg.maxPerDay} 次），请明天再试`,
      retryAfterSec: 3600,
    };
  }

  return { allowed: true };
}

/** 记账：尝试就计入 IP 维度；只有真送达才占车主当天额度。 */
export async function recordNotifyAttempt(store, cfg, { ip, ownerToken, nowMs, delivered }) {
  await store.incrHourlyCount(ip, hourKey(nowMs));
  await store.setCooldownUntil(ip, ownerToken, nowMs + cfg.requesterCooldownMs, Math.ceil(cfg.requesterCooldownMs / 1000) + 60);
  if (delivered) await store.incrDailyCount(ownerToken, dayKey(nowMs));
}
