import { json, readJson } from '../lib/http.js';
import { deliverNotification } from '../lib/channels.js';
import { statsEvent } from '../lib/stats.js';

/**
 * POST /api/notice/{pendingId} —— 扫码的人给车主的一次性状态回传。
 *
 * 为什么要有：车主点「确认/暂时不便」之后，扫码的人只能干等 —— 他没法说
 * 「我已经站到车边了」也没法说「车挪走了，这事结了」。两种回传：
 *
 *   kind: 'arrived'  → 给车主补一条轻量推送「对方已经到车边了」（**每条通知最多一次**，
 *                      再点不会重复外呼）。不写 history（否则列表会被同一件事刷屏），
 *                      所以也不占车主当天的 20 次额度。
 *   kind: 'resolved' → 这件事结了：状态写 resolved，历史行同步写回（管理页变「已挪走」），
 *                      **不外呼**（谁也不用再被推一次）。幂等。
 *
 * 授权就是 pending_id 本身：它只在 /api/notify 的响应里给扫码的人，
 * 车主侧的确认凭据是另外一把 confirmed_key —— 两把钥匙互不通用。
 */

/** 给车主的那条「对方到车边了」推送：只要够用，不复述一遍完整通知。 */
function arrivedPush(ctx, owner, notif) {
  const { cfg, fetchImpl } = ctx;
  return deliverNotification(
    {
      owner,
      title: '🚗 对方已经到车边了',
      body: `${notif.car_plate ? `被挡:${notif.car_plate}\n` : ''}场景:${notif.scenario || ''}\n他在车边等您，麻烦尽快挪车。`,
      urgency: 'high',
      meta: { notice: 'arrived', id: notif.id },
    },
    cfg,
    fetchImpl,
  );
}

export async function handleRequesterNotice(ctx, pendingId) {
  const { store, cfg, nowMs } = ctx;
  const notif = await store.getNotification(pendingId);
  if (!notif) return json({ detail: '通知不存在或已过期' }, 404, ctx);

  const body = await readJson(ctx.request);
  const kind = body?.kind;

  if (kind === 'resolved') {
    if (notif.status === 'resolved') {
      return json({ ok: true, status: 'resolved', message: '已经结过了' }, 200, ctx);
    }
    await store.setNotification(
      pendingId,
      { ...notif, status: 'resolved', resolved_at: new Date(nowMs).toISOString() },
      cfg.notifTtlSeconds,
    );
    await store.updateHistoryStatus(notif.token, pendingId, 'resolved');
    statsEvent(ctx, 'resolved', { scenario: notif.scenario });
    return json({ ok: true, status: 'resolved', message: '已结束，谢谢配合' }, 200, ctx);
  }

  if (kind === 'arrived') {
    // 每条通知只推一次：这条是「人到车边了」的补充信息，重复点没有新信息量
    if (notif.arrived_at) {
      return json({ ok: true, already: true, message: '已经告知过车主了' }, 200, ctx);
    }
    // owner 记录里才有渠道凭据 —— 先从 notif 认车主，再取最新配置
    const owner = await store.getOwner(notif.token);
    if (!owner) return json({ detail: '车主不存在' }, 404, ctx);
    const delivery = await arrivedPush(ctx, owner, notif);
    await store.setNotification(
      pendingId,
      {
        ...notif,
        arrived_at: new Date(nowMs).toISOString(),
        arrived_delivery: delivery.results,
      },
      cfg.notifTtlSeconds,
    );
    statsEvent(ctx, `arrived_${delivery.ok ? 'ok' : 'fail'}`, { scenario: notif.scenario });
    return json(
      {
        ok: delivery.ok,
        already: false,
        message: delivery.ok ? '已告知车主你到车边了' : '没能通知到车主（推送渠道没通）',
        results: delivery.results,
      },
      200,
      ctx,
    );
  }

  return json({ detail: 'kind 只能是 arrived 或 resolved' }, 400, ctx);
}
