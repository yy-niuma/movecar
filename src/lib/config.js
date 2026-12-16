/**
 * 运行时配置解析 —— 所有可调参数都从 env 读，不在代码里写死。
 *
 * 约定：README 里列出的每个环境变量都必须在这里有入口 + 明确默认值，
 * 并且有单元测试钉住 —— 避免出现「文档写能配、代码根本不读」的情况。
 */

function intOr(value, fallback, { min = 1 } = {}) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < min) return fallback;
  return n;
}

function list(value, fallback) {
  const raw = (value ?? '').trim();
  if (!raw) return fallback;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const DEFAULTS = {
  MAX_PER_DAY: 20,
  NO_LOCATION_DELAY_MS: 30_000,
  REQUESTER_COOLDOWN_MS: 5 * 60_000,
  MAX_PER_HOUR_PER_IP: 20,
  NOTIF_TTL_SECONDS: 7 * 86400,
  CONFIRM_TTL_SECONDS: 86400,
  OUTBOUND_TIMEOUT_MS: 8_000,
  MAX_PLATES: 5,
  ALLOWED_COUNTRIES: ['CN', 'HK', 'MO', 'TW'],
};

export function readConfig(env = {}) {
  return {
    // 每位车主每天最多收到几次推送
    maxPerDay: intOr(env.MAX_PER_DAY, DEFAULTS.MAX_PER_DAY),
    // 未提供定位时的防骚扰延迟
    noLocationDelayMs: intOr(env.NO_LOCATION_DELAY_MS, DEFAULTS.NO_LOCATION_DELAY_MS),
    // 同一个请求方 IP 对同一位车主的冷却时间
    requesterCooldownMs: intOr(env.REQUESTER_COOLDOWN_MS, DEFAULTS.REQUESTER_COOLDOWN_MS),
    // 同一个 IP 每小时的发送上限（防跨车主扫射）
    maxPerHourPerIp: intOr(env.MAX_PER_HOUR_PER_IP, DEFAULTS.MAX_PER_HOUR_PER_IP),
    // 通知记录在 KV 里的存活时间
    notifTtlSeconds: intOr(env.NOTIF_TTL_SECONDS, DEFAULTS.NOTIF_TTL_SECONDS, { min: 60 }),
    confirmTtlSeconds: intOr(env.CONFIRM_TTL_SECONDS, DEFAULTS.CONFIRM_TTL_SECONDS, { min: 60 }),
    outboundTimeoutMs: intOr(env.OUTBOUND_TIMEOUT_MS, DEFAULTS.OUTBOUND_TIMEOUT_MS, { min: 200 }),
    maxPlates: intOr(env.MAX_PLATES, DEFAULTS.MAX_PLATES),
    barkBaseUrl: (env.BARK_BASE_URL || 'https://api.day.app').replace(/\/+$/, ''),
    // 确认链接前缀；留空时用请求自身的 origin（同源部署，无需配置）
    confirmBaseUrl: (env.CONFIRM_BASE_URL || '').replace(/\/+$/, ''),
    amapKey: env.AMAP_KEY || '',
    // CORS 默认拒绝，只有显式列出的跨域来源才放行
    allowedOrigins: list(env.ALLOWED_ORIGINS, []),
    allowedCountries: list(env.ALLOWED_COUNTRIES, DEFAULTS.ALLOWED_COUNTRIES).map((c) => c.toUpperCase()),
    // 本地测试 / 联调可以关掉地域门禁
    geoGate: String(env.GEO_GATE ?? 'on').toLowerCase() !== 'off',
    appVersion: env.APP_VERSION || '1.0.0',
  };
}
