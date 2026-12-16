import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';
import { KVStore, KEYS } from '../src/lib/kvstore.js';

describe('POST /api/register', () => {
  it('能注册成功并返回 token / scan_id', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/register', {
      body: { name: '张三', bark_key: 'barkkey123456', license_plates: ['粤B12345'] },
    });
    expect(r.status).toBe(200);
    expect(r.data.token).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(r.data.scan_id).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(r.data.channels).toEqual(['bark']);
  });

  it('注册只写 4 个 KV 键，其中没有 owner_plate:（车牌索引已删，省写额度）', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    const keys = h.kv.keys();
    expect(keys.length).toBe(4);
    expect(keys.filter((k) => k.startsWith('owner_plate:'))).toEqual([]);
    expect(keys.filter((k) => k === `owner:${token}`).length).toBe(1);
    expect(keys.filter((k) => k.startsWith('rl:reg:')).length).toBe(1);
    // 车牌只存在 owner 记录里
    expect((await new KVStore(h.kv).getOwner(token)).license_plates).toEqual(['粤B12345']);
  });

  it('同一车牌可被多位车主注册，且响应完全一致（没有「车牌在不在用」的探测口子）', async () => {
    const h = makeHarness();
    const first = await registerOwner(h, { bark_key: 'barkkeyAAAAAA', license_plates: ['粤B12345'] });

    const second = await h.call('POST', '/api/register', {
      headers: { 'CF-Connecting-IP': '10.0.0.8' },
      body: { name: '李四', bark_key: 'barkkeyBBBBBB', license_plates: ['粤B12345'] },
    });
    expect(second.status).toBe(200);
    // 各自用自己的 token / scan_id，互不影响
    expect(second.data.token).not.toBe(first.token);
    expect(second.data.scan_id).not.toBe(first.scanId);
    expect(Object.keys(second.data).sort()).toEqual(['channels', 'message', 'name', 'scan_id', 'token']);
    // 两个二维码各自解析回自己的车主，互不干扰
    const store = new KVStore(h.kv);
    expect((await store.getScan(first.scanId)).owner_token).toBe(first.token);
    expect((await store.getScan(second.data.scan_id)).owner_token).toBe(second.data.token);
  });

  it('同一 IP 每小时注册次数上限，被挡的请求不写 KV', async () => {
    const h = makeHarness({ env: { MAX_REGISTER_PER_HOUR_PER_IP: '2' } });
    for (const i of ['1', '2']) {
      const r = await h.call('POST', '/api/register', {
        headers: { 'CF-Connecting-IP': '9.9.9.1' },
        body: { name: `车主${i}`, bark_key: `barkLimitA${i}`, license_plates: [`粤B1000${i}`] },
      });
      expect(r.status).toBe(200);
    }
    const keysBefore = h.kv.keys().length;
    const blocked = await h.call('POST', '/api/register', {
      headers: { 'CF-Connecting-IP': '9.9.9.1' },
      body: { name: '第三个', bark_key: 'barkLimitA3', license_plates: ['粤B10003'] },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.data.reason).toBe('register_hourly_quota');
    // 只读不写：KV 键数没变（刷接口烧不掉写额度）
    expect(h.kv.keys().length).toBe(keysBefore);
  });

  it('同一 Bark Key 重复注册会被挡下', async () => {
    const h = makeHarness();
    await registerOwner(h, { bark_key: 'samebarkkey1', license_plates: ['粤B12345'] });
    const r = await h.call('POST', '/api/register', {
      body: { name: '李四', bark_key: 'samebarkkey1', license_plates: ['粤B54321'] },
    });
    expect(r.status).toBe(400);
    expect(r.data.detail).toContain('Bark Key');
  });

  it('一个车主可绑多个车牌（存在 owner 记录里），也支持新能源 8 位车牌', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h, { license_plates: ['粤B12345', '粤BD12345', '京A00001'] });
    expect((await new KVStore(h.kv).getOwner(token)).license_plates).toEqual(['粤B12345', '粤BD12345', '京A00001']);
  });

  it('缺 name / 缺车牌 / 车牌格式错都返回 400 且不写 KV', async () => {
    const h = makeHarness();
    const cases = [
      [{ bark_key: 'barkkey123456', license_plates: ['粤B12345'] }, '请填写称呼'],
      [{ name: '张三', bark_key: 'barkkey123456', license_plates: [] }, '至少填写一个车牌'],
      [{ name: '张三', bark_key: 'barkkey123456', license_plates: ['12345'] }, '车牌格式不对'],
      [{ name: '张三', bark_key: 'x', license_plates: ['粤B12345'] }, 'Bark Key 格式不对'],
      [{ name: '张三', license_plates: ['粤B12345'] }, '通知渠道'],
    ];
    for (const [body, needle] of cases) {
      const r = await h.call('POST', '/api/register', { body });
      expect(r.status).toBe(400);
      expect(r.data.detail).toContain(needle);
    }
    expect(h.kv.keys().length).toBe(0);
  });

  it('车牌数量超过 MAX_PLATES 会被拒（服务端校验）', async () => {
    const h = makeHarness({ env: { MAX_PLATES: '2' } });
    const r = await h.call('POST', '/api/register', {
      body: {
        name: '张三',
        bark_key: 'barkkey123456',
        license_plates: ['粤B12345', '粤B12346', '粤B12347'],
      },
    });
    expect(r.status).toBe(400);
    expect(r.data.detail).toContain('最多绑定 2 个车牌');
  });

  it('只填 Webhook 也能注册（Android 车主没有 Bark 的解法）', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/register', {
      body: {
        name: '李四',
        webhook_url: 'https://ntfy.sh/mytopic',
        license_plates: ['沪A88888'],
      },
    });
    expect(r.status).toBe(200);
    expect(r.data.channels).toEqual(['webhook']);
  });

  it('Webhook 地址必须是 https（拒绝 http / 非法 URL）', async () => {
    const h = makeHarness();
    for (const url of ['http://ntfy.sh/x', 'ftp://x.sh/y', 'not-a-url']) {
      const r = await h.call('POST', '/api/register', {
        body: { name: '李四', webhook_url: url, license_plates: ['沪A88888'] },
      });
      expect(r.status).toBe(400);
    }
  });

  it('Bark Key 可以直接粘贴整条 URL（https://api.day.app/xxxx）', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/register', {
      body: {
        name: '张三',
        bark_key: 'https://api.day.app/pastedkey9999',
        license_plates: ['粤B12345'],
      },
    });
    expect(r.status).toBe(200);
    expect(await h.kv.get(KEYS.ownerByBark('pastedkey9999'))).toBe(r.data.token);
  });

  it('开户时写 scan: 记录，扫码流程才拿得到车主', async () => {
    const h = makeHarness();
    const { scanId, token } = await registerOwner(h);
    const scan = JSON.parse(await h.kv.get(KEYS.scan(scanId)));
    expect(scan.owner_token).toBe(token);
    expect(scan.active).toBe(true);
  });
});
