import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';

const jsonResp = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const AMAP_OK = jsonResp({ status: '1', regeocode: { formatted_address: '广东省深圳市南山区科技园路' } });

describe('高德逆地理编码：坐标缓存与降级', () => {
  it('同一坐标只打一次高德（24 小时内复用结果）', async () => {
    const h = makeHarness({
      env: { AMAP_KEY: 'test-amap-key' },
      respond: async (url) => (url.includes('restapi.amap.com') ? AMAP_OK : jsonResp({ code: 200 })),
    });
    const { scanId } = await registerOwner(h);
    const body = { scan_id: scanId, scenario: '小区', user_lat: 22.5431, user_lon: 114.0579 };
    const amapCalls = () => h.outbound.filter((o) => o.url.includes('restapi.amap.com')).length;

    const first = await h.call('POST', '/api/notify', { headers: { 'CF-Connecting-IP': '3.1.1.1' }, body });
    expect(first.status).toBe(200);
    expect(amapCalls()).toBe(1);
    const barkUrl = decodeURIComponent(h.outbound.find((o) => o.url.includes('api.day.app')).url);
    expect(barkUrl).toContain('南山区科技园路');

    const second = await h.call('POST', '/api/notify', { headers: { 'CF-Connecting-IP': '3.1.1.2' }, body });
    expect(second.status).toBe(200);
    // 第二次没再打高德：总共 1 次高德 + 2 次 Bark
    expect(amapCalls()).toBe(1);
    expect(h.outbound.length).toBe(3);
  });

  it('高德挂了 → 降级成原始坐标，推送照样成功', async () => {
    const h = makeHarness({
      env: { AMAP_KEY: 'test-amap-key' },
      respond: async (url) =>
        url.includes('restapi.amap.com') ? new Response('err', { status: 500 }) : jsonResp({ code: 200 }),
    });
    const { scanId } = await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '3.1.2.1' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5431, user_lon: 114.0579 },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    const bark = decodeURIComponent(h.outbound.find((o) => o.url.includes('api.day.app')).url);
    expect(bark).toContain('22.5431,114.0579');
  });

  it('没配 AMAP_KEY 时不打高德（只发推送）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '3.1.3.1' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5431, user_lon: 114.0579 },
    });
    expect(h.outbound.filter((o) => o.url.includes('restapi.amap.com')).length).toBe(0);
    expect(h.outbound.length).toBe(1);
  });
});

describe('静态资源安全头（public/_headers 与 robots.txt）', () => {
  it('_headers 里有 CSP / nosniff / no-referrer / 禁止被内嵌 / noindex', async () => {
    const { readFileSync } = await import('node:fs');
    const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
    for (const needle of [
      'X-Content-Type-Options: nosniff',
      'Referrer-Policy: no-referrer',
      'X-Frame-Options: DENY',
      'Permissions-Policy:',
      'X-Robots-Tag: noindex',
      "default-src 'self'",
      "frame-ancestors 'none'",
      "connect-src 'self'",
    ]) {
      expect(headers).toContain(needle);
    }
  });

  it('robots.txt 禁止收录（确认页 URL 里带 key）', async () => {
    const { readFileSync } = await import('node:fs');
    const robots = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
    expect(robots).toContain('Disallow: /');
  });
});
