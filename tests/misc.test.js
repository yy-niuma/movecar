import { describe, expect, it } from 'vitest';
import { genConfirmKey, genScanId, genToken } from '../src/lib/ids.js';
import { makeHarness, registerOwner } from './helpers.js';

const jsonResp = (obj) =>
  new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('随机 id（token / scan_id / confirmKey）', () => {
  it('长度与字符集固定，500 次不重复', () => {
    const tokens = new Set();
    const scans = new Set();
    const keys = new Set();
    for (let i = 0; i < 500; i += 1) {
      const t = genToken();
      const s = genScanId();
      const k = genConfirmKey();
      expect(t).toMatch(/^[A-Za-z0-9]{16}$/);
      expect(s).toMatch(/^[A-Za-z0-9]{8}$/);
      expect(k).toMatch(/^[A-Za-z0-9]{24}$/);
      tokens.add(t);
      scans.add(s);
      keys.add(k);
    }
    expect(tokens.size).toBe(500);
    expect(scans.size).toBe(500);
    expect(keys.size).toBe(500);
  });

  it('字母表不含易混字母 I / l / O（数字 0、1 保留，所以只查字母）', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(genConfirmKey()).not.toMatch(/[IlO]/);
    }
  });
});

describe('GET /api/history/{token}', () => {
  it('倒序返回摘要，字段只有那 6 个，且不含坐标', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    for (const [i, hostIp] of ['2.2.1.1', '2.2.1.2'].entries()) {
      await h.call('POST', '/api/notify', {
        headers: { 'CF-Connecting-IP': hostIp },
        body: {
          scan_id: scanId,
          scenario: i === 0 ? '小区' : '路边',
          message: `第 ${i + 1} 次`,
          user_lat: 22.5,
          user_lon: 114.0,
        },
      });
      h.clock.now += 1000;
    }
    const r = await h.call('GET', `/api/history/${token}`);
    expect(r.status).toBe(200);
    expect(r.data.length).toBe(2);
    // 最新在前
    expect(r.data[0].message).toBe('第 2 次');
    expect(r.data[0].scenario).toBe('路边');
    expect(Object.keys(r.data[0]).sort()).toEqual(['id', 'message', 'pushed_at', 'scenario', 'status', 'success']);
    expect(r.data[0].success).toBe(1);
    expect(JSON.stringify(r.data)).not.toContain('22.5');
  });

  it('没有历史的车主返回空数组（不是 404）', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    const r = await h.call('GET', `/api/history/${token}`);
    expect(r.status).toBe(200);
    expect(r.data).toEqual([]);
  });
});

describe('延迟释放：先落「已受理」再投递', () => {
  it('投递发生时 KV 里的状态已经是 pending，重复点不会再推一次', async () => {
    let pendingId = '';
    const seenAtDelivery = [];
    const h = makeHarness({
      respond: async () => {
        const raw = await h.kv.get(`notif:${pendingId}`);
        seenAtDelivery.push(raw ? JSON.parse(raw).status : null);
        return jsonResp({ code: 200 });
      },
    });
    const { scanId } = await registerOwner(h);
    const first = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '8.8.4.4' },
      body: { scan_id: scanId, scenario: '小区' },
    });
    expect(first.data.status).toBe('waiting_confirmation');
    pendingId = first.data.pending_id;

    h.clock.now += 31_000;
    const released = await h.call('POST', '/api/notify', { body: { pending_id: pendingId } });
    expect(released.status).toBe(200);
    expect(released.data.success).toBe(true);
    // 关键断言：投递那一刻 KV 里已经不是 waiting_confirmation（并发第二个请求会走「已处理」分支）
    expect(seenAtDelivery).toEqual(['pending']);

    const again = await h.call('POST', '/api/notify', { body: { pending_id: pendingId } });
    expect(again.data.message).toBe('已处理');
    expect(h.outbound.length).toBe(1);
  });
});
