const API_BASE = ''; // 同源部署（Worker Assets）：用相对路径，不再硬编码域名
const params = new URLSearchParams(window.location.search);
const scanId = params.get('scan_id');
const token = params.get('token');
const ownerToken = token || '';
const carLat = 0, carLon = 0;
let currentPendingId = null;
let currentUrgency = 'high';
const savedMsg = '';
let savedScenario = '小区';

// ── 动态文案的多语言 ──────────────────────────────────────────────
// i18n.js 是按「文本节点原文」精确匹配的：它把首次见到的文本记进 WeakMap，
// 之后同一个节点被改成别的中文再 apply() 是翻不动的（会拿旧原文去查字典）。
// 所以 JS 里拼的文案必须在**赋值那一刻**就翻：tx() / tpl()。
/** 翻一段文案；没有 i18n.js（例如单测环境）就原样返回。 */
function tx(s) {
  const I = window.MoveCarI18n;
  return I ? I.translateText(s, I.lang) : s;
}

/** 带占位符的文案：先整句翻译，再替换 {n} / {code} 这类占位符。 */
function tpl(key, vars) {
  let s = tx(key);
  for (const k in vars) s = s.split('{' + k + '}').join(String(vars[k]));
  return s;
}

// ── 车牌键盘数据 ──
const PROVINCES = ['京','津','沪','渝','冀','豫','云','辽','黑','湘','皖','鲁','新','苏','浙','赣','鄂','桂','甘','晋','蒙','陕','吉','闽','贵','粤','青','藏','川','宁','琼'];
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('');
const DIGITS  = '0123456789'.split('');

// 车牌状态
// ⚠️ 「新能源（8 位）」不再是一个手勾的开关：8 位新能源车牌和 7 位普通车牌本来就靠位数区分，
// 让用户自己勾只会勾错（实测：勾了忘记取消 → 提交 8 位被拒；不勾 → 真新能源牌输不完）。
// 现在 8 个格子一直在，填几位算几位，getCarPlate() 拼出来的长度就是结果（7 或 8）。
const plateData = ['', '', '', '', '', '', '', ''];
let activeIndex = 0;
let keyboardShown = false;

const TOTAL_CHARS   = 8;
const REGULAR_COUNT = 7; // 粤B12345

// ── 初始化键盘 DOM ──
function buildKeyboard() {
  const pRows = [PROVINCES.slice(0,10), PROVINCES.slice(10,20), PROVINCES.slice(20,31)];
  pRows.forEach((row, ri) => {
    const el = document.getElementById('kbRowP' + ri);
    el.innerHTML = '';
    row.forEach(p => {
      const btn = makeKbBtn(p, 'province-key', () => onKey(p));
      el.appendChild(btn);
    });
  });
  const lRows = [LETTERS.slice(0,9), LETTERS.slice(9,18), LETTERS.slice(18,26)];
  lRows.forEach((row, ri) => {
    const el = document.getElementById('kbRowL' + ri);
    el.innerHTML = '';
    row.forEach(l => {
      const btn = makeKbBtn(l, 'letter-key', () => onKey(l));
      el.appendChild(btn);
    });
  });
  const dRows = [DIGITS.slice(0,5), DIGITS.slice(5,10)];
  dRows.forEach((row, ri) => {
    const el = document.getElementById('kbRowD' + ri);
    el.innerHTML = '';
    row.forEach(d => {
      const btn = makeKbBtn(d, 'digit-key', () => onKey(d));
      el.appendChild(btn);
    });
  });
}

function makeKbBtn(text, cls, handler) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'kb-key ' + cls;
  btn.textContent = text;
  btn.addEventListener('click', handler);
  return btn;
}

// ── 键盘标签切换 ──
function showKbTab(tab) {
  ['P','L','D'].forEach(t => {
    for (let r = 0; r < 3; r++) {
      const el = document.getElementById('kbRow' + t + r);
      if (el) el.style.display = 'none';
    }
  });
  document.getElementById('kbTabProvince').classList.remove('active');
  document.getElementById('kbTabLetter').classList.remove('active');
  document.getElementById('kbTabDigit').classList.remove('active');

  if (tab === 'province') {
    for (let r = 0; r < 3; r++) document.getElementById('kbRowP'+r).style.display = 'flex';
    document.getElementById('kbTabProvince').classList.add('active');
  } else if (tab === 'letter') {
    for (let r = 0; r < 3; r++) document.getElementById('kbRowL'+r).style.display = 'flex';
    document.getElementById('kbTabLetter').classList.add('active');
  } else if (tab === 'digit') {
    for (let r = 0; r < 2; r++) document.getElementById('kbRowD'+r).style.display = 'flex';
    document.getElementById('kbTabDigit').classList.add('active');
  }
}

