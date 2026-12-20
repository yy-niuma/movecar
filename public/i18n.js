/**
 * 轻量多语言（简体 / 繁體 / English）—— 只有字典 + 文本节点替换，不引第三方库。
 *
 * 工作方式：字典的 key 就是页面上的**简体原文**，所以 HTML 不需要加 data-i18n 属性：
 * 加载后用 TreeWalker 扫一遍文本节点 / placeholder / title，命中字典就替换。
 * 原文存在 WeakMap 里，所以随时可以切回简体（不是在有道翻译结果上再翻一次）。
 *
 * 语言选择优先级：?lang=xx → localStorage['movecar.lang'] → navigator.languages → zh
 *
 * 挂在 window.MoveCarI18n：{ lang, t(key), setLang(code), apply(), DICT, normalize(tag), translateText(text, lang) }
 * 动态插入的文案（JS 里拼的提示）在插完 DOM 后调 MoveCarI18n.apply() 就会一起翻。
 */
(function () {
  // ── 字典 ──────────────────────────────────────────
  const ZH_HANT = {
    // register.html
    '车主注册': '車主註冊',
    '绑定车牌与 Bark Key，生成挪车二维码': '綁定車牌與 Bark Key，生成挪車二維碼',
    '如何获取 Bark Key？': '如何取得 Bark Key？',
    '在 iPhone 下载': '在 iPhone 下載',
    '打开 Bark → 点击底部': '打開 Bark → 點擊底部',
    '发送': '傳送',
    '→ 复制地址栏中的 Key': '→ 複製網址列中的 Key',
    'Key 格式类似：': 'Key 格式類似：',
    '将整个地址填入下方表单即可': '將整段網址填入下方表單即可',
    '您的称呼': '您的稱呼',
    '车牌号（可添加多辆）': '車牌號碼（可新增多輛）',
    '+ 添加车辆': '+ 新增車輛',
    'Bark Key（iOS 推送）': 'Bark Key（iOS 推播）',
    'iPhone 车主填这个。整条地址粘贴进来就行（程序会自动取出设备码）。':
      'iPhone 車主填這個。整段網址貼上即可（程式會自動取出裝置碼）。',
    'Webhook 地址（可选 · 安卓也能收）': 'Webhook 網址（選填 · Android 也能收）',
    'Bark 和 Webhook 至少填一个。安卓手机没有 Bark，可以填任意接受 JSON POST 的 https 地址。':
      'Bark 與 Webhook 至少填一個。Android 手機沒有 Bark，可以填任何接受 JSON POST 的 https 網址。',
    '注册并生成二维码': '註冊並生成二維碼',
    '注册成功！': '註冊成功！',
    '您的 Token（请妥善保存）': '您的 Token（請妥善保存）',
    '生成/下载二维码': '生成/下載二維碼',
    '复制 Token': '複製 Token',
    '将二维码打印后放在车窗处': '將二維碼列印後放在車窗',
    '有人扫码即可一键通知您挪车': '有人掃碼即可一鍵通知您挪車',
    '← 重新注册': '← 重新註冊',
    '隐私说明：我们存了什么、存多久': '隱私說明：我們存了什麼、存多久',
    // register.html 的 placeholder
    '如：张先生 / 李女士': '如：張先生 / 李女士',
    '粘贴 Bark 地址': '貼上 Bark 網址',
    // confirm.html
    '加载中...': '載入中...',
    '有人需要您挪车': '有人需要您挪車',
    '请确认是否能够挪车': '請確認是否能夠挪車',
    '被挡车牌': '被擋車牌',
    '场景': '情境',
    '确认挪车': '確認挪車',
    '拒绝': '拒絕',
    '感谢您的配合': '感謝您的配合',
    '链接已失效': '連結已失效',
    '此确认链接已过期或不存在': '此確認連結已過期或不存在',
    '处理中...': '處理中...',
    '已确认': '已確認',
    '已拒绝': '已拒絕',
    '对方已收到拒绝通知': '對方已收到拒絕通知',
    '确认成功': '確認成功',
    '已通知对方，请尽快挪车': '已通知對方，請盡快挪車',
    '操作失败': '操作失敗',
    '操作失败，请稍后重试': '操作失敗，請稍後重試',
    '确定要拒绝吗？对方将收到拒绝通知。': '確定要拒絕嗎？對方將收到拒絕通知。',
    // manage.html —— 夜间免打扰（静音时段）
    '开启夜间免打扰（静音时段）': '開啟夜間免打擾（靜音時段）',
    '开始时间': '開始時間',
    '结束时间': '結束時間',
    '时段内默认不推送；扫码页会告知对方「车主已开启免打扰」，并给一个「仍然立即通知」按钮可紧急穿透（穿透的推送标题带 🌙 标记）。按北京时间（UTC+8）计算，支持跨零点，例如 23:00 → 07:00。':
      '時段內預設不推播；掃碼頁會告知對方「車主已開啟免打擾」，並給一個「仍然立即通知」按鈕可緊急穿透（穿透的推播標題帶 🌙 標記）。按北京時間（UTC+8）計算，支援跨零點，例如 23:00 → 07:00。',
    // confirm.html —— 紧急度 / 提交时间 / 对方位置
    '紧急程度': '緊急程度',
    '提交时间': '提交時間',
    '对方位置': '對方位置',
    '未提供位置': '未提供位置',
    '查看地图': '查看地圖',
    '紧急': '緊急',
    '重要': '重要',
    '轻微': '輕微',
    // manage.html —— 最近通知列表
    '最近通知': '最近通知',
    '还没有通知记录': '還沒有通知記錄',
    '待确认': '待確認',
    '未送达': '未送達',
    '最多保留最近 50 条。用来核对「谁找过我、我确认了没」。':
      '最多保留最近 50 條。用來核對「誰找過我、我確認了沒」。',
  };

  const EN = {
    // register.html
    '车主注册': 'Owner sign-up',
    '绑定车牌与 Bark Key，生成挪车二维码': 'Add your plate and Bark key to get your move-car QR code',
    '如何获取 Bark Key？': 'Where do I get a Bark key?',
    '在 iPhone 下载': 'Install',
    '打开 Bark → 点击底部': 'Open Bark → tap',
    '发送': 'Send',
    '→ 复制地址栏中的 Key': '→ copy the key from the address bar',
    'Key 格式类似：': 'The key looks like:',
    '将整个地址填入下方表单即可': 'Paste the whole address into the form below',
    '您的称呼': 'Your name',
    '车牌号（可添加多辆）': 'Licence plate(s) — several allowed',
    '+ 添加车辆': '+ Add vehicle',
    'Bark Key（iOS 推送）': 'Bark key (iOS push)',
    'iPhone 车主填这个。整条地址粘贴进来就行（程序会自动取出设备码）。':
      'iPhone owners: paste the whole URL — the device key is extracted for you.',
    'Webhook 地址（可选 · 安卓也能收）': 'Webhook URL (optional · works on Android)',
    'Bark 和 Webhook 至少填一个。安卓手机没有 Bark，可以填任意接受 JSON POST 的 https 地址。':
      'Fill in at least one. Android has no Bark — any https endpoint that accepts a JSON POST works.',
    '注册并生成二维码': 'Sign up and get my QR code',
    '注册成功！': "You're registered!",
    '您的 Token（请妥善保存）': 'Your token (keep it safe)',
    '生成/下载二维码': 'Get / download QR code',
    '复制 Token': 'Copy token',
    '将二维码打印后放在车窗处': 'Print the card and put it inside your window',
    '有人扫码即可一键通知您挪车': 'Anyone can scan it to notify you in one tap',
    '← 重新注册': '← Sign up again',
    '隐私说明：我们存了什么、存多久': 'Privacy: what we store and for how long',
    // placeholders
    '如：张先生 / 李女士': 'e.g. Mr Chan / Ms Lee',
    '粘贴 Bark 地址': 'Paste your Bark URL',
    // confirm.html
    '加载中...': 'Loading…',
    '有人需要您挪车': 'Someone needs you to move your car',
    '请确认是否能够挪车': 'Please confirm whether you can move it',
    '被挡车牌': 'Blocked plate',
    '场景': 'Situation',
    '确认挪车': "Yes, I'll move it",
    '拒绝': "Can't right now",
    '感谢您的配合': 'Thanks for helping out',
    '链接已失效': 'Link expired',
    '此确认链接已过期或不存在': 'This confirmation link is expired or unknown',
    '处理中...': 'Working…',
    '已确认': 'Confirmed',
    '已拒绝': 'Declined',
    '对方已收到拒绝通知': 'The other person has been told',
    '确认成功': 'Confirmed',
    '已通知对方，请尽快挪车': "They've been told — please move your car soon",
    '操作失败': 'Action failed',
    '操作失败，请稍后重试': 'Action failed, please try again',
    '确定要拒绝吗？对方将收到拒绝通知。': 'Decline? The other person will be notified.',
    // manage.html —— 夜间免打扰（静音时段）
    '开启夜间免打扰（静音时段）': 'Turn on quiet hours (do not disturb)',
    '开始时间': 'From',
    '结束时间': 'To',
    '时段内默认不推送；扫码页会告知对方「车主已开启免打扰」，并给一个「仍然立即通知」按钮可紧急穿透（穿透的推送标题带 🌙 标记）。按北京时间（UTC+8）计算，支持跨零点，例如 23:00 → 07:00。':
      "No push during these hours. The scan page tells the requester you're on quiet hours and offers a \"Notify anyway\" button to break through (that push has a 🌙 marker). Times are Beijing time (UTC+8); a window may cross midnight, e.g. 23:00 → 07:00.",
    // confirm.html —— urgency / submitted at / requester location
    '紧急程度': 'Urgency',
    '提交时间': 'Submitted at',
    '对方位置': 'Their location',
    '未提供位置': 'Not shared',
    '查看地图': 'Open in map',
    '紧急': 'Urgent',
    '重要': 'Important',
    '轻微': 'Minor',
    // manage.html —— recent alerts
    '最近通知': 'Recent alerts',
    '还没有通知记录': 'No alerts yet',
    '待确认': 'Pending',
    '未送达': 'Not delivered',
    '最多保留最近 50 条。用来核对「谁找过我、我确认了没」。':
      'The 50 most recent alerts are kept. Useful to check who pinged you and whether you answered.',
  };

  const DICT = {
    zh: null, // 简体就是原文，不需要字典
    'zh-Hant': ZH_HANT,
    en: EN,
  };

  const ALIASES = {
    zh: 'zh', 'zh-cn': 'zh', 'zh-sg': 'zh', 'zh-hans': 'zh', 'zh-hans-cn': 'zh',
    'zh-hant': 'zh-Hant', 'zh-tw': 'zh-Hant', 'zh-hk': 'zh-Hant', 'zh-mo': 'zh-Hant',
    'zh-hant-tw': 'zh-Hant', 'zh-hant-hk': 'zh-Hant',
    en: 'en', 'en-us': 'en', 'en-gb': 'en', 'en-au': 'en', 'en-ca': 'en',
  };

  const STORE_KEY = 'movecar.lang';

  /** 把 BCP-47 标签归一到 zh / zh-Hant / en；认不出返回 null。 */
  function normalize(tag) {
    if (!tag) return null;
    const low = String(tag).trim().toLowerCase().replace(/_/g, '-');
    if (ALIASES[low]) return ALIASES[low];
    const head = low.split('-')[0];
    return ALIASES[head] || null;
  }

  function searchLang() {
    try {
      const q = new URLSearchParams(location.search).get('lang');
      return q ? normalize(q) : null;
    } catch (_) {
      return null;
    }
  }

  function savedLang() {
    try {
      return normalize(localStorage.getItem(STORE_KEY));
    } catch (_) {
      return null;
    }
  }

  function browserLang() {
    const list = (typeof navigator !== 'undefined' && navigator.languages && navigator.languages.length)
      ? navigator.languages
      : [(typeof navigator !== 'undefined' && navigator.language) || 'zh'];
    for (const tag of list) {
      const n = normalize(tag);
      if (n) return n;
    }
    return 'zh';
  }

  function detect() {
    return searchLang() || savedLang() || browserLang();
  }

  /** 翻译一段原文；没有字典或缺词就返回原文。 */
  function translateText(text, lang) {
    const dict = DICT[lang];
    if (!dict || !text) return text;
    const key = String(text).trim();
    if (!key || !Object.prototype.hasOwnProperty.call(dict, key)) return text;
    return String(text).replace(key, dict[key]);
  }

  let current = detect();
  // 记住每个节点 / 属性的原文，才能随时切回简体
  const srcText = new WeakMap();
  const srcAttr = new WeakMap();

  const ATTR_MAP = { placeholder: 'placeholder', title: 'title', 'aria-label': 'aria-label' };

  function translateNodes(lang) {
    if (typeof document === 'undefined' || !document.body || typeof document.createTreeWalker !== 'function') return 0;
    let changed = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const el = node.parentElement;
        if (!el) return NodeFilter.FILTER_REJECT;
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE') return NodeFilter.FILTER_REJECT;
        if (el.closest && el.closest('[data-no-i18n]')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (!srcText.has(node)) srcText.set(node, node.nodeValue);
      const src = srcText.get(node);
      if (!src.trim()) continue;
      const next = translateText(src, lang);
      if (node.nodeValue !== next) {
        node.nodeValue = next;
        changed += 1;
      }
    }
    for (const [attr] of Object.entries(ATTR_MAP)) {
      const els = document.querySelectorAll(`[${attr}]`);
      for (const el of els) {
        let map = srcAttr.get(el);
        if (!map) {
          map = {};
          srcAttr.set(el, map);
        }
        if (!(attr in map)) map[attr] = el.getAttribute(attr);
        const next = translateText(map[attr], lang);
        if (next && next !== el.getAttribute(attr)) {
          el.setAttribute(attr, next);
          changed += 1;
        }
      }
    }
    if (document.title) {
      if (!srcAttr.has(document)) srcAttr.set(document, { title: document.title });
      const map = srcAttr.get(document);
      document.title = translateText(map.title, lang);
    }
    return changed;
  }

  function apply(lang) {
    const code = normalize(lang) || current;
    current = code;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = code === 'zh-Hant' ? 'zh-Hant' : code === 'en' ? 'en' : 'zh-CN';
    }
    return translateNodes(code);
  }

  function setLang(lang) {
    const code = normalize(lang) || 'zh';
    current = code;
    try {
      localStorage.setItem(STORE_KEY, code);
    } catch (_) {}
    apply(code);
    if (typeof document !== 'undefined' && document.dispatchEvent) {
      document.dispatchEvent(new CustomEvent('movecar:lang', { detail: { lang: code } }));
    }
    return code;
  }

  const LABELS = [['zh', '简体'], ['zh-Hant', '繁體'], ['en', 'EN']];

  /** 在 [data-lang-switch] 容器里放三个语言按钮（没有容器就什么都不做）。 */
  function mountSwitcher() {
    if (typeof document === 'undefined') return;
    const host = document.querySelector('[data-lang-switch]');
    if (!host) return;
    host.textContent = '';
    for (const [code, label] of LABELS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      btn.className = 'lang-btn' + (code === current ? ' active' : '');
      btn.setAttribute('data-set-lang', code);
      btn.setAttribute('aria-pressed', code === current ? 'true' : 'false');
      btn.addEventListener('click', () => {
        setLang(code);
        mountSwitcher();
      });
      host.appendChild(btn);
    }
  }

  window.MoveCarI18n = {
    get lang() { return current; },
    t: (key) => translateText(key, current),
    setLang,
    apply: () => apply(current),
    detect,
    normalize,
    translateText,
    DICT,
    LANG_LABELS: LABELS,
  };

  // 自动初始化（测试环境里 document 不存在时整段跳过）
  if (typeof document !== 'undefined') {
    const run = () => {
      apply(current);
      mountSwitcher();
    };
    if (document.readyState === 'loading' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', run);
    } else {
      run();
    }
  }
})();
