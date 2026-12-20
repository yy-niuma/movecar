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

  it('二维码打印参数：默认 Q 级纠错 + 4 模块静区 + 白底（彩色主题也不换底色）', () => {
    expect(printHtml).toContain('const margin = 4;');
    expect(printHtml).toContain("ctx.fillStyle = '#ffffff';");
    // 六个配色主题，黑白那档 ink 必须是纯黑
    for (const key of ['mono', 'blue', 'green', 'orange', 'teal', 'violet']) {
      expect(printHtml).toMatch(new RegExp(`${key}:\\s*\\{\\s*ink:`));
    }
    expect(printHtml).toMatch(/mono:\s*\{\s*ink: '#000000'/);
  });

  it('圆点 / 中心图标会自动切 H 级纠错，并有提示文案', () => {
    expect(printHtml).toContain("return (state.qrStyle === 'dots' || state.logo) ? 'H' : 'Q';");
    expect(printHtml).toContain('H 级纠错（30%）');
    expect(printHtml).toContain('id="eccHint"');
    expect(printHtml).toContain('updateEccHint()');
  });

  it('圆点风格：定位角保持方块（扫码器才认得出），模块半径 0.42', () => {
    expect(printHtml).toContain('function isFinderModule(x, y, count)');
    expect(printHtml).toContain('if (dots && !isFinderModule(x, y, count)) {');
    expect(printHtml).toContain('cell * 0.42');
    // 方块分支仍在（定位角 + 经典风格都走它）
    expect(printHtml).toContain('ctx.fillRect(px, py, cell + 0.5, cell + 0.5);');
    // 自己画，不依赖 toDataURL 的两色选项（否则中心图标没法叠）
    expect(printHtml).toContain('QRCode.create(qrUrl, { errorCorrectionLevel: eccLevel() })');
  });

  it('中心小车图标：白底圆角块 + emoji，只占 22% 边长', () => {
    expect(printHtml).toContain('function drawCenterLogo(ctx, size)');
    expect(printHtml).toContain('const box = size * 0.22;');
    expect(printHtml).toContain("ctx.fillText('🚗'");
    expect(printHtml).toContain('id="logo"');
    expect(printHtml).toContain('if (state.logo) drawCenterLogo(ctx, size);');
  });

  it('底纹细点阵 / 斜线：只画在底色上，二维码有 1.2mm 白边护着静区', () => {
    expect(printHtml).toContain('function drawPattern(ctx, w, h, px)');
    expect(printHtml).toContain("state.pattern === 'dots'");
    expect(printHtml).toContain('id="pattern"');
    expect(printHtml).toContain('.card.pattern-dots');
    expect(printHtml).toContain('.card.pattern-stripes');
    expect(printHtml).toContain('box-shadow: 0 0 0 1.2mm #fff;');
    // PNG 导出也画底纹，和预览一致
    expect(printHtml).toContain('drawPattern(ctx, cv.width, cv.height, px);');
  });

  it('缓存键含配色 / 风格 / 图标（换任一项都会重画）', () => {
    expect(printHtml).toContain('function qrKey()');
    expect(printHtml).toContain("`${state.theme}|${state.qrStyle}|${state.logo ? 'logo' : 'plain'}`");
    expect(printHtml).toContain('if (!qrCache[key]) qrCache[key] = renderQr();');
    // 缓存里存的是 { url, canvas }：预览用 url，导出直接用 canvas
    expect(printHtml).toContain("return { url: cv.toDataURL('image/png'), canvas: cv };");
    expect(printHtml).toContain('buildTile(L, T, qrCache[key].url)');
  });

  it('导出 PNG 直接画二维码 canvas —— 不再有会挂起的异步解码步骤', () => {
    // 实测：点了「下载 PNG」既不出文件也不报错，promise 一直 pending
    expect(printHtml).not.toContain('img.decode');
    expect(printHtml).not.toContain('new Image(');
    expect(printHtml).toContain("const canvas = (qrCache[qrKey()] || (qrCache[qrKey()] = renderQr())).canvas;");
    expect(printHtml).toContain('ctx.drawImage(canvas, qx, qy, qrPx, qrPx);');
    expect(printHtml).toContain('ctx.drawImage(canvas, qx, pad, qrPx, qrPx);');
    // 导出（成功或失败）都要给用户一句话，原来成功时什么都不说
    expect(printHtml).toContain('已导出 PNG：');
    // 导出失败提示现在是 i18nT('导出失败：') + e.message（文案要过字典）
    expect(printHtml).toContain("setMsg(i18nT('导出失败：') + e.message)");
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