// ── 按键处理 ──
function onKey(char) {
  const maxIdx = TOTAL_CHARS;
  if (activeIndex >= maxIdx) return;
  plateData[activeIndex] = char;
  updatePlateDisplay();
  activeIndex++;
  updateActiveCell();
  updatePlateHint();
  keepActiveCellVisible();

  if (activeIndex < maxIdx) {
    // 智能切键盘：自动切换到下一位对应的键盘
    if (activeIndex === 1) showKbTab('letter');
    else if (activeIndex >= 2) showKbTab('digit');
  }
}

// ── 删除 ──
function onDelete() {
  if (activeIndex > 0) {
    activeIndex--;
    plateData[activeIndex] = '';
    updatePlateDisplay();
    updateActiveCell();
    updatePlateHint();
  }
}

// ── 更新格子显示 ──
function updatePlateDisplay() {
  for (let i = 0; i < TOTAL_CHARS; i++) {
    const cell = document.getElementById('cell' + i);
    if (!cell) continue;
    // 8 个格子始终可见（新能源第 8 位不填就当它是普通 7 位车牌）
    if (i === 0 || i === 1) {
      if (plateData[i]) {
        cell.textContent = plateData[i];
        cell.classList.remove('empty');
        cell.classList.add('filled');
      } else {
        cell.textContent = i === 0 ? '省' : '字';
        cell.classList.add('empty');
        cell.classList.remove('filled');
      }
    } else if (i === REGULAR_COUNT) {
      // 第 8 格留空时给个「新」占位，提示这里只给新能源牌填
      cell.textContent = plateData[i] || '新';
      cell.classList.toggle('empty', !plateData[i]);
      cell.classList.toggle('filled', Boolean(plateData[i]));
    } else {
      cell.textContent = plateData[i] || '';
      if (plateData[i]) {
        cell.classList.remove('empty');
        cell.classList.add('filled');
      } else {
        cell.classList.add('empty');
        cell.classList.remove('filled');
      }
    }
  }
}

// ── 更新活跃格子 ──
function updateActiveCell() {
  const maxIdx = TOTAL_CHARS;
  for (let i = 0; i < TOTAL_CHARS; i++) {
    const cell = document.getElementById('cell' + i);
    if (!cell) continue;
    if (i === activeIndex && i < maxIdx) {
      cell.classList.add('active');
    } else {
      cell.classList.remove('active');
    }
  }
}

// ── 点击格子 ──
document.querySelectorAll('.plate-char-cell').forEach(cell => {
  cell.addEventListener('click', e => {
    e.stopPropagation();
    const idx = parseInt(cell.dataset.index);
    if (idx >= TOTAL_CHARS) return;
    activeIndex = idx;
    updateActiveCell();
    showKeyboard();
    if (idx === 0) showKbTab('province');
    else if (idx === 1) showKbTab('letter');
    else showKbTab('digit');
  });
});

// ── 显示键盘 ──
// 键盘是 fixed 贴底抽屉：它占的高度必须从页面底部让出来（--kb-h → body padding-bottom），
// 否则小屏（375×667）上车牌格被盖住又滚不上来（原来 body.keyboard-open 还写了
// overflow:hidden，scrollY 恒为 0，scrollIntoView 完全无效）。
function syncKeyboardSpace() {
  const kb = document.getElementById('virtKeyboard');
  const shown = kb.classList.contains('show');
  const h = shown ? Math.ceil(kb.getBoundingClientRect().height) : 0;
  document.documentElement.style.setProperty('--kb-h', h + 'px');
}

function keepActiveCellVisible() {
  const cell = document.querySelector('.plate-char-cell.active');
  const kb = document.getElementById('virtKeyboard');
  if (!cell || !kb.classList.contains('show')) return;
  const overlap = cell.getBoundingClientRect().bottom + 16 - kb.getBoundingClientRect().top;
  if (overlap > 0) window.scrollBy({ top: overlap, behavior: 'auto' });
}

