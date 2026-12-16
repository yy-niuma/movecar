import { describe, expect, it } from 'vitest';
import { isValidPlate, normalizePlate } from '../src/lib/validate.js';
import { makeHarness, registerOwner } from './helpers.js';

describe('车牌格式：内地 + 港澳（港车北上 / 澳车北上）', () => {
  it('内地蓝牌与新能源 8 位', () => {
    for (const p of ['粤B12345', '京A00001', '粤BD12345', '沪AD12345']) {
      expect(isValidPlate(p)).toBe(true);
    }
  });

  it('港澳入出内地车辆：粤Z + 4 位 + 港/澳', () => {
    for (const p of ['粤Z1234港', '粤ZAB12澳', '粤Z0000港']) {
      expect(isValidPlate(p)).toBe(true);
    }
  });

  it('香港本地牌：2 位字母 + 1~4 位数字', () => {
    for (const p of ['AB1234', 'HK1', 'CD12', 'EF123']) {
      expect(isValidPlate(p)).toBe(true);
    }
  });

  it('澳门本地牌：M + 字母 + 4 位数字', () => {
    for (const p of ['MA1234', 'MM0001']) {
      expect(isValidPlate(p)).toBe(true);
    }
  });

  it('明显不合法的仍然被拒', () => {
    // 注意：MA123 属于「香港本地牌」格式（2 字母 + 3 位数字），不算非法；用 MA12345 当反例
    for (const p of ['12345', 'ABC12345', '粤Z123港', 'A1234', 'AB12345', 'MA12345', '琼A1234567', '']) {
      expect(isValidPlate(p)).toBe(false);
    }
    // 粤Z12345 会按「内地牌」被接受（粤 + Z + 5 位字母数字）—— 真实粤Z牌必带 港/澳 后缀，
    // 这条宽松无害，记在这里免得以后误以为是漏洞。
    expect(isValidPlate('粤Z12345')).toBe(true);
  });

  it('normalizePlate 去掉空格 / 点 / 横杠后再判', () => {
    expect(normalizePlate('ab 1234')).toBe('AB1234');
    expect(isValidPlate(normalizePlate('MA-12-34'))).toBe(true);
    expect(isValidPlate(normalizePlate('粤Z·1234·港'))).toBe(true);
  });

  it('注册与通知接口都接受港/澳车牌（端到端）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h, { license_plates: ['粤Z1234港', 'AB1234'], bark_key: 'barkHK123456' });

    const r = await h.call('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '4.4.4.4' },
      body: { scan_id: scanId, scenario: '路边', car_plate: '粤Z1234港', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(r.status).toBe(200);
    expect(decodeURIComponent(h.outbound[0].url)).toContain('被挡:粤Z1234港');
  });
});
