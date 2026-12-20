import { json, readJson } from '../lib/http.js';
import { genConfirmKey } from '../lib/ids.js';
import { validateNotify, SCENARIO_DEFAULT_URGENCY } from '../lib/validate.js';
import { checkNotifyAllowed, clientIp, recordNotifyAttempt } from '../lib/ratelimit.js';
import { deliverNotification } from '../lib/channels.js';
import { locationLine } from '../lib/geocode.js';
import { deliveryReasonCode, statsEvent } from '../lib/stats.js';
import { muteConfigOf, inMuteWindow, muteEndMs, formatHm } from '../lib/mute.js';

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

/** 车主拒绝后，扫码的人最多还能再催几次（1 = 只能再来一次）。 */
const MAX_NUDGES = 1;

/**
 * 静音时段里被挡下的响应。
 *
 * 关键设计：**不是硬拒**。返回体告诉扫码者「车主开了夜间免打扰、几点结束」，
 * 并且 `can_preempt: true` —— 前端会挂一个「仍然立即通知」按钮，带 `preempt: true`
 * 再发一次就立刻推。既挡住半夜的琐事打扰，又不会把真被堵住的人堵死。
 */
function mutedResponse(ctx, mute, nowMs) {
  const until = muteEndMs(nowMs, mute, ctx.cfg.timezoneOffsetHours);
  const start = formatHm(mute.start);
  const end = formatHm(mute.end);
  return json(
    {
      success: false,
      muted: true,
      can_preempt: true,
      mute_start: start,
      mute_end: end,
      mute_until: new Date(until).toISOString(),
      message: `车主已开启夜间免打扰（${start}–${end}），本次没有推送。如果确实急着挪车，请点「仍然立即通知」。`,
    },
    200,
    ctx,
  );
}

/**
 * 紧急度徽标：三档在推送标题上就要能一眼分清。
 * 原来三档只体现在 Bark 的 sound 上，通知标题和正文一模一样 —— 手机静音或在通知中心里看时毫无区别。
 */
const URGENCY_MARK = { critical: '🔴紧急 ', high: '🟠重要 ', warning: '🔵轻微 ' };

/** 真正投递 + 落库 + 记历史。返回 {ok, status, results}。 */
async function deliver(ctx, { owner, scenario, urgency, message, car_plate, lat, lon, notifId, confirmKey, submittedAt, nudgeCount = 0, isNudge = false, preempt = false }) {
  const { cfg, store, fetchImpl } = ctx;
  const locationInfo = await locationLine(lat, lon, cfg, fetchImpl, ctx.nowMs);
  const link = confirmLink(ctx, confirmKey);
  // 越过夜间免打扰的紧急通知：标题前缀换掉，车主一眼能分出来（这是什么、为什么会响）
  const title = `${preempt ? '🌙⚠️ ' : ''}${URGENCY_MARK[urgency] || ''}🔔 ${scenario}${
    isNudge ? '（再次提醒）' : ''
  }${preempt ? '（越过免打扰）' : ''}`;
  const body =
    `${car_plate ? `被挡:${car_plate}\n` : ''}${locationInfo}` +
    `请确认是否能够挪车\n\n确认码: ${confirmKey}\n链接: ${link}`;

  const delivery = await deliverNotification(
    { owner, title, body, urgency, meta: { scenario, car_plate, confirm_url: link } },
    cfg,
    fetchImpl,
  );

  const status = delivery.ok ? 'pending' : 'failed';
  statsEvent(ctx, `${isNudge ? 'nudge' : 'notify'}_${delivery.ok ? 'ok' : 'fail'}`, {
    scenario,
    reason: delivery.ok ? '' : deliveryReasonCode(delivery.results),
  });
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
    nudge_count: nudgeCount,
    preempt: Boolean(preempt),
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

  // 车主已经点过「暂时不便」→ 允许扫码的人**再提醒一次**（每条通知最多一次，照样吃 IP 冷却）
  const isNudge = notif.status === 'rejected';
  if (isNudge) {
    if (Number(notif.nudge_count || 0) >= MAX_NUDGES) {
      return json(
        { detail: '车主已回复暂时不便，也已经再提醒过一次，请不要再反复打扰', reason: 'nudge_limit' },
        429,
        ctx,
      );
    }
  } else if (notif.status !== 'waiting_confirmation') {
    return json({ success: true, status: notif.status, message: '已处理' }, 200, ctx);
  }

  // 静默期只约束原流程；「再提醒」是车主已经知情之后的再次触达，立刻发
  const waitUntilMs = notif.wait_until ? Date.parse(notif.wait_until) : 0;
  if (!isNudge && waitUntilMs && nowMs < waitUntilMs) {
    const remaining = Math.ceil((waitUntilMs - nowMs) / 1000);
    return json(
      { detail: `还需等待 ${remaining} 秒`, remaining_seconds: remaining, retry_after: remaining },
      429,
      ctx,
    );
  }

  const owner = await store.getOwner(notif.token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);

  // 静音时段同样管住「30 秒延迟后自动发送」与「再提醒」—— 否则延迟一过就穿过去了。
  // preempt 认两处：这次请求体带的，或者这条通知当初进静默期时就带着的（扫码者点了「仍然立即通知」）
  const preempt = body?.preempt === true || notif.preempt === true;
  const mute = muteConfigOf(owner);
  if (!preempt && inMuteWindow(nowMs, mute, cfg.timezoneOffsetHours)) {
    statsEvent(ctx, 'notify_muted', { scenario: notif.scenario || '', reason: 'mute_window' });
    return mutedResponse(ctx, mute, nowMs);
  }

  const ip = clientIp(ctx.request);
  if (isNudge) {
    // 再提醒走同一套限流：同 IP 对同车主 5 分钟冷却 + 每小时上限
    const gate = await checkNotifyAllowed(store, cfg, { ip, ownerToken: owner.token, nowMs });
    if (!gate.allowed) {
      return json({ detail: gate.detail, reason: gate.reason, retry_after: gate.retryAfterSec }, 429, ctx);
    }
  }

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
    nudgeCount: Number(notif.nudge_count || 0) + (isNudge ? 1 : 0),
    isNudge,
    preempt,
  });
  if (isNudge) await recordNotifyAttempt(store, cfg, { ip, ownerToken: owner.token, nowMs });

  return json(
    {
      success: result.ok,
      pending_id: notif.id,
      nudged: isNudge,
      message: result.ok ? (isNudge ? '已再次提醒车主' : '推送成功') : '推送失败，请稍后重试',
    },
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

  const validated = validateNotify(body);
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

  // 夜间免打扰：窗口内默认不推，除非扫码者显式点「仍然立即通知」(preempt: true)。
  // 注意这里**不记** recordNotifyAttempt —— 否则挡下之后再点穿透会被自己的 5 分钟冷却拦住。
  const preempt = body?.preempt === true;
  const mute = muteConfigOf(owner);
  if (!preempt && inMuteWindow(nowMs, mute, cfg.timezoneOffsetHours)) {
    statsEvent(ctx, 'notify_muted', { scenario: data.scenario, reason: 'mute_window' });
    return mutedResponse(ctx, mute, nowMs);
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
        // 带着「越过免打扰」的意图进静默期：静默期结束再 POST {pending_id} 时
        // 请求体里不会再有 preempt，所以意图要记在这条通知里（否则穿透会被静音再挡一次）
        preempt: Boolean(preempt),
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
    preempt,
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
