import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';
import {
  parseHm,
  formatHm,
  muteConfigOf,
  inMuteWindow,
  muteEndMs,
  MUTE_DEFAULT,
} from '../src/lib/mute.js';
import { validateMute } from '../src/lib/validate.js';

const ip = (addr) => ({ 'CF-Connecting-IP': addr });

/** 本地（UTC+8）某天某时某分的绝对毫秒时间。 */
function atLocal(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour, minute) - 8 * 3_600_000;
}

describe('mute lib —— 时间解析', () => {
  it('parseHm/formatHm 往返，H:MM 与 HH:MM 都认，非法返回 null', () => {
    expect(parseHm('23:00')).toBe(23 * 60);
    expect(parseHm('7:05')).toBe(7 * 60 + 5);
    expect(parseHm(' 07:00 ')).toBe(7 * 60);
    expect(parseHm('24:00')).toBe(null);
    expect(parseHm('23:60')).toBe(null);
    expect(parseHm('2300')).toBe(null);
    expect(parseHm(undefined)).toBe(null);
    expect(formatHm(23 * 60)).toBe('23:00');
    expect(formatHm(7 * 60 + 5)).toBe('07:05');
    expect(formatHm(-5)).toBe('00:00');
    expect(formatHm(99999)).toBe('23:59');
  });

  it('muteConfigOf：老车主没有字段 → 关闭；非法时间 / 起止相同 → 当关闭处理', () => {
    expect(muteConfigOf({})).toEqual({ enabled: false, start: 23 * 60, end: 7 * 60 });
    expect(muteConfigOf(undefined).enabled).toBe(false);
    expect(muteConfigOf({ mute_enabled: true, mute_start: '22:00', mute_end: '06:00' })).toEqual({
      enabled: true,
      start: 22 * 60,
      end: 6 * 60,
    });
    // 脏数据不能把通知全吞掉：时间非法 / 起止相同一律当「关闭」
    expect(muteConfigOf({ mute_enabled: true, mute_start: '乱写', mute_end: '06:00' }).enabled).toBe(false);
    expect(muteConfigOf({ mute_enabled: true, mute_start: '08:00', mute_end: '08:00' }).enabled).toBe(false);
    // 没填起止但开了开关 → 用默认窗口
    expect(muteConfigOf({ mute_enabled: true })).toEqual({
      enabled: true,
      start: parseHm(MUTE_DEFAULT.start),
      end: parseHm(MUTE_DEFAULT.end),
    });
  });
});

describe('mute lib —— 窗口判定', () => {
  const crossNight = { enabled: true, start: parseHm('23:00'), end: parseHm('07:00') };
  const daytime = { enabled: true, start: parseHm('09:00'), end: parseHm('17:00') };

  it('跨零点窗口：[start, 24:00) ∪ [00:00, end)', () => {
    expect(inMuteWindow(atLocal(2026, 1, 1, 23, 0), crossNight)).toBe(true); // 起点含
    expect(inMuteWindow(atLocal(2026, 1, 1, 23, 30), crossNight)).toBe(true);
    expect(inMuteWindow(atLocal(2026, 1, 2, 0, 30), crossNight)).toBe(true);
    expect(inMuteWindow(atLocal(2026, 1, 2, 6, 59), crossNight)).toBe(true);
    expect(inMuteWindow(atLocal(2026, 1, 2, 7, 0), crossNight)).toBe(false); // 终点不含
    expect(inMuteWindow(atLocal(2026, 1, 1, 22, 59), crossNight)).toBe(false);
    expect(inMuteWindow(atLocal(2026, 1, 1, 12, 0), crossNight)).toBe(false);
  });

  it('当天内窗口 + 关闭时恒 false', () => {
    expect(inMuteWindow(atLocal(2026, 1, 1, 9, 0), daytime)).toBe(true);
    expect(inMuteWindow(atLocal(2026, 1, 1, 16, 59), daytime)).toBe(true);
    expect(inMuteWindow(atLocal(2026, 1, 1, 17, 0), daytime)).toBe(false);
    expect(inMuteWindow(atLocal(2026, 1, 1, 12, 0), { ...daytime, enabled: false })).toBe(false);
    // 时区按参数切：同一时刻在 UTC (+0) 不是静音，在 UTC+8 是静音
    expect(inMuteWindow(atLocal(2026, 1, 1, 12, 0), crossNight, 8)).toBe(false);
    expect(inMuteWindow(Date.UTC(2026, 0, 1, 16, 0), crossNight, 8)).toBe(true);
    expect(inMuteWindow(Date.UTC(2026, 3, 1, 16, 0), crossNight, 0)).toBe(false);
  });

  it('muteEndMs：跨零点把结束点顺延到明天，非跨零点用今天', () => {
    const night = atLocal(2026, 1, 1, 23, 30);
    expect(muteEndMs(night, crossNight)).toBe(atLocal(2026, 1, 2, 7, 0));
    const morning = atLocal(2026, 1, 2, 3, 0);
    expect(muteEndMs(morning, crossNight)).toBe(atLocal(2026, 1, 2, 7, 0));
    const day = atLocal(2026, 1, 1, 10, 0);
    expect(muteEndMs(day, daytime)).toBe(atLocal(2026, 1, 1, 17, 0));
    // 关闭 / 无结束点 → 回原时刻（不外传「明天几点」）
    expect(muteEndMs(day, { enabled: false, start: 0, end: 0 })).toBe(day);
    expect(muteEndMs(day, { enabled: true, start: 0, end: null })).toBe(day);
  });
});

