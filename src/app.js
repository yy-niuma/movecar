import { readConfig } from './lib/config.js';
import { json, originAllowed, preflight } from './lib/http.js';
import { KVStore } from './lib/kvstore.js';
import { clientIp } from './lib/ratelimit.js';
import { memLimitAllowed } from './lib/memlimit.js';
import { handleRegister } from './handlers/register.js';
import { handleNotify } from './handlers/notify.js';
import { handleStatus, handleStatusByKey } from './handlers/status.js';
import { handleConfirm, handleReject } from './handlers/confirm.js';
import { handleHistory } from './handlers/history.js';
import { handleOwnerDelete, handleOwnerGet, handleOwnerTest, handleOwnerUpdate } from './handlers/owner.js';
import { handleRequesterNotice } from './handlers/notice.js';
import { handleScan, handleQr } from './handlers/scan.js';

const decode = (s) => decodeURIComponent(s);

/**
 * 读接口的每 isolate 内存限流（零 KV 写）：[路径正则, 桶名, 上限取值]。
 * 扫码 / 状态轮询量最大又是只读接口 —— 用 KV 记数会把免费写额度烧光，所以走内存。
 */
const READ_LIMITS = [
  [/^\/api\/scan\//, 'scan', (cfg) => cfg.maxScanPerHourPerIp],
  [/^\/api\/qr\//, 'qr', (cfg) => cfg.maxScanPerHourPerIp],
  [/^\/api\/history\//, 'history', (cfg) => cfg.maxScanPerHourPerIp],
  [/^\/api\/status\//, 'status', (cfg) => cfg.maxScanPerHourPerIp],
  [/^\/api\/owner\//, 'owner', (cfg) => cfg.maxScanPerHourPerIp],
];

function handleHealth(ctx) {
  return json(
    {
      ok: true,
      version: ctx.cfg.appVersion,
      time: new Date(ctx.nowMs).toISOString(),
    },
    200,
    ctx,
  );
}

/** 路由表：[方法, 路径正则, 处理函数]。顺序即优先级，具体路由放前面。 */
export const ROUTES = [
  ['GET', /^\/api\/health$/, handleHealth],
  ['POST', /^\/api\/register$/, (ctx) => handleRegister(ctx)],
  ['POST', /^\/api\/notify$/, (ctx) => handleNotify(ctx)],
  ['GET', /^\/api\/status\/key\/([^/]+)$/, (ctx, m) => handleStatusByKey(ctx, decode(m[1]))],
  ['GET', /^\/api\/status\/([^/]+)$/, (ctx, m) => handleStatus(ctx, decode(m[1]))],
  ['POST', /^\/api\/confirm\/([^/]+)$/, (ctx, m) => handleConfirm(ctx, decode(m[1]))],
  ['POST', /^\/api\/reject\/([^/]+)$/, (ctx, m) => handleReject(ctx, decode(m[1]))],
  // 扫码者的状态回传（arrived / resolved）：凭据是 pending_id 本身，只在 /api/notify 响应里给出
  ['POST', /^\/api\/notice\/([^/]+)$/, (ctx, m) => handleRequesterNotice(ctx, decode(m[1]))],
  ['POST', /^\/api\/owner\/([^/]+)\/delete$/, (ctx, m) => handleOwnerDelete(ctx, decode(m[1]))],
  // ⚠️ 必须在 POST /api/owner/{token} 之前：那个正则也会吃掉 /test（虽然不匹配 $，
  //    但顺序搞反了将来加无 $ 的写法就会误路由）
  ['POST', /^\/api\/owner\/([^/]+)\/test$/, (ctx, m) => handleOwnerTest(ctx, decode(m[1]))],
  ['GET', /^\/api\/owner\/([^/]+)$/, (ctx, m) => handleOwnerGet(ctx, decode(m[1]))],
  ['POST', /^\/api\/owner\/([^/]+)$/, (ctx, m) => handleOwnerUpdate(ctx, decode(m[1]))],
  ['GET', /^\/api\/history\/([^/]+)$/, (ctx, m) => handleHistory(ctx, decode(m[1]))],
  ['GET', /^\/api\/scan\/([^/]+)$/, (ctx, m) => handleScan(ctx, decode(m[1]))],
  ['GET', /^\/api\/qr\/([^/]+)$/, (ctx, m) => handleQr(ctx, decode(m[1]))],
];

/**
 * 组装应用。所有外部依赖（KV、fetch、时钟）都可注入 —— 测试里用内存 KV + 假 fetch，
 * 不发任何外网请求，也不需要 workerd/miniflare。
 */
export function createApp({ env = {}, fetchImpl = fetch, now = () => Date.now() } = {}) {
  const cfg = readConfig(env);
  let store = null;
  const getStore = () => {
    if (!store) store = new KVStore(env.SCAN_KV);
    return store;
  };

  async function handle(request) {
    const url = new URL(request.url);
    // store 做懒加载：/api/health 与 404 不需要 KV，这样 KV 没绑定时探活仍然能通
    const ctx = {
      env,
      cfg,
      url,
      request,
      nowMs: now(),
      fetchImpl,
      get store() {
        return getStore();
      },
    };

    if (request.method === 'OPTIONS') return preflight(request, cfg);

    const isHealth = url.pathname === '/api/health';

    // 地域门禁（fail-closed）：拿不到 CF-IPCountry 也不放行，缺头部不再当成「放行」。
    // 本地 wrangler dev / 测试用 GEO_GATE=off 显式关掉。
    if (cfg.geoGate && !isHealth) {
      const country = (request.headers.get('CF-IPCountry') || '').toUpperCase();
      if (!cfg.allowedCountries.includes(country)) {
        return json({ detail: '仅限中国地区访问' }, 403, ctx);
      }
    }

    // 跨站「简单请求」防护：浏览器跨站发 application/x-www-form-urlencoded 或 text/plain 的 POST
    // 不触发 preflight，能直接把请求打进写接口、烧掉当天 KV 写额度。所以写接口要求：
    //   带 Content-Type 时必须是 application/json；带 Origin 时必须在白名单里。
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
      if (contentType && !contentType.startsWith('application/json')) {
        return json({ detail: 'Content-Type 必须是 application/json' }, 415, ctx);
      }
      const origin = request.headers.get('Origin');
      if (origin && !originAllowed(origin, request.url, cfg)) {
        return json({ detail: '来源不被允许' }, 403, ctx);
      }
    }

    // 读接口内存限流（best-effort，零 KV 写）
    const limited = READ_LIMITS.find(([re]) => re.test(url.pathname));
    if (
      limited &&
      !memLimitAllowed(limited[1], clientIp(request), {
        limit: limited[2](cfg),
        windowMs: 3600_000,
        nowMs: ctx.nowMs,
      })
    ) {
      return json({ detail: '请求过于频繁，请稍后再试', reason: 'read_rate_limited' }, 429, ctx);
    }

    // 旧短链兼容：/s/c?k=xxx → /confirm?key=xxx
    if (url.pathname === '/s/c' && request.method === 'GET') {
      const key = url.searchParams.get('k');
      if (!key) return json({ detail: '无效链接' }, 400, ctx);
      const base = cfg.confirmBaseUrl || url.origin;
      return Response.redirect(`${base}/confirm?key=${encodeURIComponent(key)}`, 302);
    }

    for (const [method, pattern, handler] of ROUTES) {
      if (request.method !== method) continue;
      const match = pattern.exec(url.pathname);
      if (!match) continue;
      return handler(ctx, match);
    }

    return json({ detail: 'Not Found' }, 404, ctx);
  }

  return { cfg, handle };
}
