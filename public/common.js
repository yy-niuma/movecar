/**
 * 公共工具函数 - 扫码挪车
 */

/**
 * 获取完整车牌号（从 index.html 的 cell0~cell7 格子读取，或 register.html 的 select/input 读取）
 * @returns {string} 车牌号，如 "粤B12345"
 */
function getCarPlate() {
  // index.html 使用虚拟键盘，格子 id 为 cell0 ~ cell7
  let plate = '';
  for (let i = 0; i <= 7; i++) {
    const cell = document.getElementById('cell' + i);
    if (cell) plate += cell.textContent.trim().replace(/^省$|^字$/, '');
  }
  return plate;
}

/**
 * API 请求封装（15 秒超时）
 * @param {string} url
 * @param {RequestInit} options
 * @returns {Promise<any>}
 */
async function apiFetch(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(timeout);
    return await resp.json();
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}

/**
 * 显示错误消息（3 秒后自动清除）
 * @param {string} text
 */
function showErr(text) {
  const el = document.getElementById('msg');
  if (!el) return;
  el.textContent = text;
  el.className = 'msg err';
  if (window.MoveCarI18n) window.MoveCarI18n.apply();
  setTimeout(() => {
    if (el.textContent === text) {
      el.textContent = '';
      el.className = 'msg';
    }
  }, 3000);
}

/**
 * 显示成功消息（3 秒后自动清除）
 * @param {string} text
 */
function showOk(text) {
  const el = document.getElementById('msg');
  if (!el) return;
  el.textContent = text;
  el.className = 'msg ok';
  if (window.MoveCarI18n) window.MoveCarI18n.apply();
  setTimeout(() => {
    if (el.textContent === text) {
      el.textContent = '';
      el.className = 'msg';
    }
  }, 3000);
}

/**
 * 「发一条测试推送」：注册成功页 / 管理页共用。
 * 为什么要有：Bark Key 的格式校验挡得住乱写，挡不住「格式对、其实填错 / 换了手机没更新」——
 * 那种错要等到真被挡车时才发现收不到。点一下当场知道通不通。
 */
function testPushReasons(results) {
  const reasons = [];
  for (const r of results || []) {
    if (r && r.ok) continue;
    const err = String((r && r.error) || '');
    if (err === 'timeout' || err === 'no_channel') {
      reasons.push(err);
      continue;
    }
    const m = /^HTTP (\d{3})$/.exec(err);
    reasons.push(m ? 'http_' + m[1] : 'failed');
  }
  return reasons;
}

async function postTestPush(token) {
  // 同源部署用相对路径（common.js 被多页加载，各页的 API_BASE 都是空串，不互相耦合）
  const resp = await fetch('/api/owner/' + encodeURIComponent(token) + '/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok && data.ok === true, status: resp.status, data };
}

/**
 * 把服务端给的原因码翻成普通话（扫码的人看得懂的那种）。
 * 服务端只回原因码（timeout / no_channel / http_500 / failed），不暴露渠道类型。
 * 这些句子是 JS 拼的，所以要自己过一遍 i18n（common.js 不依赖 app.js 里的 tx，
 * 它也被 qr / register / manage 页加载，那些页没有 app.js）。
 */
function dlText(key, vars) {
  const I = window.MoveCarI18n;
  let s = I ? I.translateText(key, I.lang) : key;
  for (const k in vars || {}) s = s.split('{' + k + '}').join(String(vars[k]));
  return s;
}

function describeDelivery(delivery) {
  const reasons = (delivery && delivery.reasons) || [];
  if (!reasons.length) return '';
  return reasons
    .map((r) => {
      if (r === 'timeout') return dlText('车主设备未响应（推送超时）');
      if (r === 'no_channel') return dlText('车主没有可用的推送渠道');
      if (r === 'failed') return dlText('推送渠道网络异常');
      const m = /^http_(\d{3})$/.exec(r);
      if (m) {
        return Number(m[1]) >= 500
          ? dlText('推送服务暂时出错（{code}）', { code: m[1] })
          : dlText('推送渠道拒收（{code}，车主可能换了 Key）', { code: m[1] });
      }
      return dlText('推送失败');
    })
    .join('；');
}

/**
 * 关闭当前窗口（兼容不同浏览器）
 */
function closeWindow() {
  try {
    window.opener?.postMessage('closed', '*');
  } catch (_) {}
  try {
    window.close();
  } catch (_) {}
}
