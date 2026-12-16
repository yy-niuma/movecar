import { describe, expect, it } from 'vitest';
import { KVStore, KEYS } from '../src/lib/kvstore.js';
import { makeHarness, registerOwner } from './helpers.js';

/** 从 KV 里把某条通知记录的确认 key 拿出来（测试专用捷径；真实流程里只有推送里有）。 */
async function confirmKeyOf(h, notifId) {
  const rec = JSON.parse(await h.kv.get(KEYS.notif(notifId)));
  return rec.confirmed_key;
}

describe('车主自助管理 /api/owner/{token}', () => {
  it('GET 回自己的配置（含 scan_id 与渠道列表），未知 token 404', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    const r = await h.call('GET', `/api/owner/${token}`);
    expect(r.status).toBe(200);
    expect(r.data.name).toBe('张三');
    expect(r.data.license_plates).toEqual(['粤B12345']);
    expect(r.data.scan_id).toBe(scanId);
    expect(r.data.channels).toEqual(['bark']);
    expect(r.headers.get('Cache-Control')).toBe('no-store');
    expect((await h.call('GET', '/api/owner/nosuchtoken12345')).status).toBe(404);
  });

  it('POST 局部更新：只改称呼，其它字段不动', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    const r = await h.call('POST', `/api/owner/${token}`, { body: { name: '李四' } });
    expect(r.status).toBe(200);
    expect(r.data.name).toBe('李四');
    expect(r.data.license_plates).toEqual(['粤B12345']);
    expect(r.data.bark_key).toBe('testbarkkey123456');
    expect(r.data.updated_at).toBeTruthy();
  });

  it('换 Bark Key：索引跟着换（旧索引删掉、新索引指向同一 token）', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h, { bark_key: 'oldbarkkey12345' });
    const r = await h.call('POST', `/api/owner/${token}`, { body: { bark_key: 'newbarkkey98765' } });
    expect(r.status).toBe(200);
    expect(await h.kv.get(KEYS.ownerByBark('oldbarkkey12345'))).toBeNull();
    expect(await h.kv.get(KEYS.ownerByBark('newbarkkey98765'))).toBe(token);
  });

  it('换成别人的 Bark Key 会被拒（它是投递凭据）', async () => {
    const h = makeHarness();
    const first = await registerOwner(h, { bark_key: 'barkkeyAAAAAA' });
    const second = await h.call('POST', '/api/register', {
      headers: { 'CF-Connecting-IP': '10.0.0.7' },
      body: { name: '李四', bark_key: 'barkkeyBBBBBB', license_plates: ['粤B54321'] },
    });
    const r = await h.call('POST', `/api/owner/${second.data.token}`, { body: { bark_key: 'barkkeyAAAAAA' } });
    expect(r.status).toBe(400);
    expect(r.data.detail).toContain('Bark Key');
    // 两个记录都没被改坏
    expect((await new KVStore(h.kv).getOwner(first.token)).bark_key).toBe('barkkeyAAAAAA');
  });

  it('校验复用注册规则：车牌格式错 / 两个渠道都清空都会被拒', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    const bad1 = await h.call('POST', `/api/owner/${token}`, { body: { license_plates: ['12345'] } });
    expect(bad1.status).toBe(400);
    expect(bad1.data.detail).toContain('车牌格式不对');

    const bad2 = await h.call('POST', `/api/owner/${token}`, { body: { bark_key: '', webhook_url: '' } });
    expect(bad2.status).toBe(400);
    expect(bad2.data.detail).toContain('通知渠道');

    // 换成 webhook 渠道（Bark 留空）是合法的
    const ok = await h.call('POST', `/api/owner/${token}`, {
      body: { bark_key: '', webhook_url: 'https://ntfy.sh/mytopic' },
    });
    expect(ok.status).toBe(200);
    expect(ok.data.channels).toEqual(['webhook']);
    expect(await h.kv.get(KEYS.ownerByBark('testbarkkey123456'))).toBeNull();
  });
});

