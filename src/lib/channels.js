/**
 * 通知渠道抽象。
 *
 * 只做 Bark 就只有 iOS 能收到，Android 车主完全收不到，所以这里是 provider 列表：
 * 车主可以只配 Bark，也可以只配 Webhook（ntfy / 自建机器人 / 企业微信机器人 …，
 * 任何收 JSON POST 的 https 地址都行），或者两者都配（都发，任一成功即算送达）。
 *
 * 两个 provider 都带超时、都不抛异常（返回 {ok, error}），失败只记结果不炸整条请求。
 */
import { SOUNDS } from './validate.js';

export function ownerChannels(owner) {
  const list = [];
  if (owner?.bark_key) list.push({ type: 'bark', key: owner.bark_key });
  if (owner?.webhook_url) list.push({ type: 'webhook', url: owner.webhook_url });
  return list;
}

function timeoutSignal(ms) {
  try {
    return AbortSignal.timeout(ms);
  } catch {
    return undefined;
  }
}

export async function sendBark({ key, title, body, urgency }, cfg, fetchImpl) {
  const { sound } = SOUNDS[urgency] || SOUNDS.default;
  let baseUrl = cfg.barkBaseUrl;
  let deviceKey = key;

  // 兼容整条粘贴：bark_key 里可能存的是 https://api.day.app/xxxx（注册表单允许）
  if (typeof key === 'string' && /^https?:\/\//i.test(key)) {
    try {
      const u = new URL(key);
      baseUrl = u.origin;
      deviceKey = u.pathname.replace(/^\//, '');
    } catch {
      /* 保持原值 */
    }
  }

  const url =
    `${baseUrl}/${deviceKey}/${encodeURIComponent(title)}/${encodeURIComponent(body)}` +
    `?sound=${sound}&group=${encodeURIComponent('挪车提醒')}`;

  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      signal: timeoutSignal(cfg.outboundTimeoutMs),
      headers: { 'User-Agent': 'movecar/1.0' },
    });
    if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
    try {
      const data = await resp.json();
      // Bark 成功返回 {"code":200,...}
      return { ok: data?.code === undefined ? true : data.code === 200 };
    } catch {
      return { ok: true };
    }
  } catch (e) {
    return { ok: false, error: e?.name === 'TimeoutError' ? 'timeout' : e?.message || 'fetch_failed' };
  }
}

export async function sendWebhook({ url, title, body, urgency, meta }, cfg, fetchImpl) {
  try {
    const resp = await fetchImpl(url, {
      method: 'POST',
      signal: timeoutSignal(cfg.outboundTimeoutMs),
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'User-Agent': 'movecar/1.0' },
      body: JSON.stringify({ title, body, urgency, ...meta }),
    });
    return resp.ok ? { ok: true } : { ok: false, error: `HTTP ${resp.status}` };
  } catch (e) {
    return { ok: false, error: e?.name === 'TimeoutError' ? 'timeout' : e?.message || 'fetch_failed' };
  }
}

/**
 * 按车主的渠道配置逐个投递，任一成功即视为送达。
 * @returns {Promise<{ok: boolean, results: Array<{type: string, ok: boolean, error?: string}>}>}
 */
export async function deliverNotification({ owner, title, body, urgency, meta }, cfg, fetchImpl = fetch) {
  const channels = ownerChannels(owner);
  // 渠道并行投递：Bark 与 Webhook 都配时，串行会把两个超时叠起来（最坏 2×8 秒）
  const results = await Promise.all(
    channels.map(async (ch) =>
      ch.type === 'bark'
        ? { type: 'bark', ...(await sendBark({ key: ch.key, title, body, urgency }, cfg, fetchImpl)) }
        : { type: 'webhook', ...(await sendWebhook({ url: ch.url, title, body, urgency, meta }, cfg, fetchImpl)) },
    ),
  );
  if (results.length === 0) return { ok: false, results: [{ type: 'none', ok: false, error: 'no_channel' }] };
  return { ok: results.some((r) => r.ok), results };
}
