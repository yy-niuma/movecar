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

  it('KVStore 必须定义 getOwnerByPlate / setOwnerPlate', () => {
    for (const name of ['getOwnerByPlate', 'setOwnerPlate']) {
      expect(typeof KVStore.prototype[name]).toBe('function');
    }
  });

  it('写入 owner_plate: 索引，且能按车牌反查', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    expect(await h.kv.get(KEYS.ownerByPlate('粤B12345'))).toBe(token);
    const store = new KVStore(h.kv);
    expect((await store.getOwnerByPlate('粤B12345')).token).toBe(token);
  });

  it('同一车牌重复注册会被挡下（不会覆盖前一位车主）', async () => {
    const h = makeHarness();
    await registerOwner(h, { bark_key: 'barkkeyAAAAAA', license_plates: ['粤B12345'] });
    const r = await h.call('POST', '/api/register', {
      body: { name: '李四', bark_key: 'barkkeyBBBBBB', license_plates: ['粤B12345'] },
    });
    expect(r.status).toBe(400);
    expect(r.data.detail).toContain('粤B12345');
    expect(await h.kv.get(KEYS.ownerByPlate('粤B12345'))).toBeTruthy();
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

  it('一个车主可绑多个车牌（每个都建索引），也支持新能源 8 位车牌', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h, { license_plates: ['粤B12345', '粤BD12345', '京A00001'] });
    for (const plate of ['粤B12345', '粤BD12345', '京A00001']) {
      expect(await h.kv.get(KEYS.ownerByPlate(plate))).toBe(token);
    }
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