describe('validateMute —— 形状校验', () => {
  it('开关认 true / "true" / 1 / "1"，其余一律关闭', () => {
    for (const v of [true, 'true', 1, '1']) {
      expect(validateMute({ mute_enabled: v }).value.mute_enabled).toBe(true);
    }
    for (const v of [false, 'false', 0, '0', undefined, 'yes', null]) {
      expect(validateMute({ mute_enabled: v }).value.mute_enabled).toBe(false);
    }
  });

  it('时间留空 → 默认窗口；写一个数字起始小时会被补零', () => {
    expect(validateMute({}).value).toEqual({
      mute_enabled: false,
      mute_start: '23:00',
      mute_end: '07:00',
    });
    expect(validateMute({ mute_start: '7:30', mute_end: '6:05' }).value).toMatchObject({
      mute_start: '07:30',
      mute_end: '06:05',
    });
  });

  it('格式不对 / 起止相同 → 拒绝（错误文案说清要什么）', () => {
    expect(validateMute({ mute_start: '25:00' })).toEqual({
      ok: false,
      error: '静音开始时间格式不对（要 HH:MM，例如 23:00）',
    });
    expect(validateMute({ mute_end: '7点' })).toEqual({
      ok: false,
      error: '静音结束时间格式不对（要 HH:MM，例如 07:00）',
    });
    expect(validateMute({ mute_start: '08:00', mute_end: '08:00' })).toEqual({
      ok: false,
      error: '静音的开始和结束不能是同一时刻',
    });
  });
});

