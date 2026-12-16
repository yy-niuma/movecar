import { describe, expect, it } from 'vitest';
import { MemoryKV, KVStore, KEYS, HISTORY_LIMIT, DEFAULT_NOTIF_TTL_SECONDS } from '../src/lib/kvstore.js';

function store(nowRef) {
  const kv = new MemoryKV(() => nowRef.now);
  return { kv, store: new KVStore(kv) };
}

describe('KVStore 基础', () => {
  it('缺 KV 绑定直接报错（不静默）', () => {
    expect(() => new KVStore(undefined)).toThrow('SCAN_KV');
  });

  it('owner / owner_bark / owner_plate 三套索引互相对得上', async () => {
    const now = { now: 1_700_000_000_000 };
    const { kv, store: s } = store(now);
    const owner = { token: 'tok1', name: '张三', bark_key: 'bark123456', license_plates: ['粤B12345'] };
    await s.setOwner('tok1', owner);
    await s.setOwnerByBarkKey('bark123456', 'tok1');
    await s.setOwnerPlate('粤B12345', 'tok1');

    expect(await kv.get(KEYS.owner('tok1'))).toContain('张三');
    expect((await s.getOwnerByBarkKey('bark123456')).token).toBe('tok1');
    expect((await s.getOwnerByPlate('粤B12345')).token).toBe('tok1');
    expect(await s.getOwnerByPlate('粤B99999')).toBeNull();
    expect(await s.getOwnerByBarkKey('nope')).toBeNull();
  });

  it('坏 JSON 不抛异常，返回 null', async () => {
    const now = { now: 1_700_000_000_000 };
    const { kv, store: s } = store(now);
    await kv.put('owner:broken', '{not json');
    expect(await s.getOwner('broken')).toBeNull();
  });
});

describe('通知 TTL（写通知必须带 expirationTtl）', () => {
  it('不传 ttl 时也有 7 天 TTL，不会永久留存', async () => {
    const now = { now: 1_700_000_000_000 };
    const { kv, store: s } = store(now);
    await s.setNotification('id1', { status: 'waiting_confirmation' });
    expect(await kv.get('notif:id1')).toBeTruthy();

    now.now += (DEFAULT_NOTIF_TTL_SECONDS + 10) * 1000;
    expect(await kv.get('notif:id1')).toBeNull();
  });

  it('显式 ttl 生效（confirm 用 24h）', async () => {
    const now = { now: 1_700_000_000_000 };
    const { kv, store: s } = store(now);
    await s.setNotification('id2', { status: 'confirmed' }, 3600);
    expect(await kv.get('notif:id2')).toBeTruthy();
    now.now += 3700 * 1000;
    expect(await kv.get('notif:id2')).toBeNull();
  });

  it('notif_key 与通知一起过期', async () => {
    const now = { now: 1_700_000_000_000 };
    const { kv, store: s } = store(now);
    await s.setNotification('id3', { status: 'pending' }, 600);
    await s.setNotificationKey('key3', 'id3', 600);
    expect((await s.getNotificationByKey('key3')).status).toBe('pending');
    now.now += 700 * 1000;
    expect(await s.getNotificationByKey('key3')).toBeNull();
    expect(await kv.get(KEYS.notifKey('key3'))).toBeNull();
  });

  it('ttl 小于 60 秒会被抬到 60 秒（KV 不接受更小的 expirationTtl）', async () => {
    const now = { now: 1_700_000_000_000 };
    const { kv, store: s } = store(now);
    await s.setNotification('id4', {}, 5);
    now.now += 61 * 1000;
    expect(await kv.get('notif:id4')).toBeNull();
  });
});

describe('限流计数器', () => {
  it('当天已送达条数从 history 里数（只算 success=1 且落在当天窗口内）', async () => {
    const now = { now: 1_700_000_000_000 };
    const { store: s } = store(now);
    const dayStart16 = Date.parse('2026-12-16T00:00:00+08:00');
    const dayStart15 = Date.parse('2026-12-15T00:00:00+08:00');

    expect(await s.countDeliveredSince('tok', dayStart16)).toBe(0);
    await s.appendHistory('tok', { id: 'a', success: 1, pushed_at: '2026-12-16T01:00:00.000Z' });
    await s.appendHistory('tok', { id: 'b', success: 0, pushed_at: '2026-12-16T02:00:00.000Z' });
    await s.appendHistory('tok', { id: 'c', success: 1, pushed_at: '2026-12-15T15:00:00.000Z' });

    // 12-16 窗口里只有 a（b 是失败，c 落在 12-15）
    expect(await s.countDeliveredSince('tok', dayStart16)).toBe(1);
    expect(await s.countDeliveredSince('tok', dayStart15)).toBe(2);
  });

  it('小时计数与冷却时间独立存取', async () => {
    const now = { now: 1_700_000_000_000 };
    const { kv, store: s } = store(now);
    expect(await s.incrHourlyCount('1.1.1.1', '2026-12-16T05')).toBe(1);
    expect(await s.getHourlyCount('1.1.1.1', '2026-12-16T05')).toBe(1);
    await s.setCooldownUntil('1.1.1.1', 'tok', now.now + 300_000, 360);
    expect(await s.getCooldownUntil('1.1.1.1', 'tok')).toBe(now.now + 300_000);
    expect(await s.getCooldownUntil('2.2.2.2', 'tok')).toBe(0);
    now.now += 400 * 1000;
    expect(await kv.get(KEYS.cooldown('1.1.1.1', 'tok'))).toBeNull();
  });
});

describe('历史', () => {
  it('最新在前，最多 50 条', async () => {
    const now = { now: 1_700_000_000_000 };
    const { store: s } = store(now);
    for (let i = 0; i < HISTORY_LIMIT + 5; i += 1) {
      await s.appendHistory('tok', { id: `id${i}` });
    }
    const list = await s.getHistory('tok');
    expect(list.length).toBe(HISTORY_LIMIT);
    expect(list[0].id).toBe(`id${HISTORY_LIMIT + 4}`);
  });

  it('没有历史时返回空数组而非 null', async () => {
    const now = { now: 1_700_000_000_000 };
    const { store: s } = store(now);
    expect(await s.getHistory('nothing')).toEqual([]);
  });
});
