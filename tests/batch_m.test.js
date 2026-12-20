import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeHarness, registerOwner } from './helpers.js';
import { readConfig, DEFAULTS } from '../src/lib/config.js';

/**
 * 批次 M（1.9.0）：
 *  - 按车主维度的小时上限（所有闸都按 IP 算，换个 IP 就能再来一轮）
 *  - 「我到车边了 / 已经挪走了」双向状态（POST /api/notice/{pendingId}）
 *  - 打印页版式 / 配色改成缩略图卡片点选
 */
const ip = (addr) => ({ 'CF-Connecting-IP': addr });

async function notify(h, scanId, addr = '7.7.7.1', extra = {}) {
  return h.call('POST', '/api/notify', {
    headers: ip(addr),
    body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0, ...extra },
  });
}

describe('按车主维度的小时上限', () => {
  it('换 IP 也拦得住：同一辆车本小时被通知 N 次后 429', async () => {
    const h = makeHarness({ env: { MAX_PER_HOUR_PER_OWNER: '2' } });
    const { scanId } = await registerOwner(h);
    expect((await notify(h, scanId, '7.7.7.1')).data.success).toBe(true);
    expect((await notify(h, scanId, '7.7.7.2')).data.success).toBe(true);
    const blocked = await notify(h, scanId, '7.7.7.3'); // 第三个 IP 也不行
    expect(blocked.status).toBe(429);
    expect(blocked.data.reason).toBe('owner_hourly_quota');
    expect(blocked.data.detail).toContain('上限 2 次');
  });

  it('一小时后自动恢复（条数是从 history 里按时间数的，不靠计数器）', async () => {
    const h = makeHarness({ env: { MAX_PER_HOUR_PER_OWNER: '1' } });
    const { scanId } = await registerOwner(h);
    expect((await notify(h, scanId, '7.7.8.1')).data.success).toBe(true);
    expect((await notify(h, scanId, '7.7.8.2')).status).toBe(429);
    h.clock.now += 3600_000 + 60_000; // 跨过一小时
    expect((await notify(h, scanId, '7.7.8.3')).data.success).toBe(true);
  });

  it('默认 5，能被 env 覆盖，越界回落默认', () => {
    expect(readConfig({}).maxPerHourPerOwner).toBe(DEFAULTS.MAX_PER_HOUR_PER_OWNER);
    expect(readConfig({ MAX_PER_HOUR_PER_OWNER: '2' }).maxPerHourPerOwner).toBe(2);
    expect(readConfig({ MAX_PER_HOUR_PER_OWNER: '99999' }).maxPerHourPerOwner).toBe(
      DEFAULTS.MAX_PER_HOUR_PER_OWNER,
    );
  });
});

