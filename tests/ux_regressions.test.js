import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 2026-12-20「用户视角深度走查」修掉的一批问题，逐条钉住。
 *
 * 背景：页面里的内联脚本既不在 eslint 范围（只管 public/*.js）也不进覆盖率
 * （覆盖率只统计 src/），e2e 冒烟又只走 API。所以页面级回归只能靠
 * 「源码级断言 + 真浏览器实测」两层：这里钉住改法，浏览器验证钉住行为。
 * 每条注释都写清「原来会怎样」，别把断言当成实现细节的复读机。
 */
const P = new URL('../public/', import.meta.url);
const S = new URL('../src/', import.meta.url);
const page = (n) => readFileSync(new URL(n, P), 'utf8');
const server = (n) => readFileSync(new URL(n, S), 'utf8');
const app = page('app.js');
const index = page('index.html');
const register = page('register.html');
const confirm = page('confirm.html');
const qr = page('qr.html');
const privacy = page('privacy.html');
const css = page('style.css');

describe('扫码页（index.html + app.js）', () => {
  it('429/4xx 的真实原因要透出来（detail 优先，别只读 message）', () => {
    // 原来：同一个人短时间内再点提交 → 服务端回 {detail:"…请 119 秒后再试"}，
    // 页面只读 data.message ⇒ 显示「发送失败：请稍后重试」，用户只会反复点。
    // 兜底那句现在要过字典（tx），所以断言跟着写成 tx("请稍后重试")
    expect(app).toContain('data.detail || data.message || tx("请稍后重试")');
  });

  it('成功页「返回」要把 successView 一起收起来，冷却提示与按钮状态跟着走', () => {
    // 原来：backBtn 只切了 confirmedView / formView ⇒ successView 与 formView 同时可见，
    // 而 submitBtn 还被那个局部计时器禁用着，没有任何解释。
    expect(app).toContain('let cooldownLeft = 0;');
    expect(app).toContain('function renderCooldown()');
    expect(index).toContain('id="cooldownFormTip"');
    expect(app).toMatch(
      /backBtn\.onclick = \(\) => \{[\s\S]*?getElementById\("successView"\)\.style\.display = "none";/,
    );
    // 冷却期间点场景按钮不许把提交按钮重新点亮（原来无条件 disabled = false）
    expect(app).toContain('if (cooldownLeft <= 0) document.getElementById("submitBtn").disabled = false;');
  });

  it('定位：带超时参数 + 按钮有加载态并且一定恢复可点', () => {
    // 原来：getCurrentPosition 没传 timeout，权限弹窗被忽略时文案永久停在
    // 「正在获取位置...」，按钮也不会恢复（实测直接挂起）。
    expect(app).toContain('{ enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }');
    expect(app).toContain('btn.disabled = true;');
    expect(app).toContain('err && err.code === 3');
    expect(app).toContain('不填定位也能通知');
  });

  it('位置是可选，文案与隐私说明一致', () => {
    // 原来：页面写「必填 · 会告诉车主」「获取位置后才能提交」，实际不填也能提交（只是延迟 30 秒），
    // 隐私页自己写的又是「不给也能通知」。同一产品两套说法。
    expect(index).not.toContain('必填 · 会告诉车主');
    expect(index).not.toContain('获取位置后才能提交');
    expect(index).toContain('可选 · 会告诉车主');
    expect(index).toContain('不填也能通知，只是要在 30 秒后才发送');
  });

  it('被挡车牌可不填（服务端 car_plate 本来就是可选项），只填一半才拦', () => {
    // 原来：一位不填也报「请完整填写车牌号」，而现实中很多人真的没注意挡住自己的是哪辆车。
    expect(index).toContain('被挡车牌 <span class="optional">可不填</span>');
    expect(app).not.toContain('请完整填写车牌号');
    expect(app).toContain('if (carPlate && carPlate.length < 7) {');
  });

  it('虚拟键盘不再锁死滚动，改为把键盘高度让出来', () => {
    // 原来：body.keyboard-open 用 overflow 隐藏把滚动锁死 ⇒ scrollY 恒为 0，
    // 375×667 上 scrollIntoView 完全无效，正在输入的车牌格被键盘整块盖住。
    expect(css).toContain('padding-bottom: var(--kb-h, 0px);');
    expect(css).not.toMatch(/body\.keyboard-open\s*\{[^}]*overflow:\s*hidden/);
    expect(app).toContain('function syncKeyboardSpace()');
    expect(app).toContain("document.documentElement.style.setProperty('--kb-h', h + 'px');");
    expect(app).toContain('function keepActiveCellVisible()');
  });
});

describe('注册页', () => {
  it('空表单提交报「请至少填写一个完整车牌号」，而不是「车牌格式错误：京A」', () => {
    // 原来：省/字母两个下拉有默认值（京 / A），空表单也会拼出假车牌「京A」并被当成一辆车。
    expect(register).toContain('if (digits.every(v => !v)) return;');
    expect(register).toContain('return { plates, incomplete };');
    expect(register).toContain('车牌还没填完：');
    expect(register).toContain('请至少填写一个完整车牌号');
  });

  it('复制 Token 失败要有反馈（.catch + 结果视图里的提示位）', () => {
    // 原来：没有 .catch，也没处理「没有 navigator.clipboard」⇒ 点了毫无反应。
    // 而且 #msg 在注册成功后是隐藏的，所以结果视图里单独给了一个提示位。
    expect(register).toContain('id="resultMsg"');
    expect(register).toContain('function showResultMsg(text, kind)');
    expect(register).toMatch(/clipboard\.writeText\(savedToken\)\.then\([\s\S]*?\)\.catch\(\(\) => \{/);
    expect(register).toContain('此浏览器不支持自动复制');
  });
});

describe('二维码页 / 确认页', () => {
  it('复制链接失败要有反馈', () => {
    expect(qr).toMatch(/clipboard\.writeText\(currentUrl\)\.then\([\s\S]*?\)\.catch\(\(\) => \{/);
    expect(qr).toContain('此浏览器不支持自动复制');
  });

  it('确认/拒绝状态要把「加载中…」收起来', () => {
    // 原来：showDone 只藏 content、显示 done，loading 永远挂在卡片上方。
    const body = confirm.match(/function showDone[\s\S]*?\n\}/);
    expect(body).toBeTruthy();
    expect(body[0]).toContain("getElementById('loading').style.display = 'none';");
  });
});

describe('隐私说明与后端文案', () => {
  it('不再声称车牌用来防重复注册（那条规则已经取消）', () => {
    // 实测：粤B12345 能被两个人先后注册成功；kvstore 注释与 docs/api.md 都写着不建索引。
    expect(privacy).not.toContain('只用于防止同一车牌被别人重复注册');
    // owner_plate: 索引早就不写了，别再让用户去 KV 里找一个不存在的键
    expect(privacy).not.toContain('owner_plate');
  });

  it('冷却提示说清是「同一个人对同一位车主」，不是地理位置', () => {
    // 原来：「同一位置已通知过」—— 用户读到「位置」会以为定位出了问题。
    const rl = server('lib/ratelimit.js');
    expect(rl).not.toContain('同一位置已通知过');
    expect(rl).toContain('您刚刚已通知过这位车主');
  });
});
