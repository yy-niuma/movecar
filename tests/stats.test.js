import { describe, expect, it } from 'vitest';
import { STATS_EVENTS, deliveryReasonCode, statsEvent } from '../src/lib/stats.js';
import { KEYS } from '../src/lib/kvstore.js';
import { makeHarness, registerOwner } from './helpers.js';

/** 假 Analytics Engine 绑定：只把 writeDataPoint 收到的点记下来。 */
function fakeStats() {
  const points = [];
  return { points, binding: { writeDataPoint: (p) => points.push(p) } };
}

const events = (points) => points.map((p) => p.blobs[0]);

async function confirmKeyOf(h, notifId) {
  return JSON.parse(await h.kv.get(KEYS.notif(notifId))).confirmed_key;
}

describe('事件统计（Analytics Engine，可选绑定）', () => {
  it('没配绑定：静默跳过，不抛异常、不影响业务', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '5.5.1.1' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.status).toBe(200);
    expect(statsEvent({}, 'register')).toBe(false);
    expect(statsEvent({ env: {} }, 'register')).toBe(false);
    expect(statsEvent(null, 'register')).toBe(false);
  });

  it('绑定写点失败也不炸业务', () => {
    const ctx = { env: { STATS: { writeDataPoint() { throw new Error('boom'); } } } };
    expect(statsEvent(ctx, 'register')).toBe(false);
  });

  it('一次完整流程写入的事件点：register / notify_ok / confirm', async () => {
    const stats = fakeStats();
    const h = makeHarness({ env: { STATS: stats.binding } });
    const { scanId } = await registerOwner(h);
    expect(events(stats.points)).toEqual(['register']);
    expect(stats.points[0].blobs).toEqual(['register', '', 'bark']);
    expect(stats.points[0].doubles).toEqual([1]);
    expect(stats.points[0].indexes).toEqual(['register']);

    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '5.5.1.2' },
      body: { scan_id: scanId, scenario: '路边', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(sent.data.success).toBe(true);
    const okPoint = stats.points[1];
    expect(okPoint.blobs).toEqual(['notify_ok', '路边', '']);

    await h.call('POST', `/api/confirm/${await confirmKeyOf(h, sent.data.pending_id)}`);
    expect(events(stats.points)).toEqual(['register', 'notify_ok', 'confirm']);
    expect(stats.points[2].blobs[1]).toBe('路边');
  });

  it('投递失败记 notify_fail 并带原因码；车主拒绝记 reject', async () => {
    const stats = fakeStats();
    const h = makeHarness({
      env: { STATS: stats.binding },
      respond: async () => new Response('nope', { status: 500 }),
    });
    const { scanId } = await registerOwner(h);
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '5.5.1.3' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(sent.data.success).toBe(false);
    const failPoint = stats.points.find((p) => p.blobs[0] === 'notify_fail');
    expect(failPoint).toBeTruthy();
    expect(failPoint.blobs[2]).toBe('http_500');

    await h.call('POST', `/api/reject/${await confirmKeyOf(h, sent.data.pending_id)}`);
    expect(events(stats.points)).toContain('reject');
  });

  it('再提醒成功记 nudge_ok（不是 notify_ok）', async () => {
    const stats = fakeStats();
    const h = makeHarness({ env: { STATS: stats.binding } });
    const { scanId } = await registerOwner(h);
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '5.5.1.4' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    await h.call('POST', `/api/reject/${await confirmKeyOf(h, sent.data.pending_id)}`);
    h.clock.now += 6 * 60 * 1000;
    const nudge = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '5.5.1.4' },
      body: { pending_id: sent.data.pending_id },
    });
    expect(nudge.data.nudged).toBe(true);
    expect(events(stats.points)).toContain('nudge_ok');
  });

  it('deliveryReasonCode 与给扫码者看的口径一致', () => {
    expect(deliveryReasonCode([{ ok: true }])).toBe('');
    expect(deliveryReasonCode([])).toBe('');
    expect(deliveryReasonCode(null)).toBe('');
    expect(deliveryReasonCode([{ ok: false, error: 'timeout' }])).toBe('timeout');
    expect(deliveryReasonCode([{ ok: false, error: 'no_channel' }])).toBe('no_channel');
    expect(deliveryReasonCode([{ ok: false, error: 'HTTP 503' }])).toBe('http_503');
    expect(deliveryReasonCode([{ ok: false, error: 'socket hang up' }])).toBe('failed');
  });

  it('事件名清单是白名单式的（新增事件记得同步）', () => {
    expect(STATS_EVENTS).toEqual([
      'register', 'notify_ok', 'notify_fail', 'notify_muted', 'nudge_ok', 'nudge_fail', 'confirm', 'reject',
    ]);
  });
});