describe('POST /api/notice/{pendingId} —— 扫码者的状态回传', () => {
  it('arrived：给车主补一条轻量推送，且每条通知只推一次', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const n = await notify(h, scanId, '7.9.0.1');
    const pendingId = n.data.pending_id;
    const before = h.outbound.length;

    const r = await h.call('POST', `/api/notice/${pendingId}`, { headers: ip('7.9.0.1'), body: { kind: 'arrived' } });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
    expect(h.outbound.length).toBe(before + 1);
    const push = h.outbound[h.outbound.length - 1];
    expect(decodeURIComponent(push.url)).toContain('对方已经到车边了');

    // 再点一次：幂等，不再外呼
    const again = await h.call('POST', `/api/notice/${pendingId}`, { headers: ip('7.9.0.1'), body: { kind: 'arrived' } });
    expect(again.data.already).toBe(true);
    expect(h.outbound.length).toBe(before + 1);

    // status 接口能看出已经回传过（刷新页面后按钮别再变回可点）
    const st = await h.call('GET', `/api/status/${pendingId}`, { headers: ip('7.9.0.1') });
    expect(st.data.arrived_at).toBeTruthy();
  });

  it('arrived 不写 history 行（同一件事不该把列表刷屏，也不占当天额度）', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    const n = await notify(h, scanId, '7.9.1.1');
    await h.call('POST', `/api/notice/${n.data.pending_id}`, { headers: ip('7.9.1.1'), body: { kind: 'arrived' } });
    const hist = await h.call('GET', `/api/history/${token}`, { headers: ip('7.9.1.1') });
    expect(hist.data.length).toBe(1);
    expect(hist.data[0].status).toBe('pending');
  });

  it('resolved：状态与历史行一起变「已挪走」，不外呼', async () => {
    const h = makeHarness();
    const { token, scanId } = await registerOwner(h);
    const n = await notify(h, scanId, '7.9.2.1');
    const pendingId = n.data.pending_id;
    const before = h.outbound.length;

    const r = await h.call('POST', `/api/notice/${pendingId}`, { headers: ip('7.9.2.1'), body: { kind: 'resolved' } });
    expect(r.data).toMatchObject({ ok: true, status: 'resolved' });
    expect(h.outbound.length).toBe(before); // 结案不推任何人

    const st = await h.call('GET', `/api/status/${pendingId}`, { headers: ip('7.9.2.1') });
    expect(st.data.status).toBe('resolved');
    const hist = await h.call('GET', `/api/history/${token}`, { headers: ip('7.9.2.1') });
    expect(hist.data[0].status).toBe('resolved');
  });

  it('resolved 幂等；kind 不认识 400；通知不存在 404', async () => {
    const h = makeHarness();
    const { scanId } = await registerOwner(h);
    const { data } = await notify(h, scanId, '7.9.3.1');
    const a = await h.call('POST', `/api/notice/${data.pending_id}`, { body: { kind: 'resolved' } });
    const b = await h.call('POST', `/api/notice/${data.pending_id}`, { body: { kind: 'resolved' } });
    expect(a.data.status).toBe('resolved');
    expect(b.data.status).toBe('resolved');
    const bad = await h.call('POST', `/api/notice/${data.pending_id}`, { body: { kind: 'whatever' } });
    expect(bad.status).toBe(400);
    const missing = await h.call('POST', '/api/notice/nope', { body: { kind: 'resolved' } });
    expect(missing.status).toBe(404);
  });
});

describe('页面接线（源码级守卫）', () => {
  const page = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url), 'utf8');
  const app = page('app.js');
  const index = page('index.html');
  const manage = page('manage.html');
  const print = page('print.html');

  it('确认页有「我到车边了 / 已经挪走了」两个按钮，外加一个「已结束」视图', () => {
    expect(index).toContain('id="arrivedBtn"');
    expect(index).toContain('id="resolvedBtn"');
    expect(index).toContain('onclick="requestArrived()"');
    expect(index).toContain('onclick="requestResolved()"');
    expect(index).toContain('id="doneView"');
    expect(app).toContain('"confirmedView", "doneView"'); // 视图名单要带上它，否则两个视图会叠
  });

  it('轮询认得 resolved（否则页面永远停在「车主已确认」）', () => {
    expect(app).toContain('else if (data.status === "resolved")');
    expect(app).toContain('function showDoneView()');
    expect(app).toContain('showOnlyView("doneView")');
    expect(app).toContain('function postNotice(kind)');
    expect(app).toContain('arrivedNoticeSent');
  });

  it('管理页的历史状态映射认得 resolved（已挪走）', () => {
    expect(manage).toContain("resolved: '已挪走'");
  });

  it('打印页：版式 / 配色是缩略图卡片，不再是会被截断的下拉', () => {
    expect(print).not.toContain('<select id="layout">');
    expect(print).not.toContain('<select id="theme">');
    expect(print).toContain('<div class="thumb-grid" id="layout" role="radiogroup"');
    expect(print).toContain('data-value="card60"');
    expect(print).toContain('data-value="sheet90"');
    expect(print).toContain('data-value="violet"');
    expect(print).toContain('function initThumbGroup(id, apply)');
    expect(print).toContain("initThumbGroup('layout', (v) => { state.layout = v; });");
    expect(print).toContain("initThumbGroup('theme', (v) => { state.theme = v; });");
    expect(print).toContain('aria-pressed');
    // 缩略图要有形状差异（否则等于没缩略图）
    for (const cls of ['thumb-shape--tall', 'thumb-shape--wide', 'thumb-shape--round', 'thumb-shape--sheet9', 'thumb-shape--sheet10']) {
      expect(print, cls).toContain(cls);
    }
  });
});
