import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';

/**
 * 失败原因可见：扫码的人要能分清「超时 / 渠道拒收 / 没配渠道」，
 * 但服务端只回原因码，不暴露车主用的是 Bark 还是自建 Webhook。
 */
describe('GET /api/status 的 delivery 原因码', () => {
  it('渠道 500 → delivery.reasons = [http_500]，且不泄漏渠道类型', async () => {
    const h = makeHarness({
      respond: async () => new Response('boom', { status: 500 }),
    });
    const { scanId } = await registerOwner(h, { bark_key: 'barkkey123456' });
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '6.6.6.1' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(sent.status).toBe(200);
    expect(sent.data.success).toBe(false);

    const st = await h.call('GET', `/api/status/${sent.data.pending_id}`);
    expect(st.data.status).toBe('failed');
    expect(st.data.delivery).toEqual({ reasons: ['http_500'] });
    const text = JSON.stringify(st.data);
    expect(text).not.toContain('bark');
    expect(text).not.toContain('key');
  });

  it('超时 → reasons = [timeout]', async () => {
    const h = makeHarness({
      respond: async () => {
        const e = new Error('aborted');
        e.name = 'TimeoutError';
        throw e;
      },
    });
    const { scanId } = await registerOwner(h);
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '6.6.6.2' },
      body: { scan_id: scanId, scenario: '路边', user_lat: 22.5, user_lon: 114.0 },
    });
    const st = await h.call('GET', `/api/status/${sent.data.pending_id}`);
    expect(st.data.delivery).toEqual({ reasons: ['timeout'] });
  });

  it('两个渠道都失败且原因不同 → 去重列出两个', async () => {
    let n = 0;
    const h = makeHarness({
      respond: async () => {
        n += 1;
        if (n === 1) return new Response('nope', { status: 404 });
        const e = new Error('t');
        e.name = 'TimeoutError';
        throw e;
      },
    });
    const { scanId } = await registerOwner(h, {
      bark_key: 'barkkey123456',
      webhook_url: 'https://ntfy.sh/mytopic',
    });
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '6.6.6.3' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    const st = await h.call('GET', `/api/status/${sent.data.pending_id}`);
    expect(st.data.delivery.reasons.sort()).toEqual(['http_404', 'timeout']);
  });

  it('正常送达时不带 delivery 字段（不额外泄漏内部结构）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '6.6.6.4' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(sent.data.success).toBe(true);
    const st = await h.call('GET', `/api/status/${sent.data.pending_id}`);
    expect(st.data.delivery).toBeUndefined();
  });

  it('common.js 的 describeDelivery 能把原因码翻成人话', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../public/common.js', import.meta.url), 'utf8');
    const sandbox = {};
    // common.js 里只有纯函数与 window 调用，喂一个假 window 就能在 node 里跑
    new Function('window', `${src}; window.describeDelivery = describeDelivery;`)(sandbox);
    const d = sandbox.describeDelivery;
    expect(d({ reasons: ['timeout'] })).toContain('超时');
    expect(d({ reasons: ['no_channel'] })).toContain('没有可用的推送渠道');
    expect(d({ reasons: ['http_503'] })).toContain('503');
    expect(d({ reasons: ['http_404'] })).toContain('拒收');
    expect(d({ reasons: ['failed'] })).toContain('网络异常');
    expect(d(null)).toBe('');
  });
});
