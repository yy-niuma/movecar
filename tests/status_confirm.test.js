import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';

const ip = (addr) => ({ 'CF-Connecting-IP': addr });

async function createWaiting(h, scanId) {
  const r = await h.call('POST', '/api/notify', {
    headers: ip('9.9.9.9'),
    body: { scan_id: scanId, scenario: '小区', car_plate: '粤B54321' },
  });
  expect(r.data.status).toBe('waiting_confirmation');
  return r.data.pending_id;
}

async function createImmediate(h, scanId) {
  const r = await h.call('POST', '/api/notify', {
    headers: ip('9.9.9.8'),
    body: { scan_id: scanId, scenario: '路边', user_lat: 22.5, user_lon: 114.0 },
  });
  return r.data.pending_id;
}

describe('GET /api/status/{id}', () => {
  it('🔴 轮询状态绝不触发推送', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const pendingId = await createWaiting(h, scanId);
    expect(h.outbound.length).toBe(0);

    // 时间到点，但只轮询 GET —— 不该有任何外呼
    h.clock.now += 40_000;
    for (let i = 0; i < 3; i += 1) {
      const r = await h.call('GET', `/api/status/${pendingId}`);
      expect(r.status).toBe(200);
      expect(r.data.status).toBe('waiting_confirmation');
    }
    expect(h.outbound.length).toBe(0);

    // 只有显式 POST pending_id 才会发
    const sent = await h.call('POST', '/api/notify', { body: { pending_id: pendingId } });
    expect(sent.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);
  });

  it('等待中返回剩余秒数，到点后 ready_to_send 变 true', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const pendingId = await createWaiting(h, scanId);

    const before = await h.call('GET', `/api/status/${pendingId}`);
    expect(before.data.remaining_seconds).toBe(30);
    expect(before.data.ready_to_send).toBe(false);

    h.clock.now += 12_000;
    const mid = await h.call('GET', `/api/status/${pendingId}`);
    expect(mid.data.remaining_seconds).toBe(18);

    h.clock.now += 20_000;
    const after = await h.call('GET', `/api/status/${pendingId}`);
    expect(after.data.remaining_seconds).toBe(0);
    expect(after.data.ready_to_send).toBe(true);
  });

  it('已发送的通知返回 pending + 场景/说明/车牌', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const pendingId = await createImmediate(h, scanId);
    const r = await h.call('GET', `/api/status/${pendingId}`);
    expect(r.data.status).toBe('pending');
    expect(r.data.scenario).toBe('路边');
    expect(r.data.requester_lat).toBeCloseTo(22.5);
  });

  it('未知 id → 404', async () => {
    const h = makeHarness();
    const r = await h.call('GET', '/api/status/does-not-exist');
    expect(r.status).toBe(404);
  });
});

describe('API 响应头', () => {
  it('所有 API 都是 Cache-Control: no-store（状态页不该被缓存）', async () => {
    const h = makeHarness();
    const health = await h.call('GET', '/api/health');
    expect(health.headers.get('Cache-Control')).toBe('no-store');
    const missing = await h.call('GET', '/api/status/x');
    expect(missing.headers.get('Cache-Control')).toBe('no-store');
    expect(missing.headers.get('Content-Type')).toContain('application/json');
  });
});

describe('车主确认 / 拒绝', () => {
  it('确认后状态变 confirmed，确认页仍能读到（不删 key）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const pendingId = await createImmediate(h, scanId);
    const notif = JSON.parse(await h.kv.get(`notif:${pendingId}`));
    const key = notif.confirmed_key;

    const page = await h.call('GET', `/api/status/key/${key}`);
    expect(page.status).toBe(200);
    expect(page.data.status).toBe('pending');

    const r = await h.call('POST', `/api/confirm/${key}`);
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
    expect(r.data.status).toBe('confirmed');

    const status = await h.call('GET', `/api/status/${pendingId}`);
    expect(status.data.status).toBe('confirmed');

    const pageAfter = await h.call('GET', `/api/status/key/${key}`);
    expect(pageAfter.data.status).toBe('confirmed');

    // 确认不会额外再推一条 Bark
    expect(h.outbound.length).toBe(1);
  });

  it('重复确认 / 确认完再拒绝都是幂等的', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const pendingId = await createImmediate(h, scanId);
    const key = JSON.parse(await h.kv.get(`notif:${pendingId}`)).confirmed_key;

    await h.call('POST', `/api/confirm/${key}`);
    const again = await h.call('POST', `/api/confirm/${key}`);
    expect(again.data).toMatchObject({ ok: true, message: '已经处理过了' });
    const late = await h.call('POST', `/api/reject/${key}`);
    expect(late.data).toMatchObject({ ok: true, message: '已经处理过了' });

    const status = await h.call('GET', `/api/status/${pendingId}`);
    expect(status.data.status).toBe('confirmed');
  });

  it('拒绝后状态变 rejected', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const pendingId = await createImmediate(h, scanId);
    const key = JSON.parse(await h.kv.get(`notif:${pendingId}`)).confirmed_key;
    const r = await h.call('POST', `/api/reject/${key}`);
    expect(r.data.status).toBe('rejected');
    const status = await h.call('GET', `/api/status/${pendingId}`);
    expect(status.data.status).toBe('rejected');
  });

  it('伪造 / 过期的确认 key → 404', async () => {
    const h = makeHarness();
    expect((await h.call('POST', '/api/confirm/not-a-real-key')).status).toBe(404);
    expect((await h.call('POST', '/api/reject/not-a-real-key')).status).toBe(404);
    expect((await h.call('GET', '/api/status/key/not-a-real-key')).status).toBe(404);
  });

  it('确认链接的 key 在通知过期后自然失效（KV TTL）', async () => {
    const h = makeHarness({ env: { NOTIF_TTL_SECONDS: '600' } });
    const { scanId } = await registerOwner(h);
    const pendingId = await createImmediate(h, scanId);
    const key = JSON.parse(await h.kv.get(`notif:${pendingId}`)).confirmed_key;

    h.clock.now += 700 * 1000;
    const r = await h.call('POST', `/api/confirm/${key}`);
    expect(r.status).toBe(404);
  });
});
