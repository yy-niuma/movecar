import { describe, expect, it } from 'vitest';
import { readConfig, DEFAULTS } from '../src/lib/config.js';

describe('config：所有可调参数都要能被 env 覆盖', () => {
  it('空 env 时全部落到明确默认值', () => {
    const cfg = readConfig({});
    expect(cfg.maxPerDay).toBe(DEFAULTS.MAX_PER_DAY);
    expect(cfg.noLocationDelayMs).toBe(DEFAULTS.NO_LOCATION_DELAY_MS);
    expect(cfg.requesterCooldownMs).toBe(DEFAULTS.REQUESTER_COOLDOWN_MS);
    expect(cfg.maxPerHourPerIp).toBe(DEFAULTS.MAX_PER_HOUR_PER_IP);
    expect(cfg.allowedCountries).toEqual(['CN', 'HK', 'MO']);
    expect(cfg.geoGate).toBe(true);
  });

  it('MAX_PER_DAY=5 真的生效（env 必须被读到，不能写死 20）', () => {
    expect(readConfig({ MAX_PER_DAY: '5' }).maxPerDay).toBe(5);
  });

  it('其它数字参数同样生效', () => {
    const cfg = readConfig({
      NO_LOCATION_DELAY_MS: '15000',
      REQUESTER_COOLDOWN_MS: '60000',
      MAX_PER_HOUR_PER_IP: '3',
      NOTIF_TTL_SECONDS: '3600',
      MAX_PLATES: '2',
    });
    expect(cfg.noLocationDelayMs).toBe(15_000);
    expect(cfg.requesterCooldownMs).toBe(60_000);
    expect(cfg.maxPerHourPerIp).toBe(3);
    expect(cfg.notifTtlSeconds).toBe(3600);
    expect(cfg.maxPlates).toBe(2);
  });

  it('非法数字回落到默认值，而不是变成 0/NaN', () => {
    const cfg = readConfig({ MAX_PER_DAY: 'abc', MAX_PER_HOUR_PER_IP: '0', NOTIF_TTL_SECONDS: '10' });
    expect(cfg.maxPerDay).toBe(DEFAULTS.MAX_PER_DAY);
    expect(cfg.maxPerHourPerIp).toBe(DEFAULTS.MAX_PER_HOUR_PER_IP);
    // NOTIF_TTL 有 60 秒下限（KV 不接受更小的 expirationTtl）
    expect(cfg.notifTtlSeconds).toBe(DEFAULTS.NOTIF_TTL_SECONDS);
  });

  it('数字参数有上限，越界回落默认值（防手滑写成 999999 把 KV 写额度打爆）', () => {
    const cfg = readConfig({
      MAX_PER_DAY: '999999',
      OUTBOUND_TIMEOUT_MS: '999999',
      TIMEZONE_OFFSET_HOURS: '99',
      NOTIF_TTL_SECONDS: '99999999999',
    });
    expect(cfg.maxPerDay).toBe(DEFAULTS.MAX_PER_DAY);
    expect(cfg.outboundTimeoutMs).toBe(DEFAULTS.OUTBOUND_TIMEOUT_MS);
    expect(cfg.timezoneOffsetHours).toBe(DEFAULTS.TIMEZONE_OFFSET_HOURS);
    expect(cfg.notifTtlSeconds).toBe(DEFAULTS.NOTIF_TTL_SECONDS);
    // 边界内的值照常生效（别把上限设得比默认值还紧）
    expect(readConfig({ MAX_PER_DAY: '500' }).maxPerDay).toBe(500);
    expect(readConfig({ TIMEZONE_OFFSET_HOURS: '-5' }).timezoneOffsetHours).toBe(-5);
    expect(readConfig({ TIMEZONE_OFFSET_HOURS: '14' }).timezoneOffsetHours).toBe(14);
  });

  it('地域白名单与 GEO_GATE 开关可配', () => {
    const cfg = readConfig({ ALLOWED_COUNTRIES: 'cn,us', GEO_GATE: 'off' });
    expect(cfg.allowedCountries).toEqual(['CN', 'US']);
    expect(cfg.geoGate).toBe(false);
    expect(readConfig({ GEO_GATE: 'ON' }).geoGate).toBe(true);
  });

  it('frontend 用到的 confirmBaseUrl 去掉尾部斜杠；留空表示用请求 origin', () => {
    expect(readConfig({ CONFIRM_BASE_URL: 'https://a.example.com/' }).confirmBaseUrl).toBe('https://a.example.com');
    expect(readConfig({}).confirmBaseUrl).toBe('');
  });

  it('CORS 白名单默认空（= 只允许同源）', () => {
    expect(readConfig({}).allowedOrigins).toEqual([]);
    expect(readConfig({ ALLOWED_ORIGINS: 'https://a.com, https://b.com' }).allowedOrigins).toEqual([
      'https://a.com',
      'https://b.com',
    ]);
  });
});