function showKeyboard() {
  const kb = document.getElementById('virtKeyboard');
  kb.classList.add('show');
  document.body.classList.add('keyboard-open');
  keyboardShown = true;
  showKbTab('province');
  // ⚠️ 必须同步量一次 + 同步滚：只挂在 requestAnimationFrame 里，被节流 / 后台的
  // 标签页（以及无头浏览器）根本不会触发回调 ⇒ --kb-h 永远是空、格子照样被盖住。
  // 类已经加上去了，getBoundingClientRect 会当场强制布局，量出来的高度就是准的。
  syncKeyboardSpace();
  keepActiveCellVisible();
  // 真机上安全区 / 字体渲染可能要等一帧才落定，再校一次（不影响上面同步那次的正确性）
  requestAnimationFrame(() => {
    syncKeyboardSpace();
    keepActiveCellVisible();
  });
  if (navigator.userAgent.match(/iphone|ipad/i)) {
    kb.style.paddingBottom = 'max(8px, env(safe-area-inset-bottom))';
  }
}

// ── 隐藏键盘 ──
function hideKeyboard() {
  document.getElementById('virtKeyboard').classList.remove('show');
  document.body.classList.remove('keyboard-open');
  keyboardShown = false;
  syncKeyboardSpace();
}

// ── 点击空白隐藏键盘 ──
document.addEventListener('click', e => {
  const wrapper = document.getElementById('plateWrapper');
  if (keyboardShown && wrapper && !wrapper.contains(e.target)) {
    hideKeyboard();
  }
});

// ── 键盘标签 ──
document.getElementById('kbTabProvince').addEventListener('click', () => showKbTab('province'));
document.getElementById('kbTabLetter').addEventListener('click', () => showKbTab('letter'));
document.getElementById('kbTabDigit').addEventListener('click', () => showKbTab('digit'));

// ── 键盘功能键 ──
document.getElementById('kbDelete').addEventListener('click', onDelete);
document.getElementById('kbHide').addEventListener('click', hideKeyboard);
document.getElementById('kbConfirm').addEventListener('click', () => {
  updatePlateHint();
  hideKeyboard();
});

// ── 车牌提示更新 ──
function updatePlateHint() {
  const filled = plateData.filter(v => v).length;
  const hint = document.getElementById('plateHint');
  const plate = getCarPlate();
  if (filled === 0) {
    hint.textContent = tx('请点击格子输入车牌号');
    hint.className = 'hint';
  } else if (filled < REGULAR_COUNT) {
    // 7 位才够一个普通车牌；8 位是新能源（第 8 位不填就当 7 位）
    hint.textContent = tpl('已填写 {n} 位', { n: filled + '/' + REGULAR_COUNT });
    hint.className = 'hint is-accent';
  } else {
    hint.textContent = tx('车牌：') + plate;
    hint.className = 'hint is-ok';
  }
}

// ── 获取车牌号 ──
function getCarPlate() {
  // 8 格全算：7 位 = 普通车牌，8 位 = 新能源，位数自己说明问题
  return plateData.slice(0, TOTAL_CHARS).join('');
}

// ── 初始化 ──
buildKeyboard();
updatePlateDisplay();
updateActiveCell();
updatePlateHint();

// ── 紧急程度按钮 ──
document.querySelectorAll('.urgency-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.urgency-btn').forEach(b => {
      b.classList.remove('active-critical', 'active-high', 'active-warning');
    });
    const val = btn.dataset.val;
    btn.classList.add('active-' + val);
    document.getElementById('urgency').value = val;
    currentUrgency = val;
  });
});

if (!scanId && !token) {
  document.getElementById('msg').textContent = tx('无效的二维码，请重新扫描。');
  document.getElementById('msg').className = 'msg err';
  document.getElementById('submitBtn').disabled = true;
} else {
  // v2：/api/scan 只回答「码有效吗 + 车主称呼」，不再把 owner token 交给扫码者。
  // 发通知时直接提交 scan_id；旧二维码里的 token 写法继续兼容。
  // scanId / token 来自 URL，拼进路径前必须转义（原来裸拼，`../` 会被浏览器归一化到别的路径）。
  const lookupEndpoint = scanId
    ? '/api/scan/' + encodeURIComponent(scanId)
    : '/api/qr/' + encodeURIComponent(token);
  fetch(API_BASE + lookupEndpoint).then(r => r.json()).then(data => {
    if (scanId && data && data.valid === false) {
      document.getElementById('msg').textContent = tx('二维码已失效，请联系车主。');
      document.getElementById('msg').className = 'msg err';
      document.getElementById('submitBtn').disabled = true;
    }
  }).catch(() => {});
}

// 留言按钮
let selectedMsg = '';
document.querySelectorAll('.msg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.msg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedMsg = btn.dataset.msg;
  });
});

