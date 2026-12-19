import { describe, expect, it } from 'vitest';
import { hourKey, dayStartMs, clientIp } from '../src/lib/ratelimit.js';
import { memLimitAllowed, resetMemLimits } from '../src/lib/memlimit.js';
import { makeHarness, registerOwner } from './helpers.js';

describe('限流时间桶按 UTC+8 切分', () => {
  it('UTC 15:30 = 北京 23:30（当天）；UTC 16:30 = 北京次日 00:30', () => {
    const utc1530 = Date.parse('2026-12-16T15:30:00Z');
    const utc1630 = Date.parse('2026-12-16T16:30:00Z');
    // 北京 12-16 00:00 == UTC 12-15 16:00；跨过北京零点后「当天」的起点跳到下一天
    expect(new Date(dayStartMs(utc1530)).toISOString()).toBe('2026-12-15T16:00:00.000Z');
    expect(new Date(dayStartMs(utc1630)).toISOString()).toBe('2026-12-16T16:00:00.000Z');
    expect(hourKey(utc1630)).toBe('2026-12-17T00');
    // 偏移可配（传 0 就是 UTC 口径）
    expect(new Date(dayStartMs(utc1630, 0)).toISOString()).toBe('2026-12-16T00:00:00.000Z');
  });

  it('车主日额度在北京时间零点重置，不是 UTC 零点（= 北京时间早上 8 点）', async () => {
    const h = makeHarness({ env: { MAX_PER_DAY: '1' } });
    const { scanId } = await registerOwner(h);
    const body = { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 };

    h.clock.now = Date.parse('2026-12-16T15:50:00Z'); // 北京 23:50
    expect((await h.call('POST', '/api/notify', { headers: { 'CF-Connecting-IP': '7.7.7.1' }, body })).status).toBe(200);

    // 20 分钟后（北京次日 00:10）额度应已重置；UTC 口径下此时还是「同一天」= 会被挡
    h.clock.now = Date.parse('2026-12-16T16:10:00Z');
    expect((await h.call('POST', '/api/notify', { headers: { 'CF-Connecting-IP': '7.7.7.2' }, body })).status).toBe(200);
  });
});

describe('clientIp 取 IP 的优先级', () => {
  const req = (headers) => new Request('https://x.example/api/scan/a', { headers });

  it('优先 CF-Connecting-IP', () => {
    expect(clientIp(req({ 'CF-Connecting-IP': '1.1.1.1', 'X-Forwarded-For': '9.9.9.9, 2.2.2.2' }))).toBe('1.1.1.1');
  });

  it('没有 CF-Connecting-IP 时取 XFF 最后一跳（第一跳是客户端自己能写的）', () => {
    expect(clientIp(req({ 'X-Forwarded-For': '9.9.9.9, 2.2.2.2' }))).toBe('2.2.2.2');
  });

  it('两个头都没有时给固定占位 IP', () => {
    expect(clientIp(req({}))).toBe('0.0.0.0');
  });
});

describe('读接口内存限流（零 KV 写）', () => {
  it('超过上限 → 429，且不产生任何 KV 写入', async () => {
    const h = makeHarness({ env: { MAX_SCAN_PER_HOUR_PER_IP: '2' } });
    const { scanId } = await registerOwner(h);
    const keysAfterRegister = h.kv.keys().length;

    for (let i = 0; i < 2; i += 1) {
      const ok = await h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-Connecting-IP': '5.5.5.5' } });
      expect(ok.status).toBe(200);
    }
    const blocked = await h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-Connecting-IP': '5.5.5.5' } });
    expect(blocked.status).toBe(429);
    expect(blocked.data.reason).toBe('read_rate_limited');
    // 只读：KV 键数量没变
    expect(h.kv.keys().length).toBe(keysAfterRegister);
    // 换个 IP 不受影响
    expect((await h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-Connecting-IP': '5.5.5.6' } })).status).toBe(200);
  });

  it('窗口过去后恢复（时间来自注入时钟）', async () => {
    const h = makeHarness({ env: { MAX_SCAN_PER_HOUR_PER_IP: '1' } });
    const { scanId } = await registerOwner(h);
    const call = () => h.call('GET', `/api/scan/${scanId}`, { headers: { 'CF-Connecting-IP': '6.6.6.1' } });
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(429);
    h.clock.now += 3600_000;
    expect((await call()).status).toBe(200);
  });

  it('memLimitAllowed 的窗口与上限语义', () => {
    resetMemLimits();
    const opts = { limit: 2, windowMs: 1000, nowMs: 0 };
    expect(memLimitAllowed('t', 'ip', opts)).toBe(true);
    expect(memLimitAllowed('t', 'ip', opts)).toBe(true);
    expect(memLimitAllowed('t', 'ip', opts)).toBe(false);
    expect(memLimitAllowed('t', 'ip', { ...opts, nowMs: 1000 })).toBe(true);
    expect(memLimitAllowed('t', 'ip', { ...opts, nowMs: 1000, limit: 0 })).toBe(true);
  });

  it('桶数量超上限时「先清空再记账」——清空后同 IP 重新拿到完整额度（不是白拒一次）', () => {
    resetMemLimits();
    const opts = { limit: 1, windowMs: 60_000, nowMs: 0 };
    // 10001 个不同 IP 把桶填到上限之上，下一次调用必然触发整体清空
    for (let i = 0; i < 10_001; i += 1) memLimitAllowed('bulk', `ip${i}`, opts);
    // 清空之后 ip0 应该是「没见过」的状态 → 放行；如果 clear 写在 get 之后，
    // 这里会拿旧 entry 判 count >= limit 而误拒。
    expect(memLimitAllowed('bulk', 'ip0', opts)).toBe(true);
  });
});
