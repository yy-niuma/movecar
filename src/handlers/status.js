import { json } from '../lib/http.js';

/**
 * 把投递结果压成「为什么没送到」（给扫码的人看）。
 * 只暴露原因码，不带渠道类型 —— 不让扫码的人知道车主用 Bark 还是自建 Webhook。
 */
function deliveryFailure(notif) {
  const list = Array.isArray(notif.delivery) ? notif.delivery : [];
  const failed = list.filter((d) => !d.ok);
  if (failed.length === 0) return null;
  const reasons = [...new Set(failed.map((d) => reasonCode(d.error)))];
  return { reasons };
}

function reasonCode(error) {
  const err = String(error || '');
  if (err === 'no_channel') return 'no_channel';
  if (err === 'timeout') return 'timeout';
  const m = /^HTTP (\d{3})$/.exec(err);
  if (m) return `http_${m[1]}`;
  return 'failed';
}

/**
 * GET /api/status/{id} —— 纯读，**不发任何推送**。
 *
 * 为什么必须纯读：预取 / 爬虫 / 浏览器预加载都可能打这个 GET，一旦它顺手发推送，
 * 通知就会在车主准备好之前被提前发出去。推送只由 POST /api/notify {pending_id}
 * 触发（见 handlers/notify.js）。
 */
export async function handleStatus(ctx, id) {
  const notif = await ctx.store.getNotification(id);
  if (!notif) return json({ detail: '通知不存在' }, 404, ctx);

  const base = {
    status: notif.status,
    scenario: notif.scenario,
    message: notif.message || '',
    submitted_at: notif.submitted_at || '',
    car_plate: notif.car_plate || '',
    urgency: notif.urgency || '',
    requester_lat: notif.requester_lat || 0,
    requester_lon: notif.requester_lon || 0,
    // 扫码者已经回传过「我到车边了」没有（刷新页面后按钮别再变回可点）
    arrived_at: notif.arrived_at || '',
  };

  // 失败时把原因码带上：扫码的人能分清是超时、渠道拒收还是车主没配渠道
  const failure = deliveryFailure(notif);
  if (failure) base.delivery = failure;

  if (notif.status === 'waiting_confirmation' && notif.wait_until) {
    const remaining = Math.max(0, Math.ceil((Date.parse(notif.wait_until) - ctx.nowMs) / 1000));
    return json(
      {
        ...base,
        can_send_at: notif.wait_until,
        remaining_seconds: remaining,
        ready_to_send: remaining === 0,
      },
      200,
      ctx,
    );
  }

  return json(base, 200, ctx);
}

/**
 * GET /api/status/key/{key} —— 确认页用的公开信息（确认 key 本身就是凭据）。
 * 不含 token、不含车主联系方式。
 */
export async function handleStatusByKey(ctx, key) {
  const notif = await ctx.store.getNotificationByKey(key);
  if (!notif) return json({ status: 'not_found' }, 404, ctx);
  return json(
    {
      status: notif.status,
      scenario: notif.scenario || '',
      message: notif.message || '',
      submitted_at: notif.submitted_at || '',
      car_plate: notif.car_plate || '',
      // 确认页要显示紧急程度（原来只有扫码页能选、推送里靠铃声，车主在确认页上看不到）
      urgency: notif.urgency || '',
      requester_lat: notif.requester_lat || 0,
      requester_lon: notif.requester_lon || 0,
    },
    200,
    ctx,
  );
}