describe('静音时段 —— /api/notify 行为', () => {
  it('窗口内默认不推：返回 muted/can_preempt，且不落历史、不记账', async () => {
    const now = atLocal(2026, 1, 1, 23, 30);
    const h = makeHarness({ now });
    const { token, scanId } = await registerOwner(h, { mute_enabled: true });

    const r = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.1'),
      body: {
        scan_id: scanId,
        scenario: '小区',
        message: '占用我的车位了',
        user_lat: 22.54,
        user_lon: 114.05,
      },
    });

    expect(r.status).toBe(200);
    expect(r.data.success).toBe(false);
    expect(r.data.muted).toBe(true);
    expect(r.data.can_preempt).toBe(true);
    expect(r.data.mute_start).toBe('23:00');
    expect(r.data.mute_end).toBe('07:00');
    // 结束点是「明天 07:00（UTC+8）」
    expect(r.data.mute_until).toBe(new Date(atLocal(2026, 1, 2, 7, 0)).toISOString());
    expect(r.data.message).toContain('夜间免打扰');
    expect(r.data.message).toContain('仍然立即通知');

    // 一条推送都没发出去；车主历史里也没有这条（不污染日额度）
    expect(h.outbound.length).toBe(0);
    expect(await h.kv.get(`history:${token}`)).toBe(null);
  });

  it('带 preempt: true 立刻穿透：同一 IP 紧接着也能发（被挡那次不记冷却）', async () => {
    const now = atLocal(2026, 1, 1, 23, 30);
    const h = makeHarness({ now });
    const { scanId } = await registerOwner(h, { mute_enabled: true });
    const body = {
      scan_id: scanId,
      scenario: '小区',
      message: '堵住出口了，麻烦挪车',
      user_lat: 22.54,
      user_lon: 114.05,
    };

    const muted = await h.call('POST', '/api/notify', { headers: ip('2.2.2.2'), body });
    expect(muted.data.muted).toBe(true);

    const r = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.2'),
      body: { ...body, preempt: true },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);
    const url = decodeURIComponent(h.outbound[0].url);
    expect(url).toContain('🌙⚠️');
    expect(url).toContain('（越过免打扰）');
    const notif = JSON.parse(await h.kv.get(`notif:${r.data.pending_id}`));
    expect(notif.preempt).toBe(true);
  });

  it('静音开着但不在窗口内 → 照常推送（标题仍是 🔔，不打 🌙 标记）', async () => {
    const now = atLocal(2026, 1, 1, 12, 0);
    const h = makeHarness({ now });
    const { scanId } = await registerOwner(h, { mute_enabled: true });
    const r = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.3'),
      body: { scan_id: scanId, scenario: '路边', user_lat: 22.54, user_lon: 114.05 },
    });
    expect(r.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);
    const url = decodeURIComponent(h.outbound[0].url);
    expect(url).toContain('🔔');
    expect(url).not.toContain('越过免打扰');
  });

  it('没开静音的老车主（记录里没有 mute_* 字段）行为不变', async () => {
    const now = atLocal(2026, 1, 1, 23, 30);
    const h = makeHarness({ now });
    const { token, scanId } = await registerOwner(h);
    const owner = JSON.parse(await h.kv.get(`owner:${token}`));
    delete owner.mute_enabled;
    delete owner.mute_start;
    delete owner.mute_end;
    await h.kv.put(`owner:${token}`, JSON.stringify(owner));

    const r = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.4'),
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.54, user_lon: 114.05 },
    });
    expect(r.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);
  });

  it('穿透 + 不给定位：preempt 意图存进静默期记录，延迟结束时仍穿透（别被静音再挡一次）', async () => {
    const now = atLocal(2026, 1, 1, 23, 30); // 已在静音窗口内
    const h = makeHarness({ now });
    const { scanId } = await registerOwner(h, { mute_enabled: true });

    // 扫码者点了「仍然立即通知」，但没给定位 → 走 30 秒静默期，不立刻推
    const first = await h.call('POST', '/api/notify', {
      headers: ip('2.2.3.1'),
      body: { scan_id: scanId, scenario: '小区', message: '挡住去路了', preempt: true },
    });
    expect(first.status).toBe(200);
    expect(first.data.pending_id).toBeTruthy();
    expect(first.data.status).toBe('waiting_confirmation');
    expect(h.outbound.length).toBe(0);
    const stored = JSON.parse(await h.kv.get(`notif:${first.data.pending_id}`));
    expect(stored.preempt).toBe(true);

    // 静默期结束后前端只发 {pending_id}（不带 preempt）—— 意图已经记在通知里，照样穿透
    h.clock.now = now + 60_000;
    const release = await h.call('POST', '/api/notify', {
      headers: ip('2.2.3.1'),
      body: { pending_id: first.data.pending_id },
    });
    expect(release.status).toBe(200);
    expect(release.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);
    expect(decodeURIComponent(h.outbound[0].url)).toContain('越过免打扰');
  });

  it('普通请求（没带 preempt）在窗口内不给定位 → 延迟结束时仍被静音挡下', async () => {
    const now = atLocal(2026, 1, 1, 23, 30);
    const h = makeHarness({ now });
    const { scanId } = await registerOwner(h, { mute_enabled: true });

    const first = await h.call('POST', '/api/notify', {
      headers: ip('2.2.3.2'),
      body: { scan_id: scanId, scenario: '小区' },
    });
    expect(first.data.muted).toBe(true); // 一进来就被静音拦住，连静默期都不进
    expect(h.outbound.length).toBe(0);
  });

  it('30 秒延迟后的「立即发送」也要过静音（提交时在窗口外、发送时进窗口）', async () => {
    const now = atLocal(2026, 1, 1, 22, 59);
    const h = makeHarness({ now });
    const { scanId } = await registerOwner(h, { mute_enabled: true });

    // 22:59 提交、不给定位 → 进 waiting_confirmation（30 秒防骚扰延迟，此刻还没进静音窗口）
    const first = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.5'),
      body: { scan_id: scanId, scenario: '小区' },
    });
    expect(first.data.pending_id).toBeTruthy();
    expect(first.data.status).toBe('waiting_confirmation');

    h.clock.now = now + 60_000; // 23:00：延迟过后正好落进静音窗口
    const release = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.5'),
      body: { pending_id: first.data.pending_id },
    });
    expect(release.data.muted).toBe(true);
    expect(h.outbound.length).toBe(0);

    // 带 preempt 再发一次才真的推
    const forced = await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.5'),
      body: { pending_id: first.data.pending_id, preempt: true },
    });
    expect(forced.data.success).toBe(true);
    expect(h.outbound.length).toBe(1);
    expect(decodeURIComponent(h.outbound[0].url)).toContain('越过免打扰');
  });

  it('统计事件 notify_muted 会写（绑了 STATS 时）', async () => {
    const points = [];
    const STATS = { writeDataPoint: (p) => points.push(p) };
    const now = atLocal(2026, 1, 1, 23, 30);
    const h = makeHarness({ now, env: { STATS } });
    const { scanId } = await registerOwner(h, { mute_enabled: true });
    await h.call('POST', '/api/notify', {
      headers: ip('2.2.2.6'),
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.54, user_lon: 114.05 },
    });
    const muted = points.filter((p) => p.blobs[0] === 'notify_muted');
    expect(muted.length).toBe(1);
    expect(muted[0].blobs[1]).toBe('小区');
    expect(muted[0].blobs[2]).toBe('mute_window');
  });
});

