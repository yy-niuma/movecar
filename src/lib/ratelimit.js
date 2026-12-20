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

export function hourKey(nowMs, offsetHours = 8) {
  return shifted(nowMs, offsetHours).slice(0, 13);
}

/** 当前「天」的起点毫秒（配置时区的零点）。 */
export function dayStartMs(nowMs, offsetHours = 8) {
  const offsetMs = offsetHours * 3600 * 1000;
  return Math.floor((nowMs + offsetMs) / 86_400_000) * 86_400_000 - offsetMs;
}

/** 冷却表裁剪：丢掉已过期的，只留最晚的 50 条（限制记录大小，别让 rl:ip 无限长）。 */
function pruneCooldowns(cd, nowMs) {
  const alive = Object.entries(cd || {}).filter(([, until]) => Number(until) > nowMs);
  alive.sort((a, b) => Number(b[1]) - Number(a[1]));
  return Object.fromEntries(alive.slice(0, 50));
}

/**
 * 检查是否允许发送。返回 { allowed, reason, retryAfterSec }。
 * 次数与冷却都在这一个 `rl:ip:<ip>` 记录里（一次通知只写一个键）。
 * @param {{ip: string, ownerToken: string, nowMs: number}} args
 */
export async function checkNotifyAllowed(store, cfg, { ip, ownerToken, nowMs }) {
  const tz = cfg.timezoneOffsetHours;
  const rec = await store.getIpRate(ip);

  const until = Number(rec.cd[ownerToken] || 0);
  if (until > nowMs) {
    const sec = Math.ceil((until - nowMs) / 1000);
    return {
      allowed: false,
      reason: 'requester_cooldown',
      // ⚠️ 冷却键是「同一个 IP（人）×同一位车主」，不是地理位置。
      // 旧文案把这件事说成「同一位置」⇒ 扫码的人以为是定位出了问题（实测反馈），
      // 现在直接讲清是「您刚刚已通知过这位车主」。
      detail: `您刚刚已通知过这位车主，请 ${sec} 秒后再试`,
      retryAfterSec: sec,
    };
  }

  // 换小时了，上个小时的计数不算
  const hourly = rec.h === hourKey(nowMs, tz) ? rec.n : 0;
  if (hourly >= cfg.maxPerHourPerIp) {
    return {
      allowed: false,
      reason: 'ip_hourly_quota',
      detail: `本小时通知次数已达上限（${cfg.maxPerHourPerIp} 次），请稍后再试`,
      retryAfterSec: 300,
    };
  }

  // ④ 车主维度的小时上限：所有闸都是按 IP 算的，同一辆车换个 IP 就能再来一轮。
  //    商场里十个人各扫一次、或者有人换着 IP 折腾车主，只有这条拦得住。
  //    条数同样从 history 里数（已送达 = success:1），不多写一个计数键。
  const hourlyForOwner = await store.countDeliveredSince(ownerToken, nowMs - 3600_000);
  if (hourlyForOwner >= cfg.maxPerHourPerOwner) {
    return {
      allowed: false,
      reason: 'owner_hourly_quota',
      detail: `这位车主本小时已被通知 ${hourlyForOwner} 次（上限 ${cfg.maxPerHourPerOwner} 次），请稍后再试`,
      retryAfterSec: 1800,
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
 * 记账：小时计数 + 对这位车主的冷却，一起写进 `rl:ip:<ip>`（1 次 KV 写）。
 * 车主当天额度不单独记账 —— 由 countDeliveredSince 从 history 里数出来。
 */
export async function recordNotifyAttempt(store, cfg, { ip, ownerToken, nowMs }) {
  const h = hourKey(nowMs, cfg.timezoneOffsetHours);
  const rec = await store.getIpRate(ip);
  const cd = pruneCooldowns(rec.cd, nowMs);
  cd[ownerToken] = nowMs + cfg.requesterCooldownMs;
  await store.setIpRate(ip, { h, n: (rec.h === h ? rec.n : 0) + 1, cd });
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

/**
 * 「发一条测试推送」的 IP 每小时上限（车主自检渠道）。
 * 这是会外呼的写接口 —— 不限的话就能拿它当免费的推送喇叭刷。
 */
export async function checkTestPushAllowed(store, cfg, { ip, nowMs }) {
  const count = await store.getBucketCount('test', ip, hourKey(nowMs, cfg.timezoneOffsetHours));
  if (count >= cfg.maxTestPushPerHourPerIp) {
    return {
      allowed: false,
      reason: 'test_push_hourly_quota',
      detail: `本小时测试推送次数已达上限（${cfg.maxTestPushPerHourPerIp} 次），请稍后再试`,
      retryAfterSec: 600,
    };
  }
  return { allowed: true };
}

export async function recordTestPushAttempt(store, cfg, { ip, nowMs }) {
  await store.incrBucketCount('test', ip, hourKey(nowMs, cfg.timezoneOffsetHours));
}
