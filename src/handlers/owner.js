import { json, readJson } from '../lib/http.js';
import { validateOwnerUpdate } from '../lib/validate.js';
import { MUTE_DEFAULT } from '../lib/mute.js';
import { deliverNotification } from '../lib/channels.js';
import { checkTestPushAllowed, clientIp, recordTestPushAttempt } from '../lib/ratelimit.js';
import { statsEvent } from '../lib/stats.js';

/**
 * 车主自助管理：GET / POST /api/owner/{token}，POST /api/owner/{token}/delete
 *
 * 授权模型：**token 就是凭据**（16 位随机，只在注册时下发一次，不在任何页面/二维码里出现）。
 * 所以这三个接口和 /api/history/{token} 一样，不需要额外登录。
 * 返回体里带 bark_key / webhook_url 是有意的 —— 车主得能看到自己的配置才能改；
 * 响应一律 no-store（见 http.js 的 json()），不缓存、不入日志。
 */

/** 给车主自己看的形状（不含内部字段）。 */
function ownerView(owner) {
  return {
    name: owner.name || '',
    bark_key: owner.bark_key || '',
    webhook_url: owner.webhook_url || '',
    license_plates: owner.license_plates || [],
    scan_id: owner.scan_id || '',
    created_at: owner.created_at || '',
    updated_at: owner.updated_at || '',
    channels: [
      ...(owner.bark_key ? ['bark'] : []),
      ...(owner.webhook_url ? ['webhook'] : []),
    ],
    // 静音时段（夜间免打扰）。老车主记录里没有这三个字段 → 关闭 + 默认窗口。
    mute: {
      enabled: Boolean(owner.mute_enabled),
      start: owner.mute_start || MUTE_DEFAULT.start,
      end: owner.mute_end || MUTE_DEFAULT.end,
    },
  };
}

/** GET /api/owner/{token} —— 读自己的配置。 */
export async function handleOwnerGet(ctx, token) {
  const owner = await ctx.store.getOwner(token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);
  return json(ownerView(owner), 200, ctx);
}

/** POST /api/owner/{token} —— 改称呼 / 换 Bark Key / 换 Webhook / 增删车牌（局部更新）。 */
export async function handleOwnerUpdate(ctx, token) {
  const { store, cfg, nowMs } = ctx;
  const owner = await store.getOwner(token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);

  const body = await readJson(ctx.request);
  const validated = validateOwnerUpdate(owner, body, cfg);
  if (!validated.ok) return json({ detail: validated.error }, 400, ctx);
  const { name, bark_key, webhook_url, plates, mute_enabled, mute_start, mute_end } = validated.value;

  // 换了 Bark Key：新 Key 不能是别人的（它是投递凭据），旧索引要删掉
  const oldBark = owner.bark_key || '';
  if (bark_key && bark_key !== oldBark) {
    const taken = await store.getOwnerByBarkKey(bark_key);
    if (taken && taken.token !== token) {
      return json({ detail: '该 Bark Key 已被其他车主绑定' }, 400, ctx);
    }
  }

  const next = {
    ...owner,
    name,
    bark_key,
    webhook_url,
    license_plates: plates,
    mute_enabled,
    mute_start,
    mute_end,
    updated_at: new Date(nowMs).toISOString(),
  };
  await store.setOwner(token, next);
  if (oldBark && oldBark !== bark_key) await store.deleteOwnerByBarkKey(oldBark);
  if (bark_key && bark_key !== oldBark) await store.setOwnerByBarkKey(bark_key, token);

  return json({ ok: true, ...ownerView(next) }, 200, ctx);
}

/**
 * POST /api/owner/{token}/test —— 发一条「测试推送」给车主自己。
 *
 * 为什么需要它：Bark Key 的格式校验（`BARK_KEY_RE`）挡得住乱写的字符串，
 * 但挡不住「格式对、其实填错了 / 换了手机没更新」—— 那种错要等到真被挡车时才暴露，
 * 车主以为配好了，结果一句都收不到。注册完或改完渠道点一下，当场知道通不通。
 *
 * 三条约束：
 *   1. 只吃 IP 每小时限流（`MAX_TEST_PUSH_PER_HOUR_PER_IP`），**不写 history、不占车主当天额度**
 *      —— 这不是「有人来找你」，不该吃掉 20 次的日额度（不然自己测 20 次当天就真没人能通知到你了）。
 *   2. 响应里如实返回每个渠道的结果（车主是调用者，本来就知道自己配了什么）。
 *   3. 不外泄别人的数据：只看 token 对应的那一位车主。
 */
export async function handleOwnerTest(ctx, token) {
  const { store, cfg, nowMs, fetchImpl } = ctx;
  const ip = clientIp(ctx.request);

  const gate = await checkTestPushAllowed(store, cfg, { ip, nowMs });
  if (!gate.allowed) {
    return json({ detail: gate.detail, reason: gate.reason, retry_after: gate.retryAfterSec }, 429, ctx);
  }

  const owner = await store.getOwner(token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);

  await recordTestPushAttempt(store, cfg, { ip, nowMs });
  const delivery = await deliverNotification(
    {
      owner,
      title: '✅ 测试推送 —— 挪车码渠道正常',
      body: '这是一条测试通知：收到它就说明有人扫码找你时，你也能收到消息。\n可以忽略。',
      urgency: 'low',
      meta: { test: true },
    },
    cfg,
    fetchImpl,
  );
  statsEvent(ctx, `test_push_${delivery.ok ? 'ok' : 'fail'}`, { reason: delivery.ok ? '' : 'fail' });

  return json(
    {
      ok: delivery.ok,
      results: delivery.results,
      message: delivery.ok
        ? '测试推送已发出，去手机上看看（没收到就检查 Key 是否填对、Bark 是否允许通知）'
        : '测试推送没发出去：看看下面对应的原因',
    },
    200,
    ctx,
  );
}

/**
 * POST /api/owner/{token}/delete —— 删除我的数据（合规「删除权」）。
 *
 * 必须显式带 { "confirm": true }（防误触 / 防 GET 化后被预取误删）。
 * 会删：owner、owner_bark 索引、scan 二维码记录、history 明细，
 *       以及 history 里还指得到的通知记录与其确认 key 索引。
 * 删不掉的部分如实说明：超过 50 条（history 上限）的更早通知记录按 TTL 自然过期（最多 7 天）。
 */
export async function handleOwnerDelete(ctx, token) {
  const { store } = ctx;
  const owner = await store.getOwner(token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);

  const body = await readJson(ctx.request);
  if (body?.confirm !== true) {
    return json({ detail: '需要 { "confirm": true } 才会删除' }, 400, ctx);
  }

  const history = await store.getHistory(token);
  let purged = 0;
  for (const entry of history.slice(0, 50)) {
    const notif = await store.getNotification(entry.id);
    if (notif?.confirmed_key) await store.deleteNotificationKey(notif.confirmed_key);
    await store.deleteNotification(entry.id);
    purged += 1;
  }

  await store.deleteHistory(token);
  await store.deleteOwner(token);
  if (owner.bark_key) await store.deleteOwnerByBarkKey(owner.bark_key);
  if (owner.scan_id) await store.deleteScan(owner.scan_id);

  return json(
    {
      ok: true,
      purged_notifications: purged,
      deleted: [
        'owner', 'owner_bark', 'scan', 'history', ...(purged ? ['notif+notif_key'] : []),
      ],
      note: '更早的通知记录会按 TTL（最多 7 天）自然过期；二维码扫描将立即失效。',
    },
    200,
    ctx,
  );
}