describe('删除我的数据 /api/owner/{token}/delete', () => {
  it('不带 confirm:true 一律拒绝（防误触 / 防被预取误删）', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    const r = await h.call('POST', `/api/owner/${token}/delete`, { body: {} });
    expect(r.status).toBe(400);
    expect((await new KVStore(h.kv).getOwner(token)).token).toBe(token);
  });

  it('确认删除后：owner / owner_bark / scan / history / notif / notif_key 全部清掉', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '7.7.7.1' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    const history = await new KVStore(h.kv).getHistory(token);
    expect(history.length).toBe(1);
    const notifId = history[0].id;
    const confirmKey = await confirmKeyOf(h, notifId);

    const r = await h.call('POST', `/api/owner/${token}/delete`, { body: { confirm: true } });
    expect(r.status).toBe(200);
    expect(r.data.purged_notifications).toBe(1);

    expect(await h.kv.get(KEYS.owner(token))).toBeNull();
    expect(await h.kv.get(KEYS.ownerByBark('testbarkkey123456'))).toBeNull();
    expect(await h.kv.get(KEYS.scan(scanId))).toBeNull();
    expect(await h.kv.get(KEYS.history(token))).toBeNull();
    expect(await h.kv.get(KEYS.notif(notifId))).toBeNull();
    expect(await h.kv.get(KEYS.notifKey(confirmKey))).toBeNull();

    // 二维码立即失效
    expect((await h.call('GET', `/api/scan/${scanId}`)).status).toBe(404);
    // 确认链接也跟着失效
    expect((await h.call('GET', `/api/status/key/${confirmKey}`)).status).toBe(404);
    // 再删一次 → 404（已经不在了）
    expect((await h.call('POST', `/api/owner/${token}/delete`, { body: { confirm: true } })).status).toBe(404);
  });
});

describe('拒绝后的二次触达（再提醒一次）', () => {
  it('车主拒绝 → 扫码者能再提醒一次（标题带「再次提醒」），第二次就不行了', async () => {
    const h = makeHarness();
    const { scanId, token } = await registerOwner(h);
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '8.8.4.1' },
      body: { scan_id: scanId, scenario: '路边', user_lat: 22.5, user_lon: 114.0 },
    });
    const pendingId = sent.data.pending_id;
    expect(h.outbound.length).toBe(1);

    // 车主点「暂时不便」
    await h.call('POST', `/api/reject/${await confirmKeyOf(h, pendingId)}`);
    expect(JSON.parse(await h.kv.get(KEYS.notif(pendingId))).status).toBe('rejected');

    // 等过 IP 冷却（5 分钟）后再点「再提醒车主一次」
    h.clock.now += 6 * 60 * 1000;
    const nudge = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '8.8.4.1' },
      body: { pending_id: pendingId },
    });
    expect(nudge.status).toBe(200);
    expect(nudge.data.success).toBe(true);
    expect(nudge.data.nudged).toBe(true);
    expect(h.outbound.length).toBe(2);
    expect(decodeURIComponent(h.outbound[1].url)).toContain('再次提醒');
    const rec = JSON.parse(await h.kv.get(KEYS.notif(pendingId)));
    expect(rec.status).toBe('pending');
    expect(rec.nudge_count).toBe(1);
    // 再提醒也记历史
    expect((await new KVStore(h.kv).getHistory(token)).length).toBe(2);

    // 车主再拒一次 → 再点「再提醒」就被挡下
    await h.call('POST', `/api/reject/${await confirmKeyOf(h, pendingId)}`);
    h.clock.now += 6 * 60 * 1000;
    const again = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '8.8.4.1' },
      body: { pending_id: pendingId },
    });
    expect(again.status).toBe(429);
    expect(again.data.reason).toBe('nudge_limit');
    expect(h.outbound.length).toBe(2);
  });

  it('再提醒照样吃 IP 冷却（连点两下不会推两条）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '8.8.4.2' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    const pendingId = sent.data.pending_id;
    await h.call('POST', `/api/reject/${await confirmKeyOf(h, pendingId)}`);

    // 冷却期内立刻再提醒 → 429 requester_cooldown
    const blocked = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '8.8.4.2' },
      body: { pending_id: pendingId },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.data.reason).toBe('requester_cooldown');
    expect(h.outbound.length).toBe(1);
  });

  it('正常等待中的通知不会被当成「再提醒」（重复 POST 只是「已处理」）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const sent = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '8.8.4.3' },
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    const pendingId = sent.data.pending_id;
    h.clock.now += 6 * 60 * 1000;
    const again = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '8.8.4.3' },
      body: { pending_id: pendingId },
    });
    expect(again.status).toBe(200);
    expect(again.data.message).toBe('已处理');
    expect(again.data.nudged).toBeUndefined();
    expect(h.outbound.length).toBe(1);
  });
});
