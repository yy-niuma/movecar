import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
const PAGES = ['index.html', 'register.html', 'confirm.html', 'qr.html', 'print.html', 'privacy.html'];

describe('可访问性（a11y）', () => {
  it('每页都有 lang 与至少一个 h1', () => {
    for (const name of PAGES) {
      const html = page(name);
      expect(html, name).toMatch(/<html lang="zh/);
      expect((html.match(/<h1/g) || []).length, name).toBeGreaterThanOrEqual(1);
    }
  });

  it('动态消息容器都是 live region（读屏器才会念错误/状态）', () => {
    for (const name of ['index.html', 'register.html', 'qr.html', 'print.html']) {
      expect(page(name), name).toContain('id="msg" role="status" aria-live="polite"');
    }
    // 交互页至少 1 处 aria-live 或 role=status（privacy 是纯静态文本页，不参与这条）
    for (const name of PAGES.filter((p) => p !== 'privacy.html')) {
      expect(page(name), name).toMatch(/aria-live=|role="status"|role="alert"/);
    }
  });

  it('confirm.html：加载/状态/完成区都是 live region，失败区是 alert，完成后聚焦标题', () => {
    const html = page('confirm.html');
    expect(html).toContain('id="loading" class="loading" role="status" aria-live="polite"');
    expect(html).toContain('id="statusBox" class="status-box" role="status" aria-live="polite"');
    expect(html).toContain('id="done" aria-live="polite"');
    expect(html).toContain('id="error" role="alert"');
    expect(html).toContain("focusView('doneTitle')");
    expect(html).toContain("el.setAttribute('tabindex', '-1')");
  });

  it('register.html 的标签用 for 关联到对应输入框', () => {
    const html = page('register.html');
    for (const id of ['name', 'bark_key', 'webhook_url']) {
      expect(html, id).toContain(`<label for="${id}">`);
      expect(html, id).toContain(`id="${id}"`);
    }
  });

  it('qr.html 的输入框有 aria-label', () => {
    expect(page('qr.html')).toContain('id="tokenInput" aria-label="Scan ID 或 Token"');
  });

  it('index.html：车牌格子与虚拟键盘成组标注，提示文字是 live region', () => {
    const html = page('index.html');
    expect(html).toContain('id="plateGrid" role="group" aria-label="车牌号，点击格子输入"');
    expect(html).toContain('id="virtKeyboard" role="group" aria-label="车牌虚拟键盘"');
    expect(html).toContain('id="plateHint" aria-live="polite"');
    expect(html).toContain('id="locHint" aria-live="polite"');
  });

  it('style.css 有可见焦点样式，且没有把 outline 一律抹掉的写法', () => {
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    expect(css).toContain(':focus-visible');
    expect(css).toMatch(/outline:\s*2px solid/);
    expect(css).not.toMatch(/outline:\s*none/);
    expect(css).toContain('.sr-only');
  });

  it('app.js 视图切换后把焦点交给新视图', () => {
    const js = page('app.js');
    expect(js).toContain('function focusView(id)');
    expect(js).toContain('focusView("successView")');
  });
});
