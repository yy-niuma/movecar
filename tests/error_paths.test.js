import { describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { KEYS } from '../src/lib/kvstore.js';
import { sendBark } from '../src/lib/channels.js';
import { reverseGeocode, locationLine } from '../src/lib/geocode.js';
import { originAllowed, readJson } from '../src/lib/http.js';
import { readConfig } from '../src/lib/config.js';
import { makeHarness, registerOwner } from './helpers.js';

/**
 * 错误路径 / 降级分支。
 *
 * 覆盖率报告显示：98.94% 的行覆盖里，没覆盖的那 1% 几乎全是「出错时才走」的分支
 * （兜底 500、出站超时、fetch 抛、坏 JSON body、脏数据 404…）。这些恰恰是最该被
 * 钉住的——它们不常跑，坏掉也没人发现。这份文件专门盯这些分支。
 */
const cfg = readConfig({});

describe('Worker 入口兜底', () => {
  it('未捕获异常 → 500，且不把内部错误信息回给调用方', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // request.url 抛异常 = 等价于「handle() 里任何一处未捕获的异常」
      const boom = {
        get url() {
          throw new Error('boom-secret-stack');
        },
      };
      const res = await worker.fetch(boom, {});
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.detail).toBe('服务异常，请稍后重试');
      expect(JSON.stringify(body)).not.toContain('boom-secret');
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('通知渠道的降级分支', () => {
  it('AbortSignal.timeout 不可用时退回「不设超时」而不是抛异常', async () => {
    const original = AbortSignal.timeout;
    AbortSignal.timeout = undefined;
    try {
      let seenSignal = 'unset';
      const r = await sendBark(
        { key: 'k123456', title: 't', body: 'b', urgency: 'low' },
        cfg,
        async (url, init) => {
          seenSignal = init.signal;
          return new Response('{"code":200}', { status: 200 });
        },
      );
      expect(r.ok).toBe(true);
      expect(seenSignal).toBeUndefined();
    } finally {
      AbortSignal.timeout = original;
    }
  });

  it('bark_key 长得像 URL 但解析不出来 → 保持原值继续投递（不炸整条通知）', async () => {
    const urls = [];
    const r = await sendBark(
      { key: 'https://[', title: 't', body: 'b', urgency: 'low' },
      cfg,
      async (url) => {
        urls.push(String(url));
        return new Response('{"code":200}', { status: 200 });
      },
    );
    expect(r.ok).toBe(true);
    expect(urls[0].startsWith(cfg.barkBaseUrl)).toBe(true);
  });

  it('Bark 返回 200 但 body 不是 JSON → 当作送达（别把送达判成失败）', async () => {
    const r = await sendBark(
      { key: 'k123456', title: 't', body: 'b', urgency: 'low' },
      cfg,
      async () => new Response('ok', { status: 200 }),
    );
    expect(r.ok).toBe(true);
  });

  it('出站超时（TimeoutError）→ 原因归一成 timeout', async () => {
    const r = await sendBark(
      { key: 'k123456', title: 't', body: 'b', urgency: 'low' },
      cfg,
      async () => {
        const e = new Error('signal timed out');
        e.name = 'TimeoutError';
        throw e;
      },
    );
    expect(r).toEqual({ ok: false, error: 'timeout' });
  });
});

describe('逆地理编码降级', () => {
  it('高德不可达（fetch 抛）→ 退回经纬度文案，不影响通知', async () => {
    const gcfg = readConfig({ AMAP_KEY: 'testkey' });
    const down = async () => {
      throw new Error('net down');
    };
    expect(await reverseGeocode(22.5, 114.0, gcfg, down, Date.now())).toBeNull();
    expect(await locationLine(22.5, 114.0, gcfg, down, Date.now())).toContain('22.5,114');
  });
});

describe('http 工具的边界', () => {
  it('Origin 不是合法 URL → 一律不放行（catch 不抛）', () => {
    expect(originAllowed('not-a-url', 'https://car.example.com/api/scan/x', cfg)).toBe(false);
  });

  it('request.text() 抛异常 → 当成空 body（不让整条请求变 500）', async () => {
    const req = {
      text: async () => {
        throw new Error('stream aborted');
      },
    };
    await expect(readJson(req)).resolves.toEqual({});
  });
});

describe('坏数据 404（不是 500）', () => {
  it('二维码指向的车主记录已消失 → 404 车主不存在', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    await h.kv.delete(KEYS.owner(token));
    const r = await h.call('GET', `/api/scan/${scanId}`);
    expect(r.status).toBe(404);
    expect(r.data.detail).toBe('车主不存在');
  });

  it('/api/qr 用没注册过的 token → 404；只配 webhook 时 channels 只有 webhook', async () => {
    const h = makeHarness();
    expect((await h.call('GET', '/api/qr/nosuchtoken')).status).toBe(404);

    const reg = await h.call('POST', '/api/register', {
      body: { name: '李四', webhook_url: 'https://hook.example/x', license_plates: ['粤B54321'] },
      headers: { 'CF-IPCountry': 'CN', 'CF-Connecting-IP': '10.0.0.10' },
    });
    expect(reg.status).toBe(200);
    const qr = await h.call('GET', `/api/qr/${reg.data.token}`);
    expect(qr.status).toBe(200);
    expect(qr.data.channels).toEqual(['webhook']);
  });

  it('通知请求既没 scan_id 也没 token → 404（不是 400）', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/notify', {
      body: { scenario: '小区' },
      headers: { 'CF-Connecting-IP': '10.0.0.11' },
    });
    expect(r.status).toBe(404);
    expect(r.data.detail).toBe('二维码无效或车主不存在');
  });

  it('投递错误串认不出来 → 原因码归一成 failed（不把内部错误抛给扫码者）', async () => {
    const h = makeHarness();
    await h.kv.put(
      KEYS.notif('nid1'),
      JSON.stringify({
        id: 'nid1',
        status: 'failed',
        scenario: '小区',
        delivery: [{ type: 'bark', ok: false, error: 'weird-internal-error' }],
      }),
    );
    const r = await h.call('GET', '/api/status/nid1');
    expect(r.status).toBe(200);
    expect(r.data.delivery.reasons).toEqual(['failed']);
    expect(JSON.stringify(r.data)).not.toContain('weird-internal-error');
  });
});
