import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 前端渲染守卫：**HTML 解析器只能拿到常量，不能拿到拼出来的字符串**。
 *
 * 由来（2026-12-19 实测）：`public/qr.html` 曾经
 *   `document.getElementById('tokenDisplay').innerHTML = 'Scan ID：<code>' + autoScanId + '</code>'`
 * 而 autoScanId 直接来自 `?scan_id=`。用真浏览器打开
 *   `/qr.html?scan_id="><img src=x onerror="document.title='XSS_OK'">`
 * 事件处理器当场执行（title 真的变成了 XSS_OK）。线上 CSP 是
 * `script-src 'self' 'unsafe-inline'`（无 nonce/hash）⇒ 内联事件处理器被允许，
 * 所以线上同样能打。
 *
 * 这一层没有任何别的守护：`eslint.config.js` 只管 public/*.js，`.html` 里的
 * 内联 `<script>` 既不进 lint 也不进覆盖率，e2e 16 项全是 API 级、不碰页面。
 * 所以用源码级断言把「动态内容不许进 innerHTML」这条钉住 —— 允许的只有
 * `innerHTML = ''`（清空容器）。
 */
const PUBLIC = new URL('../public/', import.meta.url);
const FILES = readdirSync(PUBLIC).filter((f) => /\.(js|html)$/.test(f));
const read = (name) => readFileSync(new URL(name, PUBLIC), 'utf8');

describe('前端渲染：拼出来的字符串不许进 innerHTML', () => {
  it('public/*.js 与 *.html 里，innerHTML/outerHTML 只能被赋空串（清空容器）', () => {
    const offenders = [];
    for (const name of FILES) {
      const src = read(name);
      const re = /\.(innerHTML|outerHTML)\s*(\+=|=)\s*([^\n;]*)/g;
      let m;
      while ((m = re.exec(src)) !== null) {
        const [, prop, op, rhsRaw] = m;
        const rhs = rhsRaw.trim();
        const isClear = op === '=' && (rhs === "''" || rhs === '""');
        if (!isClear) offenders.push(`${name}: .${prop} ${op} ${rhs.slice(0, 60)}`);
      }
    }
    expect(offenders, '动态内容请改用 textContent / createElement().textContent').toEqual([]);
  });

  it('没有 insertAdjacentHTML / document.write / eval / new Function', () => {
    const offenders = [];
    for (const name of FILES) {
      const src = read(name);
      for (const pat of ['insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
        if (src.includes(pat)) offenders.push(`${name}: ${pat}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('qr.html 的 URL 参数展示走 textContent（这条 bug 的回归点）', () => {
    const html = read('qr.html');
    expect(html).toContain('function showToken(');
    expect(html).toMatch(/code\.textContent\s*=/);
    // 原来那种「模板串里直接拼 <code>」的写法不许再出现
    expect(html).not.toMatch(/['"`]<code>['"`]\s*\+/);
  });
});
