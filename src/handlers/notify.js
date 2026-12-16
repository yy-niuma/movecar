import { json, readJson } from '../lib/http.js';
import { genConfirmKey } from '../lib/ids.js';
import { validateNotify, SCENARIO_DEFAULT_URGENCY } from '../lib/validate.js';
import { checkNotifyAllowed, clientIp, recordNotifyAttempt } from '../lib/ratelimit.js';
import { deliverNotification } from '../lib/channels.js';
import { locationLine } from '../lib/geocode.js';

/** 二维码里的 scan_id → 车主记录（不把 token 交给扫码者）。 */
async function resolveOwner(ctx, body) {
  const scanId = typeof body?.scan_id === 'string' ? body.scan_id.trim() : '';
  if (scanId) {
    const scan = await ctx.store.getScan(scanId);
    if (!scan || !scan.active) return null;
    return ctx.store.getOwner(scan.owner_token);
  }
  // 兼容旧二维码（里面写的是 ?token=）
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (token) return ctx.store.getOwner(token);
  return null;
}

function confirmLink(ctx, confirmKey) {
  const base = ctx.cfg.confirmBaseUrl || ctx.url.origin;
  // 用 /confirm（不带 .html）：Cloudflare Assets 默认会把 /confirm.html 308 到 /confirm，
  // 直接写最终地址可以省一次跳转。
  return `${base}/confirm?key=${encodeURIComponent(confirmKey)}`;
}

/** 真正投递 + 落库 + 记历史。返回 {ok, status, results}。 */
async function deliver(ctx, { owner, scenario, urgency, message, car_plate, lat, lon, notifId, confirmKey, submittedAt }) {
  const { cfg, store, fetchImpl } = ctx;
  const locationInfo = await locationLine(lat, lon, cfg, fetchImpl, ctx.nowMs);
  const link = confirmLink(ctx, confirmKey);
  const title = `🔔 ${scenario}`;
  const body =
    `${car_plate ? `被挡:${car_plate}\n` : ''}${locationInfo}` +
    `请确认是否能够挪车\n\n确认码: ${confirmKey}\n链接: ${link}`;

  const delivery = await deliverNotification(
    { owner, title, body, urgency, meta: { scenario, car_plate, confirm_url: link } },
    cfg,
    fetchImpl,
  );

  const status = delivery.ok ? 'pending' : 'failed';
  if (!delivery.ok) {
    // 失败明细除了落 KV，还打一行结构化日志：Workers Logs 里能直接搜 deliver_fail，
    // 不用先翻 KV 才能知道是超时还是渠道拒收。
    console.error(
      JSON.stringify({ evt: 'deliver_fail', notif_id: notifId, scenario, results: delivery.results }),
    );
  }
  const record = {
    id: notifId,
    token: owner.token,
    scenario,
    message,
    car_plate,
    urgency,
    status,
    confirmed_key: confirmKey,
    submitted_at: submittedAt,
    confirmed_at: null,
    wait_until: null,
    requester_lat: lat || 0,
    requester_lon: lon || 0,
    success: delivery.ok,
    delivery: delivery.results,
  };
  await store.setNotification(notifId, record, cfg.notifTtlSeconds);
  await store.setNotificationKey(confirmKey, notifId, cfg.notifTtlSeconds);
  await store.appendHistory(owner.token, {
    id: notifId,
    scenario,
    message,
    pushed_at: submittedAt,
    success: delivery.ok ? 1 : 0,
    status,
  });

  return { ok: delivery.ok, status, results: delivery.results };
}

