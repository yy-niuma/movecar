import { json } from '../lib/http.js';
import { statsEvent } from '../lib/stats.js';

/**
 * POST /api/confirm/{key}  ·  POST /api/reject/{key}
 *
 * 确认 / 拒绝只改状态，不再额外给车主推一条 Bark：那是推给车主本人看的，
 * 没有信息量还会多一次外呼。重复点链接也安全 —— 状态判断保证幂等。
 */
export async function handleConfirm(ctx, key) {
  const { store, cfg, nowMs } = ctx;
  const notif = await store.getNotificationByKey(key);
  if (!notif) return json({ detail: '确认链接无效或已过期' }, 404, ctx);
  if (notif.status === 'confirmed' || notif.status === 'rejected') {
    return json({ ok: true, status: notif.status, message: '已经处理过了' }, 200, ctx);
  }

  await store.setNotification(
    notif.id,
    { ...notif, status: 'confirmed', confirmed_at: new Date(nowMs).toISOString() },
    cfg.confirmTtlSeconds,
  );
  // 历史行是推送那一刻的快照 —— 车主确认了自己这边也要跟着变，否则管理页列表永远显示「待确认」
  await store.updateHistoryStatus(notif.token, notif.id, 'confirmed');
  statsEvent(ctx, 'confirm', { scenario: notif.scenario });
  // 刻意**不删** notif_key：删掉之后车主再点一次链接（或刷新确认页）会变成「链接失效」，
  // 而现在可以正常显示「已确认」。幂等由上面的状态判断兜住。
  return json({ ok: true, status: 'confirmed', message: '确认成功' }, 200, ctx);
}

export async function handleReject(ctx, key) {
  const { store, cfg, nowMs } = ctx;
  const notif = await store.getNotificationByKey(key);
  if (!notif) return json({ detail: '确认链接无效或已过期' }, 404, ctx);
  if (notif.status === 'confirmed' || notif.status === 'rejected') {
    return json({ ok: true, status: notif.status, message: '已经处理过了' }, 200, ctx);
  }

  await store.setNotification(
    notif.id,
    { ...notif, status: 'rejected', confirmed_at: new Date(nowMs).toISOString() },
    cfg.confirmTtlSeconds,
  );
  await store.updateHistoryStatus(notif.token, notif.id, 'rejected');
  statsEvent(ctx, 'reject', { scenario: notif.scenario });
  return json({ ok: true, status: 'rejected', message: '已拒绝' }, 200, ctx);
}
