import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';

const ip = (addr) => ({ 'CF-Connecting-IP': addr });

describe('POST /api/notify —— 正常路径', () => {
  it('扫码 + 定位：立刻投递 Bark，落库 pending，记历史，占当天额度', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);

    const r = await h.call('POST', '/api/notify', {
      headers: ip('1.1.1.1'),
      body: {
        scan_id: scanId,
        scenario: '路边',
        message: '挡在出口了',
        car_plate: '粤B54321',
        user_lat: 22.5431,
        user_lon: 114.0579,
      },
    });

    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);

    const url = h.outbound[0].url;
    expect(url).toContain('api.day.app/testbarkkey123456');
    expect(decodeURIComponent(url)).toContain('被挡:粤B54321');
    expect(decodeURIComponent(url)).toContain('22.5431,114.0579');
    expect(decodeURIComponent(url)).toContain('/confirm?key=');
    // 场景默认紧急度 路边=high → anticipate
    expect(url).toContain('sound=anticipate');

    const notif = JSON.parse(await h.kv.get(`notif:${r.data.pending_id}`));
    expect(notif.status).toBe('pending');
    expect(notif.token).toBe(token);
    expect(notif.success).toBe(true);

    const history = JSON.parse(await h.kv.get(`history:${token}`));
    expect(history.length).toBe(1);
    expect(history[0].success).toBe(1);
  });

  it('紧急度可由请求指定，并且只接受白名单档位', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: ip('1.1.1.2'),
      body: { scan_id: scanId, scenario: '小区', urgency: 'critical', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.status).toBe(200);
    expect(h.outbound[0].url).toContain('sound=alarm');

    // 非法 urgency 不会报错，回落成场景默认（小区=low → static）
    const r2 = await h.call('POST', '/api/notify', {
      headers: ip('1.1.1.3'),
      body: { scan_id: scanId, scenario: '小区', urgency: '不存在的档位', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r2.status).toBe(200);
    expect(h.outbound[1].url).toContain('sound=static');
  });

  it('旧二维码里的 token 写法仍然可用（兼容已打印的贴纸）', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: ip('1.1.1.4'),
      body: { token, scenario: '商场', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  it('scan_id 不存在 / 已禁用 → 404，不发任何推送', async () => {
    const h = makeHarness();
    await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: ip('1.1.1.5'),
      body: { scan_id: 'nope1234', scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.status).toBe(404);
    expect(h.outbound.length).toBe(0);
  });

  it('场景不在白名单 → 400', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: ip('1.1.1.6'),
      body: { scan_id: scanId, scenario: '外太空' },
    });
    expect(r.status).toBe(400);
    expect(r.data.detail).toContain('无效场景');
  });
});

describe('POST /api/notify —— 无定位时的 30 秒防骚扰', () => {
  it('首次调用只创建 waiting 记录，不推送；到点后 POST pending_id 才真发', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);

    const first = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.1'),
      body: { scan_id: scanId, scenario: '小区', car_plate: '粤B54321' },
    });
    expect(first.status).toBe(200);
    expect(first.data.status).toBe('waiting_confirmation');
    expect(first.data.remaining_seconds).toBe(30);
    expect(h.outbound.length).toBe(0);

    const pendingId = first.data.pending_id;
    const notif = JSON.parse(await h.kv.get(`notif:${pendingId}`));
    expect(notif.status).toBe('waiting_confirmation');
    expect(notif.wait_until).toBeTruthy();

    // 时间没到就想提前发 → 429
    const early = await h.call('POST', '/api/notify', { headers: ip('2.2.2.1'), body: { pending_id: pendingId } });
    expect(early.status).toBe(429);
    expect(early.data.detail).toContain('还需等待');
    expect(h.outbound.length).toBe(0);

    // 到点
    h.clock.now += 31_000;
    const sent = await h.call('POST', '/api/notify', { headers: ip('2.2.2.1'), body: { pending_id: pendingId } });
    expect(sent.status).toBe(200);
    expect(sent.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);

    const after = JSON.parse(await h.kv.get(`notif:${pendingId}`));
    expect(after.status).toBe('pending');
  });

  it('重复 POST pending_id 不会重复推送（幂等）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const first = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.2'),
      body: { scan_id: scanId, scenario: '小区' },
    });
    h.clock.now += 31_000;
    await h.call('POST', '/api/notify', { body: { pending_id: first.data.pending_id } });
    const again = await h.call('POST', '/api/notify', { body: { pending_id: first.data.pending_id } });
    expect(again.status).toBe(200);
    expect(again.data.message).toBe('已处理');
    expect(h.outbound.length).toBe(1);
  });

  it('pending_id 不存在 → 404', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/notify', { body: { pending_id: 'no-such-id' } });
    expect(r.status).toBe(404);
  });

  it('无定位时只给了一半坐标，也算没有定位（不会拼出 0,114.0 这种垃圾位置）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.3'),
      body: { scan_id: scanId, scenario: '小区', user_lat: 0, user_lon: 114.0 },
    });
    expect(r.data.status).toBe('waiting_confirmation');
  });
});

