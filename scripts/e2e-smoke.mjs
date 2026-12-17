#!/usr/bin/env node
/**
 * 端到端冒烟（CI 用）：真起一个 `wrangler dev`（workerd）+ 本地假 Bark 服务，
 * 跑一遍「健康检查 → 注册 → 通知 → 状态 → 历史 → 自助管理 → 删除」。
 *
 * 不发外网：BARK_BASE_URL 指向本地假服务器（127.0.0.1），假服务器只记请求不转发。
 * 用法：node scripts/e2e-smoke.mjs      （本地/CI 都能跑，失败退出码 1）
 */
import { spawn } from 'node:child_process';
import http from 'node:http';

const DEV_PORT = Number(process.env.E2E_PORT || 8790);
const BARK_PORT = Number(process.env.E2E_BARK_PORT || 8899);
const BASE = `http://127.0.0.1:${DEV_PORT}`;
const barkHits = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 假 Bark：收到什么记什么，永远回 200 {code:200}。 */
const mock = http.createServer((req, res) => {
  barkHits.push(req.url || '');
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ code: 200, message: 'success' }));
});

async function api(method, path, { body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
      init.headers['Content-Type'] = 'application/json';
    }
  }
  const resp = await fetch(BASE + path, init);
  const text = await resp.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: resp.status, data, headers: resp.headers };
}

async function waitForHealth(timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return await r.json();
    } catch {
      /* 还没起来 */
    }
    await sleep(1000);
  }
  throw new Error(`wrangler dev 在 ${timeoutMs}ms 内没有就绪（${BASE}/api/health）`);
}

const results = [];

/** 杀掉整个子进程组（npx → wrangler → workerd）。 */
function killTree(child) {
  if (!child || !child.pid) return;
  for (const sig of ['SIGTERM', 'SIGKILL']) {
    try { process.kill(-child.pid, sig); } catch { /* 已经死了 */ }
    try { child.kill(sig); } catch { /* 已经死了 */ }
  }
}