// 场景按钮
document.querySelectorAll('.scenario-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.scenario-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    savedScenario = btn.dataset.val;
    document.getElementById("scenario").value = btn.dataset.val;
    // 冷却期间不许把按钮重新点亮（原来无条件 false，等于自己绕过了 5 分钟冷却）
    if (cooldownLeft <= 0) document.getElementById("submitBtn").disabled = false;
  });
});

function showTimeoutRetry() {
  document.getElementById("loadingText").textContent = tx("发送超时，请重试");
  document.getElementById("retryBtn").classList.add("show");
}

function backToForm() {
  document.getElementById("waitingView").style.display = "none";
  document.getElementById("confirmedView").style.display = "none";
  document.getElementById("formView").style.display = "block";
}

function closeWindow() {
  if (window.opener) window.close();
  else window.location.href = location.origin + "/index.html";
}

let submitController = null;

// ── 提示信息 ──
function showErr(text) {
  const el = document.getElementById("msg");
  el.textContent = text;
  // className 必须是 "msg err"（style.css 里只有 .msg.err，写成 error 不生效）
  el.className = "msg err";
}

function showLoading(text) {
  document.getElementById("loadingText").textContent = text;
  document.getElementById("loadingOverlay").classList.add("show");
}

function hideLoading() {
  document.getElementById("loadingOverlay").classList.remove("show");
}

// ── 获取位置 ──
// 原来没给 getCurrentPosition 传 timeout：权限弹窗被忽略 / 定位服务卡住时，
// 按钮文案永久停在「正在获取位置...」，按钮也不会恢复可点（实测直接挂起）。
function getLocation() {
  const btn = document.getElementById("getLocBtn");
  const hint = document.getElementById("locHint");
  if (!navigator.geolocation) {
    showErr(tx("浏览器不支持定位功能"));
    return;
  }
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = tx("正在获取位置...");
  hint.textContent = tx("正在获取位置...");
  hint.className = "hint";
  navigator.geolocation.getCurrentPosition(
    pos => {
      document.getElementById("userLat").value = pos.coords.latitude;
      document.getElementById("userLon").value = pos.coords.longitude;
      hint.textContent = tx("位置已获取");
      hint.className = "hint is-ok";
      btn.classList.add("success");
      btn.textContent = tx("重新获取位置");
      btn.disabled = false;
    },
    err => {
      const timeout = err && err.code === 3;
      hint.textContent = timeout
        ? tx("定位超时了，可以重试；不填定位也能通知，只是要等 30 秒后发送")
        : tx("拿不到位置（未授权或定位不可用）；不填定位也能通知，只是要等 30 秒后发送");
      hint.className = "hint is-err";
      btn.textContent = "获取当前位置";
      btn.disabled = false;
    },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
  );
}

document.getElementById("getLocBtn").addEventListener("click", getLocation);

function doSubmit() {
  const msg = document.getElementById("msg");
  msg.textContent = "";
  msg.className = "msg";
  arrivedNoticeSent = false; // 新的一次通知：上一次的「已告知车主」状态作废
  if (!selectedMsg) { showErr(tx("请选择情况说明")); return; }
  // ⚠️ 被挡车牌在服务端是可选项（car_plate 可空），页面原来却强制 7 位：
  // 现实中很多人真的没注意挡住自己的是哪辆车，被拦在这一步就直接放弃了。
  // 现在：可以不填；只填了一半才提示补齐。
  const carPlate = getCarPlate();
  if (carPlate && carPlate.length < 7) {
    showErr(tx("车牌号还没填完（不填也能通知；要清空请点键盘上的「删除」）"));
    return;
  }
  const userLat = parseFloat(document.getElementById("userLat").value) || 0;
  const userLon = parseFloat(document.getElementById("userLon").value) || 0;
  doNotify(savedScenario, currentUrgency, selectedMsg, userLat, userLon);
}

