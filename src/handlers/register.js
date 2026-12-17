import { json, readJson } from '../lib/http.js';
import { validateRegister } from '../lib/validate.js';
import { genScanId, genToken } from '../lib/ids.js';
import { checkRegisterAllowed, clientIp, recordRegisterAttempt } from '../lib/ratelimit.js';
import { statsEvent } from '../lib/stats.js';

/**
 * POST /api/register
 *
 * 两条约定：
 *   1. 注册是写接口 —— 先过 IP 每小时上限；被挡的请求只读不写（不烧 KV 写额度）。
 *   2. 车牌不做硬占用：同一车牌允许多位车主各自注册。通知是按各自的 scan_id 找车主的，
 *      车牌不参与鉴权 —— 硬拒既挡不住「占坑」，又会变成「某车牌在不在用」的探测口子。
 *      现在重复注册与首次注册返回完全一样的响应。Bark Key 仍然唯一（它是投递凭据）。
 */
export async function handleRegister(ctx) {
  const { request, cfg, store, nowMs } = ctx;
  const ip = clientIp(request);

  const gate = await checkRegisterAllowed(store, cfg, { ip, nowMs });
  if (!gate.allowed) {
    return json({ detail: gate.detail, reason: gate.reason, retry_after: gate.retryAfterSec }, 429, ctx);
  }

  const body = await readJson(request);

  const validated = validateRegister(body, cfg);
  if (!validated.ok) return json({ detail: validated.error }, 400, ctx);
  const { name, bark_key, webhook_url, plates, mute_enabled, mute_start, mute_end } = validated.value;

  if (bark_key) {
    const dup = await store.getOwnerByBarkKey(bark_key);
    if (dup) return json({ detail: '该 Bark Key 已注册，请使用原有 Token' }, 400, ctx);
  }
  const token = genToken();
  const scanId = genScanId();
  const createdAt = new Date(nowMs).toISOString();

  const owner = {
    token,
    name,
    bark_key,
    webhook_url,
    license_plates: plates,
    scan_id: scanId,
    // 静音时段（夜间免打扰）：注册页不填 → 默认关闭 + 默认窗口 23:00→07:00，
    // 车主之后在管理页 /api/owner/{token} 里打开
    mute_enabled,
    mute_start,
    mute_end,
    created_at: createdAt,
  };

  await store.setOwner(token, owner);
  if (bark_key) await store.setOwnerByBarkKey(bark_key, token);
  await store.setScan(scanId, { scan_id: scanId, owner_token: token, active: true, created_at: createdAt });
  await recordRegisterAttempt(store, cfg, { ip, nowMs });

  const channels = [];
  if (bark_key) channels.push('bark');
  if (webhook_url) channels.push('webhook');
  // 统计（可选绑定）：Analytics Engine 没配就是空操作，不占 KV 写额度
  statsEvent(ctx, 'register', { reason: channels.join('+') });

  return json(
    { token, name, scan_id: scanId, channels, message: '注册成功' },
    200,
    ctx,
  );
}