// 硬看门狗：CI 里绝不能因为子进程没退就挂死，超时直接失败退出
const WATCHDOG_MS = Number(process.env.E2E_WATCHDOG_MS || 300_000);
setTimeout(() => {
  console.error(`❌ 冒烟脚本超过 ${WATCHDOG_MS}ms 没结束，强制退出`);
  process.exit(2);
}, WATCHDOG_MS).unref();
function check(name, ok, extra = '') {
  results.push({ name, ok });
  console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` —— ${extra}` : ''}`);
  return ok;
}

async function run() {
  await new Promise((resolve) => mock.listen(BARK_PORT, '127.0.0.1', resolve));

  const child = spawn(
    'npx',
    [
      '--yes', 'wrangler@4', 'dev',
      '--port', String(DEV_PORT),
      '--var', 'GEO_GATE:off',
      '--var', `BARK_BASE_URL:http://127.0.0.1:${BARK_PORT}`,
    ],
    // detached：spawn 出来的是新的进程组，收尾时能连 npx 拉起的 wrangler/workerd 一起杀掉。
    // 不这么做，只杀 npx 的壳子会让管道一直被占着，Node 在 CI 里退不出来（job 挂死）。
    { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, CI: '1', NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' } },
  );
  let log = '';
  child.stdout.on('data', (d) => { log += d.toString(); });
  child.stderr.on('data', (d) => { log += d.toString(); });

  try {
    const health = await waitForHealth();
    check('健康检查 /api/health', health.ok === true, `version=${health.version}`);

    const reg = await api('POST', '/api/register', {
      body: { name: '端到端测试', bark_key: 'barkE2E123456', license_plates: ['粤B12345'] },
    });
    check('注册 200 且给 token / scan_id', reg.status === 200 && !!reg.data.token && !!reg.data.scan_id);
    const { token, scan_id: scanId } = reg.data || {};

    const sent = await api('POST', '/api/notify', {
      body: { scan_id: scanId, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    check('通知 200 且推送成功', sent.status === 200 && sent.data.success === true, sent.data.message);

    const hit = barkHits.map(decodeURIComponent).find((u) => u.includes('/confirm?key='));
    check('假 Bark 收到推送，且带确认链接', barkHits.length > 0 && !!hit, `hits=${barkHits.length}`);

    const st = await api('GET', `/api/status/${sent.data.pending_id}`);
    check('GET 状态是 pending（纯读，不再外呼）', st.status === 200 && st.data.status === 'pending');

    const hist = await api('GET', `/api/history/${token}`);
    check('历史里有 1 条', hist.status === 200 && hist.data.length === 1);

    const upd = await api('POST', `/api/owner/${token}`, { body: { name: '改名成功' } });
    check('自助管理改称呼', upd.status === 200 && upd.data.name === '改名成功');

    const got = await api('GET', `/api/owner/${token}`);
    check('读回配置是新称呼 + scan_id 一致', got.status === 200 && got.data.name === '改名成功' && got.data.scan_id === scanId);

    const plain = await api('POST', '/api/register', {
      body: JSON.stringify({ name: 'x', bark_key: 'barkPlain12345', license_plates: ['粤B12345'] }),
      headers: { 'Content-Type': 'text/plain' },
    });
    check('跨站简单请求（text/plain）被 415 挡下', plain.status === 415);

    // ── 夜间免打扰（静音时段）+ 紧急穿透 ──
    // 用一位新车主（没有历史冷却记录），窗口设成「现在 ±1 小时（北京时间）」，
    // 这样不管 CI 在一天里的什么时刻跑，都一定落在窗口里。
    const bjNow = new Date(Date.now() + 8 * 3600_000);
    const hm = (ms) => {
      const d = new Date(ms);
      return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    };
    const reg2 = await api('POST', '/api/register', {
      body: {
        name: '静音测试',
        bark_key: 'barkE2EMute12345',
        license_plates: ['粤B12345'],
        mute_enabled: true,
        mute_start: hm(bjNow.getTime() - 3600_000),
        mute_end: hm(bjNow.getTime() + 3600_000),
      },
    });
    check('注册时就打开静音时段', reg2.status === 200 && !!reg2.data.scan_id);
    const scan2 = reg2.data.scan_id;
    const hitsBefore = barkHits.length;

    const muted = await api('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '203.0.113.9' },
      body: { scan_id: scan2, scenario: '小区', user_lat: 22.5, user_lon: 114.0 },
    });
    check(
      '静音窗口内不推送（回 muted + can_preempt，假 Bark 没收到新推送）',
      muted.status === 200 && muted.data.muted === true && muted.data.can_preempt === true && barkHits.length === hitsBefore,
      `hits=${barkHits.length - hitsBefore}`,
    );

    const forced = await api('POST', '/api/notify', {
      headers: { 'CF-Connecting-IP': '203.0.113.9' },
      body: { scan_id: scan2, scenario: '小区', user_lat: 22.5, user_lon: 114.0, preempt: true },
    });
    const forcedHits = barkHits.map(decodeURIComponent).filter((u) => u.includes('越过免打扰'));
    check(
      '带 preempt: true 立刻穿透且标题带 🌙 标记（被挡那次不记冷却）',
      forced.status === 200 && forced.data.success === true && forcedHits.length === 1,
      `hits=${barkHits.length - hitsBefore}`,
    );

    const owner2 = await api('GET', `/api/owner/${reg2.data.token}`);
    check(
      '管理接口读回静音设置',
      owner2.status === 200 && owner2.data.mute.enabled === true,
      JSON.stringify(owner2.data.mute),
    );

    // 顺手删掉静音测试车主：不删的话它的 bark_key 会留在本地 dev KV 里，
    // 下次本地再跑这个脚本就会撞「该 Bark Key 已注册」而 400（CI 每次都是干净的，本地不是）
    const del2 = await api('POST', `/api/owner/${reg2.data.token}/delete`, { body: { confirm: true } });
    check('静音测试车主也删得掉（本地可重复跑）', del2.status === 200 && del2.data.ok === true);

    const del = await api('POST', `/api/owner/${token}/delete`, { body: { confirm: true } });
    check('删除我的数据 200', del.status === 200 && del.data.ok === true);

    const gone = await api('GET', `/api/scan/${scanId}`);
    check('删除后二维码 404', gone.status === 404);
  } finally {
    killTree(child);
    await sleep(300);
    try { mock.close(); } catch { /* ignore */ }
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    console.error(`\n${failed.length} 项失败：${failed.map((f) => f.name).join('、')}`);
    if (log) console.error('\n--- wrangler dev 输出（尾部）---\n' + log.slice(-4000));
    process.exit(1);
  }
  console.log(`\n端到端冒烟 ${results.length}/${results.length} 项通过`);
  process.exit(0);
}

run().catch((err) => {
  console.error('冒烟脚本自身出错：', err);
  try { mock.close(); } catch { /* ignore */ }
  process.exit(1);
});