/** 延迟流程：倒计时结束后由前端 POST {pending_id} 触发（GET 保持纯读）。 */
async function releaseDelayed(ctx, pendingId, body) {
  const { cfg, store, nowMs } = ctx;
  const notif = await store.getNotification(pendingId);
  if (!notif) return json({ detail: '通知不存在或已过期' }, 404, ctx);
  if (notif.status !== 'waiting_confirmation') {
    return json({ success: true, status: notif.status, message: '已处理' }, 200, ctx);
  }

  const waitUntilMs = notif.wait_until ? Date.parse(notif.wait_until) : 0;
  if (waitUntilMs && nowMs < waitUntilMs) {
    const remaining = Math.ceil((waitUntilMs - nowMs) / 1000);
    return json(
      { detail: `还需等待 ${remaining} 秒`, remaining_seconds: remaining, retry_after: remaining },
      429,
      ctx,
    );
  }

  const owner = await store.getOwner(notif.token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);

  // 先落「已受理」再投递：并发两个 POST pending_id 时只有一个能进投递（KV 非原子，
  // 但把竞态窗口从「整个投递耗时」压缩到「一次写」）
  await store.setNotification(pendingId, { ...notif, status: 'pending' }, cfg.notifTtlSeconds);

  // 请求方可能在这时补上了定位
  const lat = Number(body?.user_lat ?? 0);
  const lon = Number(body?.user_lon ?? 0);
  const hasLocation = Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0;

  const result = await deliver(ctx, {
    owner,
    scenario: notif.scenario,
    urgency: notif.urgency || SCENARIO_DEFAULT_URGENCY[notif.scenario] || 'low',
    message: notif.message || '',
    car_plate: notif.car_plate || '',
    lat: hasLocation ? lat : notif.requester_lat || 0,
    lon: hasLocation ? lon : notif.requester_lon || 0,
    notifId: notif.id,
    confirmKey: notif.confirmed_key,
    submittedAt: notif.submitted_at || new Date(nowMs).toISOString(),
  });

  return json(
    { success: result.ok, pending_id: notif.id, message: result.ok ? '推送成功' : '推送失败，请稍后重试' },
    200,
    ctx,
  );
}

/**
 * POST /api/notify
 * body: { scan_id | token, scenario, message, urgency, car_plate, user_lat, user_lon } 或 { pending_id }
 */
export async function handleNotify(ctx) {
  const { cfg, store, request, nowMs } = ctx;
  const body = await readJson(request);

  const pendingId = typeof body?.pending_id === 'string' ? body.pending_id.trim() : '';
  if (pendingId) return releaseDelayed(ctx, pendingId, body);

  const validated = validateNotify(body, cfg);
  if (!validated.ok) return json({ detail: validated.error }, 400, ctx);
  const data = validated.value;

  const owner = await resolveOwner(ctx, body);
  if (!owner) return json({ detail: '二维码无效或车主不存在' }, 404, ctx);

  const ip = clientIp(request);
  const gate = await checkNotifyAllowed(store, cfg, { ip, ownerToken: owner.token, nowMs });
  if (!gate.allowed) {
    return json(
      { detail: gate.detail, reason: gate.reason, retry_after: gate.retryAfterSec },
      429,
      ctx,
    );
  }

  const notifId = crypto.randomUUID();
  const confirmKey = genConfirmKey();
  const submittedAt = new Date(nowMs).toISOString();

  // ── 无定位：先等 30 秒（防骚扰） ──
  if (!data.hasLocation) {
    const waitUntilMs = nowMs + cfg.noLocationDelayMs;
    await store.setNotification(
      notifId,
      {
        id: notifId,
        token: owner.token,
        scenario: data.scenario,
        message: data.message,
        car_plate: data.car_plate,
        urgency: data.urgency,
        status: 'waiting_confirmation',
        confirmed_key: confirmKey,
        submitted_at: submittedAt,
        confirmed_at: null,
        wait_until: new Date(waitUntilMs).toISOString(),
        requester_lat: 0,
        requester_lon: 0,
        success: false,
      },
      cfg.notifTtlSeconds,
    );
    await store.setNotificationKey(confirmKey, notifId, cfg.notifTtlSeconds);
    await recordNotifyAttempt(store, cfg, { ip, ownerToken: owner.token, nowMs });

    const seconds = Math.ceil(cfg.noLocationDelayMs / 1000);
    return json(
      {
        success: true,
        pending_id: notifId,
        status: 'waiting_confirmation',
        can_send_at: new Date(waitUntilMs).toISOString(),
        remaining_seconds: seconds,
        message: `提交成功，需等待 ${seconds} 秒后才能发送通知（防止恶意骚扰）`,
      },
      200,
      ctx,
    );
  }

  // ── 有定位：立即推送 ──
  const result = await deliver(ctx, {
    owner,
    scenario: data.scenario,
    urgency: data.urgency,
    message: data.message,
    car_plate: data.car_plate,
    lat: data.user_lat,
    lon: data.user_lon,
    notifId,
    confirmKey,
    submittedAt,
  });
  await recordNotifyAttempt(store, cfg, { ip, ownerToken: owner.token, nowMs });

  return json(
    {
      success: result.ok,
      pending_id: notifId,
      message: result.ok ? '推送成功' : '推送失败，请稍后重试',
    },
    200,
    ctx,
  );
}
