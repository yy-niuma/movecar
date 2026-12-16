import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
const printHtml = page('print.html');
const qrHtml = page('qr.html');

describe('打印页：60×80mm 小卡 + 美化', () => {
  it('五种版式：车窗小卡 / 名片 / 圆贴 / A4 九宫格 / A4 名片拼版', () => {
    expect(printHtml).toMatch(/card60:\s*\{\s*w: 60, h: 80, cols: 1, rows: 1/);
    expect(printHtml).toMatch(/card90:\s*\{\s*w: 90, h: 54, cols: 1, rows: 1/);
    expect(printHtml).toMatch(/round50:\s*\{\s*w: 50, h: 50, cols: 1, rows: 1/);
    expect(printHtml).toMatch(/sheet60:\s*\{[^}]*cols: 3, rows: 3/);
    expect(printHtml).toMatch(/sheet90:\s*\{[^}]*cols: 2, rows: 5/);
    // 下拉里五个选项都在
    for (const v of ['card60', 'card90', 'round50', 'sheet60', 'sheet90']) {
      expect(printHtml).toContain(`value="${v}"`);
    }
  });

  it('二维码打印参数：Q 级纠错 + 4 模块静区 + 白底（彩色主题也不换底色）', () => {
    expect(printHtml).toContain("errorCorrectionLevel: 'Q'");
    expect(printHtml).toContain('margin: 4');
    expect(printHtml).toContain("light: '#ffffff'");
    // 四个配色主题，黑白那档 ink 必须是纯黑
    for (const key of ['mono', 'blue', 'green', 'orange']) {
      expect(printHtml).toMatch(new RegExp(`${key}:\\s*\\{\\s*ink:`));
    }
    expect(printHtml).toMatch(/mono:\s*\{\s*ink: '#000000'/);
  });

  it('尺寸全部用 mm 排版，@page 按版式切换（单卡实际毫米 / 拼版 A4）', () => {
    expect(printHtml).toContain('size: ${L.w}mm ${L.h}mm; margin: 0;');
    expect(printHtml).toContain("'@page { size: A4; margin: 6mm; }'");
    expect(printHtml).toContain('--w');
    expect(printHtml).toContain('--q');
    // 打印时隐藏配置面板、保留彩色
    expect(printHtml).toContain('@media print');
    expect(printHtml).toContain('.no-print { display: none !important; }');
    expect(printHtml).toContain('print-color-adjust: exact');
  });

  it('可自定义：主标题 / 副标题 / 底部小字 / 印车主称呼 / 边框开关', () => {
    for (const id of ['title', 'sub', 'foot', 'showOwner', 'framed']) {
      expect(printHtml).toContain(`id="${id}"`);
    }
    expect(printHtml).toContain('value="扫码通知我挪车"');
    expect(printHtml).toContain('印上车主称呼');
    // 称呼来自 /api/scan（拿不到就把复选框禁掉）
    expect(printHtml).toContain('/api/scan/');
    expect(printHtml).toContain("el('showOwner').disabled = true");
  });

  it('缺 scan_id / token 时给提示而不是渲染空码', () => {
    expect(printHtml).toContain("if (!scanId && !token)");
    expect(printHtml).toContain('缺少 scan_id / token');
  });

  it('可导出 300dpi PNG（送打印店）', () => {
    expect(printHtml).toContain('const px = 300 / 25.4');
    expect(printHtml).toContain("cv.toDataURL('image/png')");
    expect(printHtml).toContain("link.download = `挪车码_");
  });

  it('说明里写明：1:1 不缩放、贴车窗内侧不用镜像、别往码上压字', () => {
    expect(printHtml).toContain('不要勾选「适应页面」');
    expect(printHtml).toContain('不需要镜像');
    expect(printHtml).toContain('别往码上压字');
  });

  it('qr.html 的打印按钮改成打开 print.html（不再弹简陋窗口）', () => {
    expect(qrHtml).toContain("window.open('/print.html?' + q, '_blank')");
    expect(qrHtml).not.toContain('w.document.write');
  });
});
