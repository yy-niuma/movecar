import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';
import { readConfig, DEFAULTS } from '../src/lib/config.js';

/**
 * 批次 L（1.8.0）：
 *  17) 「发一条测试推送」渠道自检 —— 格式校验收得住乱写的 Key，收不住「格式对、其实填错了」
 *  22) 新能源不再手勾：8 格一直在，填几位算几位
 *  5)  register / manage 两页的文案（含 JS 拼的校验与提示）全部进字典
 */
const ip = (addr) => ({ 'CF-Connecting-IP': addr });

describe('POST /api/owner/{token}/test —— 渠道自检', () => {
  it('发一条测试推送：真外呼、返回每个渠道的结果', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);

    const r = await h.call('POST', `/api/owner/${token}/test`, { headers: ip('5.5.5.1'), body: {} });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
    expect(Array.isArray(r.data.results)).toBe(true);
    expect(r.data.results[0]).toMatchObject({ type: 'bark', ok: true });
    expect(h.outbound.length).toBe(1);
    expect(h.outbound[0].url).toContain('api.day.app/testbarkkey123456');
  });

  it('不写 history、不占车主当天额度（自己测 10 次不该把额度用掉）', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    for (let i = 0; i < 3; i += 1) {
      const r = await h.call('POST', `/api/owner/${token}/test`, { headers: ip(`5.5.6.${i}`), body: {} });
      expect(r.status).toBe(200);
    }
    expect(await h.kv.get(`history:${token}`)).toBeNull();
    // 之后扫码通知该车主照样能发（额度没被吃掉）
    const n = await h.call('POST', '/api/notify', {
      headers: ip('5.5.7.1'),
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    expect(n.status).toBe(200);
    expect(n.data.success).toBe(true);
  });

  it('渠道失败时 ok=false 且带上原因码（前端照着翻人话）', async () => {
    const h = makeHarness({
      respond: () => new Response('nope', { status: 500 }),
    });
    const { token } = await registerOwner(h);
    const r = await h.call('POST', `/api/owner/${token}/test`, { headers: ip('5.5.5.2'), body: {} });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(false);
    expect(r.data.results[0]).toMatchObject({ type: 'bark', ok: false, error: 'HTTP 500' });
  });

  it('IP 每小时上限（默认 10）：超了 429，不给无限外呼', async () => {
    const h = makeHarness({ env: { MAX_TEST_PUSH_PER_HOUR_PER_IP: '2' } });
    const { token } = await registerOwner(h);
    for (let i = 0; i < 2; i += 1) {
      expect((await h.call('POST', `/api/owner/${token}/test`, { headers: ip('5.5.5.3'), body: {} })).status).toBe(200);
    }
    const blocked = await h.call('POST', `/api/owner/${token}/test`, { headers: ip('5.5.5.3'), body: {} });
    expect(blocked.status).toBe(429);
    expect(blocked.data.reason).toBe('test_push_hourly_quota');
    expect(h.outbound.length).toBe(2); // 被挡的那次不外呼
  });

  it('未知 token 404，且不外呼', async () => {
    const h = makeHarness();
    const r = await h.call('POST', '/api/owner/not-a-real-token/test', { headers: ip('5.5.5.4'), body: {} });
    expect(r.status).toBe(404);
    expect(h.outbound.length).toBe(0);
  });

  it('这个路由不会被 /api/owner/{token} 的局部更新吃掉', async () => {
    const h = makeHarness();
    const { token } = await registerOwner(h);
    await h.call('POST', `/api/owner/${token}/test`, { headers: ip('5.5.5.5'), body: {} });
    const owner = JSON.parse(await h.kv.get(`owner:${token}`));
    expect(owner.name).toBe('张三'); // 没被当配置改动
    expect(owner.updated_at).toBeUndefined();
  });
});

describe('MAX_TEST_PUSH_PER_HOUR_PER_IP 配置', () => {
  it('默认 10，能被 env 覆盖，越界回落默认', () => {
    expect(readConfig({}).maxTestPushPerHourPerIp).toBe(DEFAULTS.MAX_TEST_PUSH_PER_HOUR_PER_IP);
    expect(readConfig({ MAX_TEST_PUSH_PER_HOUR_PER_IP: '3' }).maxTestPushPerHourPerIp).toBe(3);
    expect(readConfig({ MAX_TEST_PUSH_PER_HOUR_PER_IP: '99999' }).maxTestPushPerHourPerIp).toBe(
      DEFAULTS.MAX_TEST_PUSH_PER_HOUR_PER_IP,
    );
  });
});

describe('新能源自动识别（不再手勾）', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

  it('页面上去掉了「新能源（8 位）」勾选框，8 个格子始终在', () => {
    expect(index).not.toContain('evToggle');
    expect(index).not.toContain('新能源（8 位）');
    expect(index).not.toMatch(/id="cell7"[^>]*display:none/);
    expect(app).not.toContain('isEvMode');
  });

  it('7 位普通牌 / 8 位新能源牌都靠「填了几位」决定', () => {
    // 拼牌不再截断到 7 位
    expect(app).toContain('return plateData.slice(0, TOTAL_CHARS).join(\'\');');
    // 第 8 格留空时给「新」占位
    expect(app).toContain("cell.textContent = plateData[i] || '新';");
    // 提示按 7 位算满（8 位也能到「车牌：」那一支）
    expect(app).toContain("filled < REGULAR_COUNT");
  });
});

describe('页面接线（源码级守卫）', () => {
  const page = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url), 'utf8');
  const register = page('register.html');
  const manage = page('manage.html');
  const common = page('common.js');

  it('注册成功页 / 管理页都有「发一条测试推送」按钮', () => {
    expect(register).toContain('id="testPushBtn"');
    expect(manage).toContain('id="testPushBtn"');
    expect(manage).toContain('onclick="testPush()"');
    expect(common).toContain('async function postTestPush(token)');
    expect(common).toContain('function testPushReasons(results)');
  });

  it('两页的动态文案在赋值那一刻翻（t / tpl），校验错误也不例外', () => {
    for (const [name, html] of [['register.html', register], ['manage.html', manage]]) {
      expect(html, name).toContain("const tr = (s) => (window.MoveCarI18n ? window.MoveCarI18n.t(s) : s);");
      expect(html, name).toContain('const trTpl = (key, vars)');
      // 助手不能叫 t：两页里都有 `const t = token()` / `const t = row.querySelector(...)` 这类局部变量会把它盖住
      expect(html, name).not.toMatch(/const t = \(s\)/);
    }
    expect(register).toContain("tr('请至少填写一个完整车牌号')");
    expect(register).toContain("tr('车牌还没填完：')");
    expect(manage).toContain("tr('请先填 Token')");
    expect(manage).toContain("trTpl('已删除 {n} 条通知记录，车主数据已清空'");
  });

  it('管理页危险区那句拆成整句 span（跨 <strong> 的句子翻不了）', () => {
    expect(manage).toContain('<span>会立即删除：车主记录');
    expect(manage).toContain('<strong>删除后不可恢复</strong><span>，要恢复只能重新注册。</span>');
  });
});
