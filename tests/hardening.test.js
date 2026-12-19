import { describe, expect, it, vi } from 'vitest';
import { KEYS, KVStore } from '../src/lib/kvstore.js';
import { recordNotifyAttempt } from '../src/lib/ratelimit.js';
import { makeHarness, registerOwner } from './helpers.js';

/** 值对比用：拿到本次新出现的 KV 键 */
const newKeys = (h, before) => h.kv.keys().filter((k) => !before.includes(k));

describe('写额度：一次通知只写 4 个键', () => {
  it('带定位通知新增 notif / notif_key / history / rl:ip 四个键（限流合并成一个）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const before = h.kv.keys();

    const r = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '3.3.3.3' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.status).toBe(200);
    const added = newKeys(h, before);
    expect(added.length).toBe(4);
    expect(added.filter((k) => k.startsWith('rl:hour:') || k.startsWith('rl:cd:'))).toEqual([]);
    expect(added.filter((k) => k.startsWith('rl:ip:')).length).toBe(1);
  });

  it('冷却表会裁剪：塞 60 条过期/有效混合后又回到 ≤50 条', async () => {
    const h = makeHarness();
    const store = new KVStore(h.kv);
    const nowMs = h.clock.now;
    const cd = {};
    for (let i = 0; i < 40; i += 1) cd[`old${i}`] = nowMs - 1000; // 已过期
    for (let i = 0; i < 30; i += 1) cd[`live${i}`] = nowMs + 60_000 + i; // 仍有效
    await store.setIpRate('9.9.9.9', { h: '2026-12-16T05', n: 0, cd });

    await recordNotifyAttempt(store, h.app.cfg, { ip: '9.9.9.9', ownerToken: 'tokNEW', nowMs });
    const rec = await store.getIpRate('9.9.9.9');
    const keys = Object.keys(rec.cd);
    expect(keys.length).toBeLessThanOrEqual(50);
    expect(keys).toContain('tokNEW');
    expect(keys.filter((k) => k.startsWith('old'))).toEqual([]);
    expect(rec.n).toBe(1);
  });
});

describe('跨站写保护', () => {
  it('text/plain 的 POST 被 415 挡下（跨站简单请求不触发 preflight）', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/register', {
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ name: '张三', bark_key: 'barkkey123456', license_plates: ['粤B12345'] }),
    });
    expect(r.status).toBe(415);
    expect(h.kv.keys().length).toBe(0);
  });

  it('form 表单的 POST 同样被挡', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/notify', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'pending_id=abc',
    });
    expect(r.status).toBe(415);
  });

  it('带白名单外 Origin 的 POST 返回 403', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/register', {
      headers: { Origin: 'https://evil.example' },
      body: { name: '张三', bark_key: 'barkkey123456', license_plates: ['粤B12345'] },
    });
    expect(r.status).toBe(403);
    expect(h.kv.keys().length).toBe(0);
  });

  it('同源 Origin 的 POST 正常放行', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/register', {
      headers: { Origin: 'https://car.example.com' },
      body: { name: '张三', bark_key: 'barkkey123456', license_plates: ['粤B12345'] },
    });
    expect(r.status).toBe(200);
  });

  it('GET 不受影响（不带 Content-Type / 带任意 Origin 都能读）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const r = await h.call('GET', `/api/scan/${scanId}`, { headers: { Origin: 'https://evil.example' } });
    expect(r.status).toBe(200);
  });
});

describe('响应头', () => {
  it('API 响应都带 nosniff', async () => {
    const h = makeHarness();
    const r = await h.call('GET', '/api/health');
    expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(r.headers.get('Cache-Control')).toBe('no-store');
  });

  it('API 响应也带 Referrer-Policy: no-referrer（管理页 URL 带 token）', async () => {
    const h = makeHarness();
    const r = await h.call('GET', '/api/health');
    expect(r.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it('429 带 Retry-After，和 JSON 里的 retry_after 一致', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const body = { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 };
    await h.call('POST', '/api/notify', { headers: { 'CF-Connecting-IP': '4.4.4.4' }, body });
    const blocked = await h.call('POST', '/api/notify', { headers: { 'CF-Connecting-IP': '4.4.4.4' }, body });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(Number(blocked.headers.get('Retry-After'))).toBe(blocked.data.retry_after);
  });
});

describe('投递失败留痕', () => {
  it('渠道失败时打一行 deliver_fail 结构化日志（Workers Logs 可搜）', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const h = makeHarness({
        respond: async () => new Response('boom', { status: 500 }),
      });
      const { scanId } = await registerOwner(h);
      await h.call('POST', '/api/notify', {
        headers: { 'CF-Connecting-IP': '5.5.5.5' },
        body: { scan_id: scanId, scenario: '路边', user_lat: 22.5, user_lon: 114.0 },
      });
      expect(spy).toHaveBeenCalled();
      const line = JSON.parse(String(spy.mock.calls[0][0]));
      expect(line.evt).toBe('deliver_fail');
      expect(line.notif_id).toBeTruthy();
      expect(Array.isArray(line.results)).toBe(true);
      // 日志和 KV 记录都要有：KV 那边 success 也是 false
      const rec = JSON.parse(await h.kv.get(KEYS.notif(line.notif_id)));
      expect(rec.success).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});