function doNotify(scenario, urgency, message, userLat, userLon, preempt) {
  showLoading(tx("发送中..."));
  submitController = new AbortController();
  const timeout = setTimeout(() => {
    submitController.abort();
    hideLoading();
    showTimeoutRetry();
  }, 15000);
  fetch(API_BASE + "/api/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      // v2：扫码来的通知直接交 scan_id（不再把车主的 token 放在页面上）
      ...(scanId ? { scan_id: scanId } : { token: ownerToken }),
      scenario, message, urgency, user_lat: userLat, user_lon: userLon, car_plate: getCarPlate(),
      // preempt：越过车主设的夜间免打扰（只有扫码者点了「仍然立即通知」才会带）
      ...(preempt ? { preempt: true } : {}),
    }),
    signal: submitController.signal,
  }).then(resp => {
    clearTimeout(timeout);
    return resp.json();
  }).then(data => {
    hideLoading();
    if (data.success) {
      document.getElementById("muteBypassBtn").style.display = "none";
      if (data.pending_id && !userLat) {
        currentPendingId = data.pending_id;
        showWaitingCountdown(data.pending_id);
      } else if (data.pending_id) {
        // ⚠️ 有定位这条快路径以前到「已通知车主」就结束了 —— 给了定位（体验更好）的人
        // 反而看不到车主确认 / 拒绝。现在两条路都进等待态（pollOwnerConfirmation）。
        currentPendingId = data.pending_id;
        pendingId = data.pending_id;
        arrivedNoticeSent = false;
        showSuccessView();
        waitOwnerConfirmation();
      } else {
        showSuccessView();
      }
    } else if (data.muted) {
      showMuted(data);
    } else {
      // ⚠️ 4xx 的原因在 detail 里（cooldown / 限流 / 额度），429 也是 detail。
      // 原来只读 data.message ⇒ 真实原因被丢成「请稍后重试」，用户只会反复点。
      showErr(tx("发送失败：") + (data.detail || data.message || tx("请稍后重试")));
    }
  }).catch(err => {
    clearTimeout(timeout);
    hideLoading();
    if (err.name === "AbortError") showTimeoutRetry();
    else showErr(tx("网络错误，请稍后重试"));
  });
}

// ── 车主开了夜间免打扰：如实告知 + 给一个「仍然立即通知」的紧急通道 ──
function showMuted(data) {
  const el = document.getElementById("msg");
  el.textContent = data.message || tx("车主已开启夜间免打扰，本次没有推送。");
  el.className = "msg err";
  const btn = document.getElementById("muteBypassBtn");
  if (btn) btn.style.display = "block";
}

/** 「仍然立即通知」：带 preempt 再发一次（真被堵住的人不该被免打扰挡死）。 */
function bypassMute() {
  const msgEl = document.getElementById("msg");
  msgEl.textContent = "";
  msgEl.className = "msg";
  const btn = document.getElementById("muteBypassBtn");
  if (btn) btn.style.display = "none";
  const userLat = parseFloat(document.getElementById("userLat").value) || 0;
  const userLon = parseFloat(document.getElementById("userLon").value) || 0;
  doNotify(savedScenario, currentUrgency, selectedMsg, userLat, userLon, true);
}

// ── 环形倒计时 ──
let countdownInterval = null;
let countdownSeconds = 30;
const CIRCUMFERENCE = 326.73;

function updateCountdownRing(seconds) {
  const offset = CIRCUMFERENCE * (1 - seconds / 30);
  const progress = document.getElementById("countdownProgress");
  const timer = document.getElementById("countdownTimer");
  if (progress) progress.style.strokeDashoffset = offset;
  if (timer) timer.textContent = seconds;
}

function startLocalCountdown(fromSeconds, onComplete) {
  countdownSeconds = fromSeconds;
  updateCountdownRing(countdownSeconds);
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = setInterval(() => {
    countdownSeconds--;
    updateCountdownRing(countdownSeconds);
    if (countdownSeconds <= 0) {
      clearInterval(countdownInterval);
      countdownInterval = null;
      if (onComplete) onComplete();
    }
  }, 1000);
}

// ── 30 秒倒计时等待视图 ──
let pendingId = null;

function showWaitingCountdown(nid) {
  pendingId = nid;
  showOnlyView("waitingView");
  document.getElementById("sendAfterCountdownBtn").style.display = "none";
  document.getElementById("countdownWrapper").style.display = "flex";
  document.getElementById("waitingIcon").textContent = "⏳";
  document.getElementById("waitingTitle").textContent = tx("等待发送...");
  document.getElementById("waitingDesc").textContent = "为防止恶意骚扰，需等待 30 秒后才能发送通知";
  document.getElementById("waitingTip").textContent = tx("正在等待...");
  updateCountdownRing(30);

  // 开始本地倒计时，同时轮询服务端
  startLocalCountdown(30, () => {
    document.getElementById("sendAfterCountdownBtn").style.display = "block";
    document.getElementById("countdownWrapper").style.display = "none";
    document.getElementById("waitingIcon").textContent = "✅";
    document.getElementById("waitingTitle").textContent = tx("可以发送了");
    document.getElementById("waitingDesc").textContent = tx("已等待足够时间，现在可以发送通知");
  });

  pollPendingStatus();
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = setInterval(pollPendingStatus, 2000);
}