describe('POST /api/notify —— 限流（IP 冷却 + IP 小时上限 + 车主日额度）', () => {
  it('同一 IP 对同一车主 5 分钟内只能发一次（第二次 429，不再打 Bark）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const body = { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 };

    const first = await h.call('POST', '/api/notify', { headers: ip('3.3.3.1'), body });
    expect(first.status).toBe(200);
    const second = await h.call('POST', '/api/notify', { headers: ip('3.3.3.1'), body });
    expect(second.status).toBe(429);
    expect(second.data.reason).toBe('requester_cooldown');
    expect(h.outbound.length).toBe(1);

    // 换个 IP 就是另一位请求方，不受影响
    const other = await h.call('POST', '/api/notify', { headers: ip('3.3.3.2'), body });
    expect(other.status).toBe(200);
    expect(h.outbound.length).toBe(2);

    // 冷却过后（默认 5 分钟）可以再发
    h.clock.now += 5 * 60_000 + 1000;
    const later = await h.call('POST', '/api/notify', { headers: ip('3.3.3.1'), body });
    expect(later.status).toBe(200);
  });

  it('同一 IP 每小时总量上限（防跨车主扫射）', async () => {
    const h = makeHarness({ env: { MAX_PER_HOUR_PER_IP: '2' } });
    const a = await registerOwner(h, { bark_key: 'barkAAAAAAAAA1', license_plates: ['粤B10001'] });
    const b = await registerOwner(h, { bark_key: 'barkBBBBBBBBB1', license_plates: ['粤B10002'] });
    const c = await registerOwner(h, { bark_key: 'barkCCCCCCCCC1', license_plates: ['粤B10003'] });

    for (const scan of [a.scanId, b.scanId]) {
      const r = await h.call('POST', '/api/notify', {
        headers: ip('4.4.4.1'),
        body: { scan_id: scan, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
      });
      expect(r.status).toBe(200);
    }
    const third = await h.call('POST', '/api/notify', {
      headers: ip('4.4.4.1'),
      body: { scan_id: c.scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(third.status).toBe(429);
    expect(third.data.reason).toBe('ip_hourly_quota');
  });

  it('车主每天上限：MAX_PER_DAY=1 时第二位请求方也会被挡住（额度是车主的）', async () => {
    const h = makeHarness({ env: { MAX_PER_DAY: '1' } });
    const { scanId } = await registerOwner(h);
    const body = { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 };

    const first = await h.call('POST', '/api/notify', { headers: ip('5.5.5.1'), body });
    expect(first.status).toBe(200);

    const second = await h.call('POST', '/api/notify', { headers: ip('5.5.5.2'), body });
    expect(second.status).toBe(429);
    expect(second.data.reason).toBe('owner_daily_quota');
    expect(h.outbound.length).toBe(1);

    // 跨天（UTC 日期变了）额度重置
    h.clock.now += 24 * 3600 * 1000;
    const nextDay = await h.call('POST', '/api/notify', { headers: ip('5.5.5.2'), body });
    expect(nextDay.status).toBe(200);
  });

  it('投递失败不占车主当天额度', async () => {
    const h = makeHarness({
      env: { MAX_PER_DAY: '1' },
      respond: async () => new Response('boom', { status: 500 }),
    });
    const { scanId } = await registerOwner(h);
    const body = { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 };

    const first = await h.call('POST', '/api/notify', { headers: ip('6.6.6.1'), body });
    expect(first.status).toBe(200);
    expect(first.data.success).toBe(false);
    expect(first.data.message).toContain('推送失败');

    const second = await h.call('POST', '/api/notify', { headers: ip('6.6.6.2'), body });
    expect(second.status).toBe(200);
  });
});

describe('POST /api/notify —— 渠道（新增 Webhook / ntfy）', () => {
  it('只配 Webhook 的车主：推 JSON 到该地址', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h, {
      bark_key: '',
      webhook_url: 'https://ntfy.sh/movecar-topic',
      license_plates: ['沪A88888'],
    });

    const r = await h.call('POST', '/api/notify', {
      headers: ip('7.7.7.1'),
      body: { scan_id: scanId, scenario: '地下车库', message: '挡路了', user_lat: 31.23, user_lon: 121.47 },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);
    expect(h.outbound[0].url).toBe('https://ntfy.sh/movecar-topic');
    expect(h.outbound[0].init.method).toBe('POST');
    const payload = JSON.parse(h.outbound[0].init.body);
    expect(payload.title).toContain('地下车库');
    expect(payload.scenario).toBe('地下车库');
    expect(payload.confirm_url).toContain('/confirm?key=');
  });

  it('Bark 挂了但 Webhook 通 → 仍然算送达（多渠道降级）', async () => {
    const h = makeHarness({
      respond: async (url) =>
        url.includes('api.day.app')
          ? new Response('err', { status: 500 })
          : new Response('ok', { status: 200 }),
    });
    const { scanId } = await registerOwner(h, {
      bark_key: 'barkkey123456',
      webhook_url: 'https://ntfy.sh/movecar-topic',
    });

    const r = await h.call('POST', '/api/notify', {
      headers: ip('7.7.7.2'),
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.data.success).toBe(true);
    expect(h.outbound.length).toBe(2);
    const notif = JSON.parse(await h.kv.get(`notif:${r.data.pending_id}`));
    expect(notif.delivery.map((d) => d.type)).toEqual(['bark', 'webhook']);
    expect(notif.delivery[0].ok).toBe(false);
    expect(notif.delivery[1].ok).toBe(true);
  });

  it('Bark 抛异常（网络/timeout）不炸接口，只记失败', async () => {
    const h = makeHarness({
      respond: async () => {
        throw new Error('network down');
      },
    });
    const { scanId } = await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: ip('7.7.7.3'),
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(false);
    const notif = JSON.parse(await h.kv.get(`notif:${r.data.pending_id}`));
    expect(notif.status).toBe('failed');
    expect(notif.delivery[0].ok).toBe(false);
  });

  it('老车主记录里 bark_key 存的是整条 URL 时照样能推', async () => {
    const h = makeHarness();
    await h.kv.put(
      'owner:legacytoken12345',
      JSON.stringify({
        token: 'legacytoken12345',
        name: '老车主',
        bark_key: 'https://api.day.app/legacyKey777',
        license_plates: ['粤B00001'],
        created_at: '2026-01-01T00:00:00.000Z',
      }),
    );
    await h.kv.put('scan:legacy01', JSON.stringify({ scan_id: 'legacy01', owner_token: 'legacytoken12345', active: true }));

    const r = await h.call('POST', '/api/notify', {
      headers: ip('7.7.7.4'),
      body: { scan_id: 'legacy01', scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.data.success).toBe(true);
    expect(h.outbound[0].url).toContain('https://api.day.app/legacyKey777/');
  });
});

describe('POST /api/notify —— 输入净化', () => {
  it('message 里的控制字符被清掉，超长被截断；非法车牌被丢弃', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const r = await h.call('POST', '/api/notify', {
      headers: ip('8.8.8.1'),
      body: {
        scan_id: scanId,
        scenario: '小区',
        message: '你好\u0000\u0007世界' + '啊'.repeat(300),
        car_plate: '<script>alert(1)</script>',
        user_lat: 22.5,
        user_lon: 114.0,
      },
    });
    expect(r.status).toBe(200);
    const notif = JSON.parse(await h.kv.get(`notif:${r.data.pending_id}`));
    expect(notif.message.length).toBeLessThanOrEqual(120);
    expect(notif.message).not.toContain('\u0000');
    expect(notif.car_plate).toBe('');
  });

  it('非 JSON body / 超大 body 不会 500', async () => {
    const h = makeHarness();
    const bad = await h.call('POST', '/api/notify', { body: 'not json at all' });
    expect(bad.status).toBe(400);

    const huge = await h.call('POST', '/api/notify', {
      body: JSON.stringify({ scenario: '小区', pad: 'x'.repeat(9000) }),
    });
    expect(huge.status).toBe(400);
  });
});
