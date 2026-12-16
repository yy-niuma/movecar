/**
 * 限流。
 *
 * 只用「车主维度每天 20 次」一条闸是不够的：额度挂在车主 token 上，
 * 一个人反复刷新就能把车主当天额度打光，之后真需要挪车的人也发不出去。
 * 所以这里是三道闸：
 *   1. 请求方 IP → 对同一位车主的冷却时间（默认 5 分钟）
 *   2. 请求方 IP → 每小时总发送上限（防跨车主扫射）
 *   3. 车主维度 → 每天 20 次（防总骚扰）
 * 另外注册接口单独一条 IP 每小时上限（注册是写接口，被刷会烧掉当天 KV 写额度）。
 *
 * ⚠️ Cloudflare KV 是最终一致、无原子 increment 的，
 * 所以这是「软限流」：并发极高时可能多放过几条。要硬限流得换成 Durable Object，
 * 代价是每月最少 $5 且破坏「零成本」定位 —— 明确不做，写在这里备案。
 *
 * 被挡掉的请求只读不写：check* 在写之前就返回，攻击者无法靠刷接口烧 KV 写额度。
 */

/** 取请求方 IP。CF-Connecting-IP 不可伪造；XFF 只能取最后一跳。 */
export function clientIp(request) {
  const direct = request.headers.get('CF-Connecting-IP');
  if (direct && direct.trim()) return direct.trim();
  // X-Forwarded-For 形如「客户端自己写的, 真实客户端, 边缘」：第一段是攻击者可控的
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) {
    const parts = xff
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return '0.0.0.0';
}

/** 日 / 小时分桶按配置时区算（默认 UTC+8）—— 用 UTC 的话国内用户是早上 8 点重置额度。 */
function shifted(nowMs, offsetHours) {
  return new Date(nowMs + offsetHours * 3600 * 1000).toISOString();
}

export function dayKey(nowMs, offsetHours = 8) {
  return shifted(nowMs, offsetHours).slice(0, 10);
}

export function hourKey(nowMs, offsetHours = 8) {
  return shifted(nowMs, offsetHours).slice(0, 13);
}

/** 当前「天」的起点毫秒（配置时区的零点）。 */
export function dayStartMs(nowMs, offsetHours = 8) {
  const offsetMs = offsetHours * 3600 * 1000;
  return Math.floor((nowMs + offsetMs) / 86_400_000) * 86_400_000 - offsetMs;
}

/**
 * 检查是否允许发送。返回 { allowed, reason, retryAfterSec }。
 * @param {{ip: string, ownerToken: string, nowMs: number}} args
 */
export async function checkNotifyAllowed(store, cfg, { ip, ownerToken, nowMs }) {
  const tz = cfg.timezoneOffsetHours;
  const cooldownUntil = await store.getCooldownUntil(ip, ownerToken);
  if (cooldownUntil > nowMs) {
    return {
      allowed: false,
      reason: 'requester_cooldown',
      detail: `同一位置已通知过，请 ${Math.ceil((cooldownUntil - nowMs) / 1000)} 秒后再试`,
      retryAfterSec: Math.ceil((cooldownUntil - nowMs) / 1000),
    };
  }

  const hourly = await store.getHourlyCount(ip, hourKey(nowMs, tz));
  if (hourly >= cfg.maxPerHourPerIp) {
    return {
      allowed: false,
      reason: 'ip_hourly_quota',
      detail: `本小时通知次数已达上限（${cfg.maxPerHourPerIp} 次），请稍后再试`,
      retryAfterSec: 300,
    };
  }

  // 当天已送达条数直接从 history 数（每次投递本来就要写 history，省掉 rate: 那个计数键）
  const daily = await store.countDeliveredSince(ownerToken, dayStartMs(nowMs, tz));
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

/**
 * 记账：只写 IP 维度（每小时次数 + 冷却）。车主当天额度不单独记账 ——
 * 由 countDeliveredSince 从 history 里数出来，每次通知少一次 KV 写。
 */
export async function recordNotifyAttempt(store, cfg, { ip, ownerToken, nowMs }) {
  await store.incrHourlyCount(ip, hourKey(nowMs, cfg.timezoneOffsetHours));
  await store.setCooldownUntil(
    ip,
    ownerToken,
    nowMs + cfg.requesterCooldownMs,
    Math.ceil(cfg.requesterCooldownMs / 1000) + 60,
  );
}

/** 注册接口的 IP 每小时上限。 */
export async function checkRegisterAllowed(store, cfg, { ip, nowMs }) {
  const count = await store.getBucketCount('reg', ip, hourKey(nowMs, cfg.timezoneOffsetHours));
  if (count >= cfg.maxRegisterPerHourPerIp) {
    return {
      allowed: false,
      reason: 'register_hourly_quota',
      detail: `本小时注册次数已达上限（${cfg.maxRegisterPerHourPerIp} 次），请稍后再试`,
      retryAfterSec: 600,
    };
  }
  return { allowed: true };
}

export async function recordRegisterAttempt(store, cfg, { ip, nowMs }) {
  await store.incrBucketCount('reg', ip, hourKey(nowMs, cfg.timezoneOffsetHours));
}
