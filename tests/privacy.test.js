import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner, ORIGIN } from './helpers.js';

describe('隐私最小化（/api/scan 不能吐 token / 车牌）', () => {
  it('/api/scan 不返回 token、不返回车牌、不返回通知历史入口', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h, { license_plates: ['粤B12345'] });

    const r = await h.call('GET', `/api/scan/${scanId}`);
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ valid: true, scan_id: scanId, owner_name: '张三' });
    expect(JSON.stringify(r.data)).not.toContain(token);
    expect(Object.keys(r.data).sort()).toEqual(['owner_name', 'scan_id', 'valid']);
  });

  it('禁用 / 不存在的二维码 → 404', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    await h.kv.put(`scan:${scanId}`, JSON.stringify({ scan_id: scanId, active: false }));
    expect((await h.call('GET', `/api/scan/${scanId}`)).status).toBe(404);
    expect((await h.call('GET', '/api/scan/unknown1')).status).toBe(404);
  });

  it('/api/qr 只回车主自己要看的信息，不泄漏 bark_key / webhook 地址', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h, {
      bark_key: 'secretbarkkey123',
      webhook_url: 'https://ntfy.sh/secret-topic',
    });
    const r = await h.call('GET', `/api/qr/${token}`);
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.data);
    expect(text).not.toContain('secretbarkkey123');
    expect(text).not.toContain('ntfy.sh/secret-topic');
    expect(r.data.channels).toEqual(['bark', 'webhook']);
  });

  it('/api/history 不暴露申请人的坐标（只留场景/说明/时间/结果）', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '1.2.3.4' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5431, user_lon: 114.0579 },
    });

    const r = await h.call('GET', `/api/history/${token}`);
    expect(r.status).toBe(200);
    expect(r.data.length).toBe(1);
    expect(JSON.stringify(r.data)).not.toContain('22.5431');
    expect(Object.keys(r.data[0]).sort()).toEqual(['id', 'message', 'pushed_at', 'scenario', 'status', 'success']);
  });

  it('历史接口对未知 token 返回 404', async () => {
    const h = makeHarness();
    expect((await h.call('GET', '/api/history/unknowntoken0001')).status).toBe(404);
  });
});

describe('CORS（默认拒绝，不能落到 *）', () => {
  it('未配置 ALLOWED_ORIGINS 时，跨域请求拿不到 ACAO 头（默认拒绝）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    for (const [method, path] of [
      ['GET', '/api/status/key/whatever'],
      ['GET', `/api/scan/${scanId}`],
      ['GET', '/api/history/whatever'],
      ['POST', '/api/notify'],
    ]) {
      const r = await h.call(method, path, {
        headers: { Origin: 'https://evil.example' },
        body: method === 'POST' ? {} : undefined,
      });
      expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
  });

  it('同源请求：Origin 与站点一致时才回显 ACAO', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const r = await h.call('GET', `/api/scan/${scanId}`, { headers: { Origin: ORIGIN } });
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(r.headers.get('Vary')).toBe('Origin');
  });

  it('配了 ALLOWED_ORIGINS 时，只有白名单里的来源被回显', async () => {
    const h = makeHarness({ env: { ALLOWED_ORIGINS: 'https://ok.example' } });
    const { scanId } = await registerOwner(h);
    const ok = await h.call('GET', `/api/scan/${scanId}`, { headers: { Origin: 'https://ok.example' } });
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://ok.example');
    const bad = await h.call('GET', `/api/scan/${scanId}`, { headers: { Origin: 'https://evil.example' } });
    expect(bad.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('OPTIONS 预检：白名单内 204 + ACAO，白名单外 204 但无 ACAO', async () => {
    const h = makeHarness({ env: { ALLOWED_ORIGINS: 'https://ok.example' } });
    const good = await h.call('OPTIONS', '/api/notify', { headers: { Origin: 'https://ok.example' } });
    expect(good.status).toBe(204);
    expect(good.headers.get('Access-Control-Allow-Origin')).toBe('https://ok.example');
    expect(good.headers.get('Access-Control-Allow-Methods')).toContain('POST');

    const bad = await h.call('OPTIONS', '/api/notify', { headers: { Origin: 'https://evil.example' } });
    expect(bad.status).toBe(204);
    expect(bad.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
