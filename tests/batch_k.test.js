import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 批次 K（1.7.0）：
 *  18) 扫码落地页（index / qr / print）接上多语言 —— 最可能扫码的正是港澳车主
 *  13) 给了定位的快路径也等车主确认（原来给了定位这条"更好"的路反而看不到结果）
 *
 * 页面内联脚本不在 eslint 范围也不进覆盖率 ⇒ 页面级只能源码断言 + 真浏览器验证；
 * i18n 字典本身的正确性由 tests/i18n.test.js 兜（两份 key 必须完全一致、EN 不许有中文）。
 */
const P = new URL('../public/', import.meta.url);
const page = (n) => readFileSync(new URL(n, P), 'utf8');
const index = page('index.html');
const qr = page('qr.html');
const print = page('print.html');
const app = page('app.js');
const common = page('common.js');
const i18n = page('i18n.js');

describe('落地页多语言（18）', () => {
  it('三页都引了 i18n.js，并且都带语言切换容器', () => {
    for (const [name, html] of [['index.html', index], ['qr.html', qr], ['print.html', print]]) {
      expect(html, name).toContain('<script src="i18n.js"></script>');
      expect(html, name).toContain('data-lang-switch');
    }
    // index.html：i18n.js 必须在 common.js / app.js 之前（app.js 的 tx() 依赖它）
    expect(index.indexOf('i18n.js')).toBeLessThan(index.indexOf('common.js'));
    expect(index.indexOf('common.js')).toBeLessThan(index.indexOf('app.js'));
  });

  it('字典覆盖落地页文案（抽查 index / qr / print 各若干条）', () => {
    const samples = [
      '通知车主挪车', '堵住出口了，麻烦挪车', '车主暂时无法挪车', '已通知车主', '车牌号，点击格子输入',
      '生成挪车二维码', '下载 PNG（送打印店）', '贴在车窗内侧：印刷面朝车外，从外面看方向是正的，不需要镜像。',
    ];
    for (const s of samples) {
      expect(i18n, `字典缺 ${s}`).toContain(s);
    }
  });

  it('app.js 的动态文案在赋值那一刻就翻（tx / tpl），不靠事后 apply', () => {
    expect(app).toContain('function tx(s)');
    expect(app).toContain('function tpl(key, vars)');
    expect(app).toContain('tx("等待车主确认...")');
    expect(app).toContain('showErr(tx("网络错误，请稍后重试"))');
    // 带占位符的走 tpl，别把整个句子硬拼
    expect(app).toContain('tpl("还剩 {n} 秒...", { n: remain })');
    expect(app).toContain('tpl("⏱️ {n}分钟后可再次提交"');
    // 数据值（场景 / 省份 / 车牌）不许被翻译：按钮上翻的是显示文字，data-val 仍是中文取值
    expect(app).toContain("let savedScenario = '小区';");
    expect(index).toContain('data-val="小区"');
    expect(app).not.toContain('tx(data-val');
  });

  it('common.js 的推送失败原因也会翻（dlText，不依赖 app.js）', () => {
    expect(common).toContain('function dlText(key, vars)');
    expect(common).toContain("dlText('车主设备未响应（推送超时）')");
    expect(common).toContain("dlText('推送服务暂时出错（{code}）', { code: m[1] })");
  });

  it('print.html 的说明整句一个文本节点（被 <strong> 切开就翻不了）', () => {
    expect(print).toContain('打印时不要勾选「适应页面」（缩放 100%）才是真实大小。');
    expect(print).not.toContain('打印时<strong>不要勾选');
    expect(print).toContain('function i18nT(s)');
    expect(print).toContain("setMsg(i18nT('缺少 scan_id / token");
  });

  it('qr.html 的动态提示也过字典', () => {
    expect(qr).toContain('function i18nT(s)');
    expect(qr).toContain("showErr(i18nT('请输入 Scan ID 或 Token'))");
    expect(qr).toContain("i18nT('挪车码')");
  });
});

describe('给定位的人也等车主确认（13）', () => {
  it('快路径投递成功后同样进等待态并轮询', () => {
    expect(app).toContain('function waitOwnerConfirmation()');
    expect(app).toMatch(/showSuccessView\(\);\s*\n\s*waitOwnerConfirmation\(\);/);
    expect(index).toContain('id="ownerPollHint"');
    expect(app).toContain('tx("正在等车主确认…")');
  });

  it('视图切换统一走 showOnlyView（当初就是「两个视图同时可见」咬过一次）', () => {
    expect(app).toContain('function showOnlyView(id)');
    expect(app).toContain('showOnlyView("successView")');
    expect(app).toContain('showOnlyView("waitingView")');
    expect(app).toContain('showOnlyView("confirmedView")');
    expect(app).toContain('showOnlyView("rejectedView")');
    // 视图名单要和 index.html 里真实存在的 id 对得上
    for (const id of ['formView', 'successView', 'waitingView', 'rejectedView', 'confirmedView']) {
      expect(index, id).toContain(`id="${id}"`);
    }
  });

  it('提示位在别的状态下不会残留', () => {
    expect(app).toMatch(/ownerPollHint[\s\S]{0,120}style\.display = "none"/);
  });
});
