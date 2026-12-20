import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';

/**
 * 批次 J（1.6.0）：把「车主看不到的信息」补齐 ——
 *  1) 推送标题带紧急度徽标（三档原来只差铃声）
 *  2) 确认页能看到紧急程度 / 提交时间 / 对方位置（接口早就返回了）
 *  3) 管理页有「最近通知」列表（/api/history 早就有了，七个页面没一个入口）
 */
const ip = (addr) => ({ 'CF-Connecting-IP': addr });

async function notify(h, scanId, extra = {}) {
  const r = await h.call('POST', '/api/notify', {
    headers: ip(extra.ip || '2.2.2.2'),
    body: {
      scan_id: scanId,
      scenario: '小区',
      user_lat: 22.5431,
      user_lon: 114.0579,
      ...extra.body,
    },
  });
  return r;
}

describe('推送标题带紧急度徽标', () => {
  it('三档各自一个徽标：🔴紧急 / 🟠重要 / 🔵轻微，且 🔔 与场景仍在', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const expectMark = { critical: '🔴紧急', high: '🟠重要', warning: '🔵轻微' };

    let n = 0;
    for (const [urgency, mark] of Object.entries(expectMark)) {
      n += 1;
      const r = await notify(h, scanId, { ip: `3.3.3.${n}`, body: { urgency } });
      expect(r.status, urgency).toBe(200);
      const url = decodeURIComponent(h.outbound[h.outbound.length - 1].url);
      expect(url, urgency).toContain(mark);
      expect(url, urgency).toContain('🔔');
      expect(url, urgency).toContain('小区');
    }
  });

  it('越过免打扰时 🌙⚠️ 仍在最前面，徽标跟着（两种标记不能互相顶掉）', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h, {
      mute_enabled: true,
      mute_start: '00:00',
      mute_end: '23:59',
    });
    const r = await notify(h, scanId, { ip: '4.4.4.4', body: { urgency: 'critical', preempt: true } });
    expect(r.status).toBe(200);
    const url = decodeURIComponent(h.outbound[h.outbound.length - 1].url);
    expect(url).toContain('🌙⚠️');
    expect(url).toContain('🔴紧急');
    expect(url).toContain('（越过免打扰）');
    expect(url).toContain('🔔');
    expect(url.indexOf('🌙⚠️')).toBeLessThan(url.indexOf('🔴紧急'));
  });
});

describe('确认页用得上的字段', () => {
  it('/api/status/key/{key} 带上 urgency / submitted_at / 坐标', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const r = await notify(h, scanId, { body: { urgency: 'critical' } });
    expect(r.status).toBe(200);

    // 取确认 key：通知记录里存了一份
    const notif = JSON.parse(await h.kv.get(`notif:${r.data.pending_id}`));
    const page = await h.call('GET', `/api/status/key/${notif.confirmed_key}`);
    expect(page.status).toBe(200);
    expect(page.data.urgency).toBe('critical');
    expect(page.data.submitted_at).toBeTruthy();
    expect(page.data.requester_lat).toBe(22.5431);
    expect(page.data.requester_lon).toBe(114.0579);
    // 不该顺手泄漏 token / 车主联系方式
    expect(JSON.stringify(page.data)).not.toContain('token');
  });
});

describe('通知历史接口（管理页列表的数据源）', () => {
  it('列表字段齐全，确认后状态从 pending 变 confirmed', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    const r = await notify(h, scanId, { body: { message: '挡住出口了' } });
    expect(r.status).toBe(200);

    const before = await h.call('GET', `/api/history/${token}`);
    expect(before.status).toBe(200);
    expect(Array.isArray(before.data)).toBe(true);
    expect(before.data.length).toBe(1);
    const row = before.data[0];
    expect(row.id).toBe(r.data.pending_id);
    expect(row.scenario).toBe('小区');
    expect(row.message).toBe('挡住出口了');
    expect(row.status).toBe('pending');
    expect(row.success).toBe(1);
    expect(row.pushed_at).toBeTruthy();

    const notif = JSON.parse(await h.kv.get(`notif:${r.data.pending_id}`));
    const confirmed = await h.call('POST', `/api/confirm/${notif.confirmed_key}`);
    expect(confirmed.status).toBe(200);

    const after = await h.call('GET', `/api/history/${token}`);
    expect(after.data[0].status).toBe('confirmed');
  });

  it('拒绝也一样写回历史（历史行不是推送那一刻的死快照）', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    const r = await notify(h, scanId);
    expect(r.status).toBe(200);
    const notif = JSON.parse(await h.kv.get(`notif:${r.data.pending_id}`));

    expect((await h.call('POST', `/api/reject/${notif.confirmed_key}`)).status).toBe(200);
    const after = await h.call('GET', `/api/history/${token}`);
    expect(after.data[0].status).toBe('rejected');

    // 幂等：同一条再确认一次仍是 rejected（已是终态，不来回翻）
    expect((await h.call('POST', `/api/confirm/${notif.confirmed_key}`)).status).toBe(200);
    const again = await h.call('GET', `/api/history/${token}`);
    expect(again.data[0].status).toBe('rejected');
  });
});

describe('页面接线（源码级守卫）', () => {
  const page = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url), 'utf8');
  const confirm = page('confirm.html');
  const manage = page('manage.html');
  const css = page('style.css');

  it('确认页渲染紧急程度 / 提交时间 / 对方位置', () => {
    for (const id of ['urgencyBadge', 'submittedAt', 'requesterLoc']) {
      expect(confirm, id).toContain(`id="${id}"`);
    }
    expect(confirm).toContain("const URGENCY_TEXT = { critical: '紧急', high: '重要', warning: '轻微' };");
    expect(confirm).toContain('showUrgency(data.urgency)');
    expect(confirm).toContain('formatLocalTime(data.submitted_at)');
    expect(confirm).toContain('showRequesterLocation(data.requester_lat, data.requester_lon)');
    // 位置是扫码人填的/浏览器给的，链接必须 encode 且不走 innerHTML
    expect(confirm).toContain('uri.amap.com/marker?position=');
    expect(confirm).toContain("a.rel = 'noopener noreferrer'");
    // 新增文案也要过一遍字典（页面是 i18n 挂载页）
    expect(confirm).toContain('applyI18n(); // 新填进去的紧急度 / 时间 / 位置文案也要翻');
  });

  it('管理页有「最近通知」列表：拉 /api/history，全部 textContent 渲染', () => {
    expect(manage).toContain('id="historyList"');
    expect(manage).toContain('最近通知');
    expect(manage).toContain("fetch(API_BASE + '/api/history/' + encodeURIComponent(t))");
    expect(manage).toContain('loadHistory(t)');
    expect(manage).toContain("const HISTORY_STATUS_TEXT = { pending: '待确认', confirmed: '已确认', rejected: '已拒绝', failed: '未送达', resolved: '已挪走' };");
    // 留言是扫码人写的 → 只许 textContent
    expect(manage).toContain('main.textContent = (r.scenario');
    expect(manage).not.toMatch(/historyList[^\n]*innerHTML/);
    // 拿不到历史不该把整页打挂
    expect(manage).toContain('/* 读不到历史不该影响改配置 */');
  });

  it('样式跟着 token 走（浅色 / 深色都成立）', () => {
    expect(css).toContain('.urgency-badge.is-critical');
    expect(css).toContain('.urgency-badge.is-high');
    expect(css).toContain('.urgency-badge.is-warning');
    expect(css).toContain('.history-row');
    expect(css).toContain('.history-status.is-confirmed');
  });
});