function pollPendingStatus() {
  if (!pendingId) return;
  fetch(API_BASE + "/api/status/" + pendingId)
    .then(r => r.json())
    .then(data => {
      // waiting_confirmation：还在 30 秒静默期（v2 的 GET 不再触发推送，只报剩余时间）
      if (data.status === "waiting_confirmation") {
        const remain = data.remaining_seconds !== undefined ? data.remaining_seconds : 0;
        if (remain > 0) {
          countdownSeconds = remain;
          updateCountdownRing(remain);
          document.getElementById("waitingTip").textContent = tpl("还剩 {n} 秒...", { n: remain });
          return;
        }
        if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
        document.getElementById("countdownWrapper").style.display = "none";
        document.getElementById("sendAfterCountdownBtn").style.display = "block";
        document.getElementById("waitingIcon").textContent = "✅";
        document.getElementById("waitingTitle").textContent = tx("可以发送了");
        document.getElementById("waitingDesc").textContent = tx("已等待足够时间，请点击下方按钮通知车主");
        document.getElementById("waitingTip").textContent = "";
        return;
      }
      if (data.status === "pending") {
        if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
        document.getElementById("waitingView").style.display = "block";
        document.getElementById("countdownWrapper").style.display = "none";
        document.getElementById("waitingIcon").textContent = "🔄";
        document.getElementById("waitingTitle").textContent = tx("等待车主确认...");
        document.getElementById("waitingDesc").textContent = tx("请稍候，车主确认后会通知您");
        pollOwnerConfirmation();
      } else if (data.status === "failed") {
        if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
        document.getElementById("waitingView").style.display = "none";
        document.getElementById("formView").style.display = "block";
        const why = describeDelivery(data.delivery);
        showErr(tx("通知发送失败") + (why ? "：" + why : "") + tx("，请稍后重试"));
      } else {
        if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
        document.getElementById("waitingView").style.display = "none";
        document.getElementById("formView").style.display = "block";
      }
    })
    .catch(() => {});
}

/** 快路径（有定位）进等待态：在成功页上挂一句提示，并开始轮询车主确认。 */
function waitOwnerConfirmation() {
  const hint = document.getElementById("ownerPollHint");
  if (hint) {
    hint.textContent = tx("正在等车主确认…");
    hint.style.display = "block";
  }
  pollOwnerConfirmation();
}

function pollOwnerConfirmation() {
  if (!pendingId) return;
  const interval2 = setInterval(() => {
    fetch(API_BASE + "/api/status/" + pendingId)
      .then(r => r.json())
      .then(data => {
        if (data.status === "confirmed") { clearInterval(interval2); showConfirmedView(data); }
        else if (data.status === "rejected") { clearInterval(interval2); showRejectedView(); }
        else if (data.status === "resolved") { clearInterval(interval2); showDoneView(); }
      }).catch(() => {});
  }, 5000);
}

/** 事情结了：显示「已结束」（扫码者点了「已经挪走了」，或轮询看到 status=resolved）。 */
function showDoneView() {
  if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
  showOnlyView("doneView");
  focusView("doneView");
}

/**
 * POST /api/notice/{pending_id} —— 扫码者给车主的一次性状态回传。
 * 授权就是 pending_id 本身（只在 /api/notify 的响应里给过扫码的人）。
 */
function postNotice(kind) {
  return fetch(API_BASE + "/api/notice/" + pendingId, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind }),
  }).then(r => r.json().then(data => ({ ok: r.ok, status: r.status, data })));
}

/** 「我到车边了」→ 给车主补一条轻量推送（每条通知最多一次，服务端幂等）。 */
function requestArrived() {
  if (!pendingId) return;
  const btn = document.getElementById("arrivedBtn");
  const tip = document.getElementById("noticeTip");
  btn.disabled = true;
  btn.textContent = tx("正在告知车主...");
  postNotice("arrived")
    .then(({ ok, data }) => {
      if (ok && data.ok) {
        arrivedNoticeSent = true;
        btn.textContent = tx("已告知车主你到车边了");
        btn.disabled = true;
        tip.textContent = data.already ? tx("已经告知过车主了") : tx("已告知车主你到车边了");
        tip.className = "hint is-ok";
      } else {
        btn.disabled = false;
        btn.textContent = tx("🚗 我到车边了");
        tip.textContent = tx("没通知到车主（推送渠道没通），可以先打电话");
        tip.className = "hint is-err";
      }
    })
    .catch(() => {
      btn.disabled = false;
      btn.textContent = tx("🚗 我到车边了");
      tip.textContent = tx("网络错误，请稍后重试");
      tip.className = "hint is-err";
    });
}

