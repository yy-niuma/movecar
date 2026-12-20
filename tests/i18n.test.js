import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync(new URL('../public/i18n.js', import.meta.url), 'utf8');

/** 在 node 里装载 i18n.js：给一套假的最小 DOM / navigator / localStorage。 */
function loadI18n({ search = '', languages = ['zh-CN'], saved = null } = {}) {
  const store = saved ? { 'movecar.lang': saved } : {};
  const window = {};
  const document = {
    readyState: 'complete',
    documentElement: {},
    body: null, // 没有 body ⇒ apply() 直接返回，不碰 TreeWalker
    title: '',
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    dispatchEvent() {},
    createElement: () => ({ setAttribute() {}, addEventListener() {}, appendChild() {} }),
  };
  const location = { search };
  const navigator = { languages, language: languages[0] };
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = v;
    },
  };
  const factory = new Function(
    'window',
    'document',
    'location',
    'navigator',
    'localStorage',
    `${src}; return window.MoveCarI18n;`,
  );
  const api = factory(window, document, location, navigator, localStorage);
  return { api, store };
}

describe('多语言字典', () => {
  const { api } = loadI18n();
  const hant = Object.keys(api.DICT['zh-Hant']);
  const en = Object.keys(api.DICT.en);

  it('繁體与英文两份字典的 key 完全一致（漏翻会在这里炸）', () => {
    expect(hant.slice().sort()).toEqual(en.slice().sort());
    expect(hant.length).toBeGreaterThan(40);
  });

  it('没有空译文', () => {
    for (const dict of [api.DICT['zh-Hant'], api.DICT.en]) {
      for (const [k, v] of Object.entries(dict)) {
        expect(typeof v, k).toBe('string');
        expect(v.trim().length, k).toBeGreaterThan(0);
      }
    }
  });

  it('英文那一份里不应残留中文字符', () => {
    for (const [k, v] of Object.entries(api.DICT.en)) {
      expect(/[\u4e00-\u9fff]/.test(v), `${k} → ${v}`).toBe(false);
    }
  });
});

describe('翻译与语言判定', () => {
  it('translateText：繁體 / 英文 / 简体原文 / 未知原文', () => {
    const { api } = loadI18n();
    expect(api.translateText('车主注册', 'zh-Hant')).toBe('車主註冊');
    expect(api.translateText('车主注册', 'en')).toBe('Owner sign-up');
    expect(api.translateText('车主注册', 'zh')).toBe('车主注册');
    expect(api.translateText('没有这句', 'en')).toBe('没有这句');
    // 原文两边的空白要保留（HTML 里的缩进不能丢）
    expect(api.translateText('  车主注册  ', 'zh-Hant')).toBe('  車主註冊  ');
    expect(api.translateText('', 'en')).toBe('');
  });

  it('normalize：BCP-47 归一', () => {
    const { api } = loadI18n();
    expect(api.normalize('zh-Hans-CN')).toBe('zh');
    expect(api.normalize('zh_hk')).toBe('zh-Hant');
    expect(api.normalize('ZH-TW')).toBe('zh-Hant');
    expect(api.normalize('zh-MO')).toBe('zh-Hant');
    expect(api.normalize('en-GB')).toBe('en');
    expect(api.normalize('fr-FR')).toBeNull();
    expect(api.normalize('')).toBeNull();
  });

  it('语言判定：navigator.languages 决定默认（港/澳/台 → 繁體）', () => {
    expect(loadI18n({ languages: ['zh-HK', 'zh-CN'] }).api.lang).toBe('zh-Hant');
    expect(loadI18n({ languages: ['zh-TW'] }).api.lang).toBe('zh-Hant');
    expect(loadI18n({ languages: ['zh-CN'] }).api.lang).toBe('zh');
    expect(loadI18n({ languages: ['en-US'] }).api.lang).toBe('en');
    // 全都不认识 → 简体
    expect(loadI18n({ languages: ['fr-FR', 'de-DE'] }).api.lang).toBe('zh');
  });

  it('?lang= 优先于 localStorage，localStorage 优先于浏览器语言', () => {
    expect(loadI18n({ search: '?lang=en', saved: 'zh-Hant', languages: ['zh-CN'] }).api.lang).toBe('en');
    expect(loadI18n({ saved: 'zh-Hant', languages: ['zh-CN'] }).api.lang).toBe('zh-Hant');
    // ?lang= 认不出来时不要乱切
    expect(loadI18n({ search: '?lang=xx', languages: ['zh-CN'] }).api.lang).toBe('zh');
  });

  it('setLang 会把选择记进 localStorage', () => {
    const { api, store } = loadI18n({ languages: ['zh-CN'] });
    api.setLang('zh-Hant');
    expect(api.lang).toBe('zh-Hant');
    expect(store['movecar.lang']).toBe('zh-Hant');
    api.setLang('en');
    expect(store['movecar.lang']).toBe('en');
  });
});

describe('页面接线', () => {
  const page = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url), 'utf8');
  const { api } = loadI18n();

  it('register / confirm / manage / index / qr / print 都引了 i18n.js 并带切换容器', () => {
    for (const name of ['register.html', 'confirm.html', 'manage.html', 'index.html', 'qr.html', 'print.html']) {
      const html = page(name);
      expect(html, name).toContain('<script src="i18n.js"></script>');
      expect(html, name).toContain('data-lang-switch');
      // 有 common.js 的页面：i18n.js 必须先加载（common.js 的 showErr / describeDelivery 要用它）
      // print.html 只引 i18n.js（不引 common.js），所以只对两页都有的情况查顺序
      if (html.includes('common.js')) {
        expect(html.indexOf('i18n.js'), name).toBeLessThan(html.indexOf('common.js'));
      }
    }
  });

  it('页面上的这批原文都在字典里（抽查，防止改了文案字典没跟上）', () => {
    const samples = [
      ['register.html', '车主注册'],
      ['register.html', '您的称呼'],
      ['register.html', '注册并生成二维码'],
      ['confirm.html', '有人需要您挪车'],
      ['confirm.html', '确认挪车'],
      ['confirm.html', '此确认链接已过期或不存在'],
    ];
    for (const [name, text] of samples) {
      expect(page(name), `${name}:${text}`).toContain(text);
      expect(api.DICT['zh-Hant'][text], `繁體缺 ${text}`).toBeTruthy();
      expect(api.DICT.en[text], `英文缺 ${text}`).toBeTruthy();
    }
  });

  it('common.js / confirm.html 在插入动态文案后会调 i18n 重扫', () => {
    expect(page('common.js')).toContain('MoveCarI18n.apply()');
    expect(page('confirm.html')).toContain('function applyI18n()');
    expect(page('confirm.html')).toContain('applyI18n();');
  });
});
