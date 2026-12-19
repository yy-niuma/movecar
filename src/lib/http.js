/** HTTP 响应与 CORS 处理。 */

/** 判断某个 Origin 是否被允许（同源永远允许；跨域必须在 ALLOWED_ORIGINS 里）。 */
export function originAllowed(origin, requestUrl, cfg) {
  if (!origin) return false;
  try {
    if (new URL(origin).origin === new URL(requestUrl).origin) return true;
  } catch {
    return false;
  }
  return cfg.allowedOrigins.includes(origin);
}

/** 构造 CORS 头（同源不需要，跨域命中白名单才加）。 */
export function corsHeaders(request, cfg) {
  const origin = request.headers.get('Origin');
  if (!origin) return {};
  if (!originAllowed(origin, request.url, cfg)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

/** JSON 响应。所有 API 都走这里，保证 no-store + 一致的 CORS 策略。 */
export function json(data, status, { request, cfg } = {}) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    // 浏览器不许猜类型（_headers 只作用于静态资源，API 响应得自己带）
    'X-Content-Type-Options': 'nosniff',
    // 同理：_headers 的 Referrer-Policy 也只作用于静态资源。车主自助管理页的地址带
    // ?token=…，万一被外部页面引用/点击，别让 token 顺着 Referer 出去。
    'Referrer-Policy': 'no-referrer',
    ...(request && cfg ? corsHeaders(request, cfg) : {}),
  };
  // 429 带 Retry-After：客户端与中间层不用去猜多久后能重试
  const retryAfter = status === 429 ? Math.ceil(Number(data?.retry_after)) : 0;
  if (retryAfter > 0) headers['Retry-After'] = String(retryAfter);
  return new Response(JSON.stringify(data), { status, headers });
}

export function preflight(request, cfg) {
  return new Response(null, { status: 204, headers: corsHeaders(request, cfg) });
}

/** 读 JSON body：非 JSON / 超过 8KB 一律当空对象（不抛异常）。 */
export async function readJson(request) {
  let text = '';
  try {
    text = await request.text();
  } catch {
    return {};
  }
  if (!text || text.length > 8192) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