/** 「已经挪走了」→ 结掉这件事（不外呼；管理页那条会变成「已挪走」）。 */
function requestResolved() {
  if (!pendingId) return;
  const btn = document.getElementById("resolvedBtn");
  const tip = document.getElementById("noticeTip");
  btn.disabled = true;
  btn.textContent = tx("正在结束...");
  postNotice("resolved")
    .then(({ ok, data }) => {
      if (ok && data.ok) {
        showDoneView();
        return;
      }
      btn.disabled = false;
      btn.textContent = tx("✅ 已经挪走了");
      tip.textContent = tx("没结束成功，请稍后再试");
      tip.className = "hint is-err";
    })
    .catch(() => {
      btn.disabled = false;
      btn.textContent = tx("✅ 已经挪走了");
      tip.textContent = tx("网络错误，请稍后重试");
      tip.className = "hint is-err";
    });
}

/** 车主拒绝了：给一个「再提醒一次」的出口（服务端每条通知只允许一次，且吃 IP 冷却）。 */
function showRejectedView() {
  showOnlyView("rejectedView");
  document.getElementById("nudgeTip").textContent = "";
  document.getElementById("nudgeBtn").disabled = false;
  document.getElementById("nudgeBtn").style.display = "block";
  focusView("rejectedView");
}

/** POST {pending_id} —— 车主已拒绝时服务端走「再提醒」分支。 */
function doNudge() {
  if (!pendingId) return;
  const btn = document.getElementById("nudgeBtn");
  const tip = document.getElementById("nudgeTip");
  btn.disabled = true;
  btn.textContent = tx("提醒中...");
  fetch(API_BASE + "/api/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pending_id: pendingId }),
  })
    .then(r => r.json().then(data => ({ ok: r.ok, status: r.status, data })))
    .then(({ ok, status, data }) => {
      btn.textContent = tx("🔔 再提醒车主一次");
      if (ok && data.success) {
        btn.style.display = "none";
        document.getElementById("rejectedView").style.display = "none";
        document.getElementById("waitingView").style.display = "block";
        document.getElementById("waitingIcon").textContent = "🔄";
        document.getElementById("waitingTitle").textContent = tx("已再次提醒车主");
        document.getElementById("waitingDesc").textContent = tx("请稍候，车主确认后会通知您");
        document.getElementById("waitingTip").textContent = "";
        pollOwnerConfirmation();
      } else if (status === 429) {
        btn.style.display = "none";
        tip.textContent = data.detail || tx("暂时不能再提醒了");
      } else {
        btn.disabled = false;
        tip.textContent = data.detail || tx("提醒失败，请稍后重试");
      }
    })
    .catch(() => {
      btn.disabled = false;
      btn.textContent = tx("🔔 再提醒车主一次");
      tip.textContent = tx("网络错误，请稍后重试");
    });
}

/** 扫码者是否已经回传过「我到车边了」（服务端每条通知只推一次，前端按钮跟着锁）。 */
let arrivedNoticeSent = false;

/** 只留一个视图可见（视图 id 见 index.html）。 */
const ALL_VIEWS = ["formView", "successView", "waitingView", "rejectedView", "confirmedView", "doneView"];

function showOnlyView(id) {
  for (const v of ALL_VIEWS) {
    const el = document.getElementById(v);
    if (el) el.style.display = v === id ? "block" : "none";
  }
}

function showConfirmedView(data) {
  if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
  // ⚠️ 原来只藏了 waitingView：从成功页轮询过来时 successView 会叠在 confirmedView 上（实测两个都 block）
  showOnlyView("confirmedView");
  // 已经回传给车主的状态要能看出来（刷新页面后别又变回「我到车边了」）
  const arrivedBtn = document.getElementById("arrivedBtn");
  const tip = document.getElementById("noticeTip");
  if (arrivedBtn) {
    arrivedBtn.disabled = Boolean(arrivedNoticeSent || (data && data.arrived_at));
    arrivedBtn.textContent = arrivedNoticeSent ? tx("已告知车主你到车边了") : tx("🚗 我到车边了");
  }
  if (tip) tip.textContent = "";
  if (data.requester_lat && data.requester_lon) {
    const link = document.getElementById("ownerMapLink");
    link.href = "https://maps.apple.com/?q=&ll=" + data.requester_lat + "," + data.requester_lon;
    document.getElementById("ownerLocationBox").style.display = "block";
  }
}


