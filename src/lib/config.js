/**
 * 运行时配置解析 —— 所有可调参数都从 env 读，不在代码里写死。
 *
 * 约定：README 里列出的每个环境变量都必须在这里有入口 + 明确默认值，
 * 并且有单元测试钉住 —— 避免出现「文档写能配、代码根本不读」的情况。
 */

function intOr(value, fallback, { min = 1, max = 1e9 } = {}) {
  const n = Number.parseInt(value, 10);
  // 上下限都必须判：只有下限的话，`MAX_PER_DAY=999999` 这种手滑会静默生效，
  // 直接把 KV 免费额度（1000 写/天）打爆。越界一律回落默认值。
  if (!Number.isFinite(n) || n < min || n > max) return fallback;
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
  MAX_PER_HOUR_PER_OWNER: 5,
  MAX_REGISTER_PER_HOUR_PER_IP: 5,
  MAX_SCAN_PER_HOUR_PER_IP: 120,
  MAX_TEST_PUSH_PER_HOUR_PER_IP: 10,
  TIMEZONE_OFFSET_HOURS: 8,
  NOTIF_TTL_SECONDS: 7 * 86400,
  CONFIRM_TTL_SECONDS: 86400,
  OUTBOUND_TIMEOUT_MS: 8_000,
  MAX_PLATES: 5,
  ALLOWED_COUNTRIES: ['CN', 'HK', 'MO'],
};

/**
 * 每个数字参数的可接受区间 —— 越界回落默认值（不要让手滑静默生效）。
 * 上限给得宽松但足以挡住「多写一个 0」「写成毫秒」这类错误：
 * 例如超时 30s（Workers 单次出站上限）、时区 -12~+14（真实时区范围）。
 */
export const LIMITS = {
  MAX_PER_DAY: { min: 1, max: 500 },
  NO_LOCATION_DELAY_MS: { min: 1, max: 600_000 },
  REQUESTER_COOLDOWN_MS: { min: 1, max: 24 * 3_600_000 },
  MAX_PER_HOUR_PER_IP: { min: 1, max: 1_000 },
  MAX_PER_HOUR_PER_OWNER: { min: 1, max: 1_000 },
  MAX_REGISTER_PER_HOUR_PER_IP: { min: 1, max: 1_000 },
  MAX_SCAN_PER_HOUR_PER_IP: { min: 1, max: 100_000 },
  MAX_TEST_PUSH_PER_HOUR_PER_IP: { min: 1, max: 1_000 },
  TIMEZONE_OFFSET_HOURS: { min: -12, max: 14 },
  NOTIF_TTL_SECONDS: { min: 60, max: 30 * 86400 },
  CONFIRM_TTL_SECONDS: { min: 60, max: 30 * 86400 },
  OUTBOUND_TIMEOUT_MS: { min: 200, max: 30_000 },
  MAX_PLATES: { min: 1, max: 50 },
};

export function readConfig(env = {}) {
  return {
    // 每位车主每天最多收到几次推送
    maxPerDay: intOr(env.MAX_PER_DAY, DEFAULTS.MAX_PER_DAY, LIMITS.MAX_PER_DAY),
    // 未提供定位时的防骚扰延迟
    noLocationDelayMs: intOr(env.NO_LOCATION_DELAY_MS, DEFAULTS.NO_LOCATION_DELAY_MS, LIMITS.NO_LOCATION_DELAY_MS),
    // 同一个请求方 IP 对同一位车主的冷却时间
    requesterCooldownMs: intOr(env.REQUESTER_COOLDOWN_MS, DEFAULTS.REQUESTER_COOLDOWN_MS, LIMITS.REQUESTER_COOLDOWN_MS),
    // 同一个 IP 每小时的发送上限（防跨车主扫射）
    maxPerHourPerIp: intOr(env.MAX_PER_HOUR_PER_IP, DEFAULTS.MAX_PER_HOUR_PER_IP, LIMITS.MAX_PER_HOUR_PER_IP),
    // 按**车主**维度的小时上限：同一辆车被反复扫（多个 IP / 被整蛊）也拦得住
    maxPerHourPerOwner: intOr(env.MAX_PER_HOUR_PER_OWNER, DEFAULTS.MAX_PER_HOUR_PER_OWNER, LIMITS.MAX_PER_HOUR_PER_OWNER),
    // 注册接口的 IP 每小时上限（写接口，被刷会烧 KV 写额度）
    maxRegisterPerHourPerIp: intOr(env.MAX_REGISTER_PER_HOUR_PER_IP, DEFAULTS.MAX_REGISTER_PER_HOUR_PER_IP, LIMITS.MAX_REGISTER_PER_HOUR_PER_IP),
    // 「发一条测试推送」的 IP 每小时上限（车主自检渠道用；写接口，会外呼一次）
    maxTestPushPerHourPerIp: intOr(env.MAX_TEST_PUSH_PER_HOUR_PER_IP, DEFAULTS.MAX_TEST_PUSH_PER_HOUR_PER_IP, LIMITS.MAX_TEST_PUSH_PER_HOUR_PER_IP),
    // 读接口（扫码 / 状态 / 历史 / 二维码）的每 isolate 内存限流上限
    maxScanPerHourPerIp: intOr(env.MAX_SCAN_PER_HOUR_PER_IP, DEFAULTS.MAX_SCAN_PER_HOUR_PER_IP, LIMITS.MAX_SCAN_PER_HOUR_PER_IP),
    // 日 / 小时额度按此时区切分（默认 UTC+8：国内用户不会在早上 8 点被重置额度）
    timezoneOffsetHours: intOr(env.TIMEZONE_OFFSET_HOURS, DEFAULTS.TIMEZONE_OFFSET_HOURS, LIMITS.TIMEZONE_OFFSET_HOURS),
    // 通知记录在 KV 里的存活时间
    notifTtlSeconds: intOr(env.NOTIF_TTL_SECONDS, DEFAULTS.NOTIF_TTL_SECONDS, LIMITS.NOTIF_TTL_SECONDS),
    confirmTtlSeconds: intOr(env.CONFIRM_TTL_SECONDS, DEFAULTS.CONFIRM_TTL_SECONDS, LIMITS.CONFIRM_TTL_SECONDS),
    outboundTimeoutMs: intOr(env.OUTBOUND_TIMEOUT_MS, DEFAULTS.OUTBOUND_TIMEOUT_MS, LIMITS.OUTBOUND_TIMEOUT_MS),
    maxPlates: intOr(env.MAX_PLATES, DEFAULTS.MAX_PLATES, LIMITS.MAX_PLATES),
    barkBaseUrl: (env.BARK_BASE_URL || 'https://api.day.app').replace(/\/+$/, ''),
    // 确认链接前缀；留空时用请求自身的 origin（同源部署，无需配置）
    confirmBaseUrl: (env.CONFIRM_BASE_URL || '').replace(/\/+$/, ''),
    amapKey: env.AMAP_KEY || '',
    // CORS 默认拒绝，只有显式列出的跨域来源才放行
    allowedOrigins: list(env.ALLOWED_ORIGINS, []),
    allowedCountries: list(env.ALLOWED_COUNTRIES, DEFAULTS.ALLOWED_COUNTRIES).map((c) => c.toUpperCase()),
    // 本地测试 / 联调可以关掉地域门禁
    geoGate: String(env.GEO_GATE ?? 'on').toLowerCase() !== 'off',
    appVersion: env.APP_VERSION || '1.9.0',
  };
}
