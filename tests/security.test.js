import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';

describe('地域门禁', () => {
  it('非白名单国家 → 403', async () => {
    const h = makeHarness({ env: { GEO_GATE: 'on' } });
    const { scanId } = await registerOwner(h); // 注册时没带国家头 → 放行（本机/本地）
    const r = await h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-IPCountry': 'US' } });
    expect(r.status).toBe(403);
    expect(r.data.detail).toContain('仅限中国地区');
  });

  it('CN / HK / MO 放行，TW 与其他国家 403（港车北上 / 澳车北上，不含台湾）', async () => {
    const h = makeHarness({ env: { GEO_GATE: 'on' } });
    const { scanId } = await registerOwner(h);
    for (const c of ['CN', 'HK', 'MO']) {
      const r = await h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-IPCountry': c } });
      expect(r.status).toBe(200);
    }
    for (const c of ['TW', 'US', 'JP']) {
      const r = await h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-IPCountry': c } });
      expect(r.status).toBe(403);
    }
  });

  it('ALLOWED_COUNTRIES 可配（比如只放 CN）', async () => {
    const h = makeHarness({ env: { GEO_GATE: 'on', ALLOWED_COUNTRIES: 'CN' } });
    const { scanId } = await registerOwner(h);
    expect((await h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-IPCountry': 'HK' } })).status).toBe(403);
    expect((await h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-IPCountry': 'CN' } })).status).toBe(200);
  });

  it('/api/health 不受地域门禁影响（运维要先能看到服务活着）', async () => {
    const h = makeHarness({ env: { GEO_GATE: 'on' } });
    const r = await h.call('GET', '/api/health', { headers: { 'CF-IPCountry': 'US' } });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
    expect(r.data.version).toBe('1.2.0');
  });

  it('GEO_GATE=off 时任何国家都能访问', async () => {
    const h = makeHarness({ env: { GEO_GATE: 'off' } });
    const r = await h.call('GET', '/api/health', { headers: { 'CF-IPCountry': 'US' } });
    expect(r.status).toBe(200);
  });

  it('没带 CF-IPCountry → 403（fail-closed，缺头部不再当成放行）', async () => {
    const h = makeHarness({ env: { GEO_GATE: 'on' } });
    expect((await h.call('GET', '/api/scan/whatever')).status).toBe(403);
    // 探活与显式关掉门禁的情况不受影响
    expect((await h.call('GET', '/api/health')).status).toBe(200);
  });
});

describe('路由与错误处理', () => {
  it('未知路径 → 404 JSON', async () => {
    const h = makeHarness();
    const r = await h.call('GET', '/api/nope');
    expect(r.status).toBe(404);
    expect(r.data.detail).toBe('Not Found');
  });

  it('方法不对 → 404（不泄漏路由存在性）', async () => {
    const h = makeHarness();
    expect((await h.call('GET', '/api/notify')).status).toBe(404);
    expect((await h.call('POST', '/api/health')).status).toBe(404);
    expect((await h.call('GET', '/api/register')).status).toBe(404);
  });

  it('KV 没绑定时失败在明确的位置（不是静默通过）', async () => {
    const { createApp } = await import('../src/app.js');
    const app = createApp({ env: { GEO_GATE: 'off' } });
    await expect(app.handle(new Request('https://x.example/api/health'))).resolves.toBeInstanceOf(Response);
    // 需要 KV 的路由会抛错，由入口统一转 500（不把栈吐给调用方）
    await expect(app.handle(new Request('https://x.example/api/scan/abc'))).rejects.toThrow('SCAN_KV');
  });

  it('旧短链 /s/c?k= → 302 到 confirm.html；缺 k 时 400', async () => {
    const h = makeHarness();
    const resp = await h.handle(new Request('https://car.example.com/s/c?k=abc123'));
    expect(resp.status).toBe(302);
    expect(resp.headers.get('Location')).toBe('https://car.example.com/confirm?key=abc123');
    const bad = await h.call('GET', '/s/c');
    expect(bad.status).toBe(400);
  });
});

describe('入口兜底', () => {
  it('worker 入口把未捕获异常转成 500 JSON，且不泄漏堆栈', async () => {
    const mod = await import('../src/index.js');
    const env = { GEO_GATE: 'off' }; // 故意不给 SCAN_KV
    const resp = await mod.default.fetch(new Request('https://x.example/api/scan/abc'), env, {});
    expect(resp.status).toBe(500);
    const body = await resp.json();
    expect(body.detail).toBe('服务异常，请稍后重试');
    expect(JSON.stringify(body)).not.toContain('SCAN_KV');
  });

  it('正常请求走通入口', async () => {
    const mod = await import('../src/index.js');
    const { MemoryKV } = await import('../src/lib/kvstore.js');
    const env = { GEO_GATE: 'off', SCAN_KV: new MemoryKV() };
    const resp = await mod.default.fetch(new Request('https://x.example/api/health'), env, {});
    expect(resp.status).toBe(200);
  });
});

describe('名字净化', () => {
  it('owner 名字里的尖括号引号会被清掉（防注入到任何 innerHTML）', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/register', {
      body: {
        name: '<img src=x onerror=alert(1)>"',
        bark_key: 'barkkey123456',
        license_plates: ['粤B12345'],
      },
    });
    expect(r.status).toBe(200);
    expect(r.data.name).not.toMatch(/[<>"']/);
  });
});