/** 视图切换后把焦点移到新视图容器上；容器不存在就安静跳过。 */
function focusView(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.setAttribute("tabindex", "-1");
  try { el.focus(); } catch (_) {}
}

// ── 5 分钟冷却（服务端硬限制：同 IP 对同车主 5 分钟一条）──────────────
// 原来是 showSuccessView 里的一个局部计时器：点了「返回」之后 formView 回来，
// 但 submitBtn 还是 disabled、也没有任何解释（实测：成功页返回后两个视图同时可见 + 按钮点不动）。
// 现在冷却状态是模块级的，两个视图共用，返回后按钮和提示都跟着它走。
let cooldownLeft = 0;
let cooldownTimer = null;

function renderCooldown() {
  const tip = document.getElementById("cooldownTip");
  const formTip = document.getElementById("cooldownFormTip");
  const submitBtn = document.getElementById("submitBtn");
  const text = cooldownLeft > 0 ? tpl("⏱️ {n}分钟后可再次提交", { n: Math.ceil(cooldownLeft / 60) }) : "";
  if (tip) {
    tip.textContent = text;
    tip.style.display = cooldownLeft > 0 ? "block" : "none";
  }
  if (formTip) {
    formTip.textContent = text;
    formTip.style.display = cooldownLeft > 0 ? "block" : "none";
  }
  if (submitBtn) submitBtn.disabled = cooldownLeft > 0;
}

function startCooldown(seconds) {
  cooldownLeft = seconds;
  if (cooldownTimer) clearInterval(cooldownTimer);
  renderCooldown();
  cooldownTimer = setInterval(() => {
    cooldownLeft -= 1;
    if (cooldownLeft <= 0) {
      cooldownLeft = 0;
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
    renderCooldown();
  }, 1000);
}

function showSuccessView() {
  if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
  showOnlyView("successView");
  const pollHint = document.getElementById("ownerPollHint");
  if (pollHint && !pendingId) pollHint.style.display = "none";
  focusView("successView");
  const backBtn = document.getElementById("backToFormBtn");
  backBtn.style.display = "inline-block";
  startCooldown(300);
  backBtn.onclick = () => {
    // 成功页也要一起收起来 —— 原来只切了 confirmedView / formView，
    // 于是 successView 和 formView 同时可见，按钮却还是禁用的。
    document.getElementById("successView").style.display = "none";
    document.getElementById("formView").style.display = "block";
    focusView("formView");
  };
}

function doSendAfterCountdown() {
  // 必须带 pending_id 调 /api/notify，否则会新建第二条通知，
  // 真正把它发出去的是 GET /api/status 的副作用。v2 改成显式 POST pending_id。
  if (!pendingId) return;
  const btn = document.getElementById("sendAfterCountdownBtn");
  btn.disabled = true;
  btn.textContent = tx("发送中...");
  fetch(API_BASE + "/api/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pending_id: pendingId }),
  })
    .then(r => r.json().then(data => ({ ok: r.ok, status: r.status, data })))
    .then(({ ok, status, data }) => {
      btn.disabled = false;
      btn.textContent = tx("🔔 立即通知车主");
      if (ok && data.success) {
        btn.style.display = "none";
        document.getElementById("countdownWrapper").style.display = "none";
        document.getElementById("waitingIcon").textContent = "🔄";
        document.getElementById("waitingTitle").textContent = tx("等待车主确认...");
        document.getElementById("waitingDesc").textContent = tx("请稍候，车主确认后会通知您");
        document.getElementById("waitingTip").textContent = "";
        pollOwnerConfirmation();
      } else if (status === 429) {
        document.getElementById("waitingTip").textContent = data.detail || "还需稍等片刻";
      } else {
        showErr(tx("发送失败：") + (data.detail || data.message || tx("请稍后重试")));
      }
    })
    .catch(() => {
      btn.disabled = false;
      btn.textContent = tx("🔔 立即通知车主");
      showErr(tx("网络错误，请稍后重试"));
    });
}

document.getElementById("notifyForm").addEventListener("submit", e => { e.preventDefault(); doSubmit(); });