describe('静音时段 —— 车主管理接口', () => {
  it('注册时不填 → 管理接口读到「关闭 + 默认窗口」', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    const r = await h.call('GET', `/api/owner/${token}`);
    expect(r.status).toBe(200);
    expect(r.data.mute).toEqual({ enabled: false, start: '23:00', end: '07:00' });
  });

  it('POST 打开静音并改窗口 → GET 读回；只改称呼不会把静音关掉', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);

    const on = await h.call('POST', `/api/owner/${token}`, {
      body: { mute_enabled: true, mute_start: '22:30', mute_end: '06:15' },
    });
    expect(on.status).toBe(200);
    expect(on.data.mute).toEqual({ enabled: true, start: '22:30', end: '06:15' });

    const rename = await h.call('POST', `/api/owner/${token}`, { body: { name: '李女士' } });
    expect(rename.data.name).toBe('李女士');
    expect(rename.data.mute).toEqual({ enabled: true, start: '22:30', end: '06:15' });

    const back = await h.call('GET', `/api/owner/${token}`);
    expect(back.data.mute).toEqual({ enabled: true, start: '22:30', end: '06:15' });
  });

  it('时间写错 → 400，且原设置不被改坏', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h, {
      mute_enabled: true,
      mute_start: '22:00',
      mute_end: '06:00',
    });

    const bad = await h.call('POST', `/api/owner/${token}`, {
      body: { mute_start: '25:99', mute_end: '06:00' },
    });
    expect(bad.status).toBe(400);
    expect(bad.data.detail).toContain('静音开始时间格式不对');

    const same = await h.call('POST', `/api/owner/${token}`, {
      body: { mute_start: '08:00', mute_end: '08:00' },
    });
    expect(same.status).toBe(400);
    expect(same.data.detail).toBe('静音的开始和结束不能是同一时刻');

    const back = await h.call('GET', `/api/owner/${token}`);
    expect(back.data.mute).toEqual({ enabled: true, start: '22:00', end: '06:00' });
  });

  it('注册阶段就带非法静音时间 → 400（不让脏数据进 KV）', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/register', {
      body: {
        name: '张三',
        bark_key: 'testbarkkey123456',
        license_plates: ['粤B12345'],
        mute_enabled: true,
        mute_start: '半夜',
        mute_end: '07:00',
      },
      headers: { 'CF-IPCountry': 'CN', 'CF-Connecting-IP': '10.0.0.9' },
    });
    expect(r.status).toBe(400);
    expect(r.data.detail).toContain('静音开始时间格式不对');
  });
});
