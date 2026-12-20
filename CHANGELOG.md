# 更新日志

## 1.9.0（2026-12-20）

批次 M：本轮 route 候选里剩下的三条 —— 「我到车边了 / 已经挪走了」双向状态、打印页缩略图点选、按车主维度的限额。

- **双向状态（`POST /api/notice/{pending_id}`）**：车主点完确认之后，扫码的人原来只能干等。
  现在确认页多两个按钮：
  · `kind: "arrived"`（「🚗 我到车边了」）→ 给车主补一条轻量推送「🚗 对方已经到车边了」，
    **每条通知最多推一次**（再点回 `already: true`，不外呼）；不写 `history`（同一件事不该把列表刷屏），
    也不占当天 20 次额度。`/api/status/{id}` 多回一个 `arrived_at`，刷新页面按钮不会变回可点。
  · `kind: "resolved"`（「✅ 已经挪走了」）→ 状态与历史行一起写 `resolved`，页面进新视图「已结束」，
    **不外呼**（谁也不用再被推一次）。管理页那条显示「已挪走」（中性色，事情结了不该再抢眼）。
  · 凭据就是 `pending_id`（只在 `/api/notify` 的响应里给扫码的人），车主侧的 `confirmed_key` 另算一把钥匙。
  · 前端 `showOnlyView` 的六视图名单加上 `doneView`；轮询认得 `status: resolved`（否则永远停在「车主已确认」）。
- **打印页版式 / 配色改成缩略图卡片**：原来是 `<select>`，`车窗小卡 60×80mm（推荐）` 这种长标签会被截断，
  看不出版式之间到底差在哪。现在：
  · 版式 5 张卡各有形状缩略图（高卡 / 宽卡 / 圆形 / 3×3 九宫格 / 2×5 名片拼版）；
  · 配色 6 张色块卡直接显示 ink + tint（黑白 / 蓝 / 绿 / 橙 / 青 / 紫）；
  · 选中态用 `aria-pressed` + `.is-active`（`role="radiogroup"`），点击后照旧 `rerender()`。
- **按车主维度的小时上限**：所有闸都是按 IP 算的 —— 换个 IP 就能再来一轮（商场里十个人各扫一次、
  或者有人换 IP 折腾车主）。新增 `MAX_PER_HOUR_PER_OWNER`（默认 5），条数从 `history` 里按时间数，
  不额外写计数键；超了回 429 `owner_hourly_quota`「这位车主本小时已被通知 N 次（上限 M 次）」。
- **修一个我自己引入的 bug**：上一批往字典塞英文措辞时，patch 把 `The test push didn't go out` 写成了
  单引号串里的裸撇号 → `public/i18n.js` 直接语法错误（lint + i18n 测试同时炸）。已改回双引号串。
- **测试**：新增 `tests/batch_m.test.js`（11 条：换 IP 也拦得住 / 一小时后恢复 / 默认值与越界 /
  arrived 只推一次且不写 history / resolved 写回历史 / 幂等与 400、404 / 六个页面的接线与缩略图守卫）；
  总数 250 → 261。`batch_j` 里那条写死的历史状态映射断言随之更新（多了 `resolved: '已挪走'`）。
- **验证**：`npm run lint` 0；`npm test` **26 files / 261 passed**；覆盖率门槛不变；
  `node scripts/e2e-smoke.mjs` 16/16（`/api/health` 报 1.9.0）；
  真浏览器：通知 → 车主确认 → 点「我到车边了」（提示「已告知车主你到车边了」、按钮锁定、KV 里 `arrived_delivery` ok）
  → 点「已经挪走了」（切到「已结束」，其余五个视图全 none）；打印页点版式 / 配色缩略图，画布从 `card framed row`
  变成 `card framed round`；真实 dev 服务上 6 个不同 IP 打同一位车主：前 5 次 200、第 6 次 429 `owner_hourly_quota`。

## 1.8.0（2026-12-20）

批次 L：渠道自检「测试推送」（走查第 17 条）+ 新能源不再手勾（第 22 条）+ register / manage 全量多语言（第 5 条）。

- **「发一条测试推送」**（`POST /api/owner/{token}/test`）：注册成功页和管理页各一个按钮。
  Bark Key 的格式校验（`BARK_KEY_RE`）挡得住乱写，挡不住「格式对、其实填错了 / 换了手机没更新」——
  那种错要等到真被车挡住时才发现「一句都没收到」。现在点一下当场知道：
  成功 → 「测试推送已发出，去手机上看看…」；失败 → 把渠道原因按同一套人话翻出来
  （`timeout` / `http_500` / `no_channel` / `failed`，复用 `describeDelivery`）。
  **不写 `notif` / `history`、不占车主当天 20 次额度**（自己测 10 次不该把额度吃光），
  只吃新加的 IP 每小时限流 `MAX_TEST_PUSH_PER_HOUR_PER_IP`（默认 10，桶 `rl:test:{ip}:{hour}`）。
- **新能源不再手勾**：删掉「新能源（8 位）」勾选框与 `isEvMode` 状态，8 个格子一直在，
  第 8 格留空（占位「新」）就当 7 位普通牌；`getCarPlate()` 不再按模式截断到 7 位。
  勾选框只会勾错（勾了忘取消 → 8 位被拒；不勾 → 真新能源牌输不完）。
- **register / manage 全量多语言**：两页的静态文案 + JS 拼的校验与提示都进字典
  （新增 45 条 key：字典 225 → 270）。管理页危险区那句原来被 `<strong>` 切成两段，
  已拆成整句 `span`；两页都加了 `t()` / `tpl()` 助手，动态文案在赋值那一刻翻。
- **两处文档更正**：① 上一批写的「事后再 `apply()` 翻不动」说过头了 ——
  `el.textContent = x` 会新建文本节点，那种写法下 `apply()` 其实能翻；真正翻不动的是直接改 `node.nodeValue`。
  仍然统一要求「在赋值那一刻翻」，只是不再依赖 apply 的时机。② `common.js` 里不引用页面级 `API_BASE`
  （多页加载会 `no-undef`），测试推送用相对路径。
- **测试**：新增 `tests/batch_l.test.js`（12 条：测试推送真外呼 / 不写历史且不占额度 / 失败原因 /
  IP 上限 / 未知 token / 不被 `/api/owner/{token}` 吃掉 / 新配置项 / 新能源 8 格 / 两页接线与整句 span）；
  总数 238 → 250。
- **验证**：`npm run lint` 0；`npm test` **25 files / 250 passed**；
  覆盖率门槛不变；`node scripts/e2e-smoke.mjs` 16/16（`/api/health` 报 1.8.0）；
  真浏览器复验：注册成功页点测试推送（成功 + 渠道失败两条）、8 位新能源牌、
  manage / register 在 `?lang=en` 下无中文残留（只剩语言按钮与车牌示例）。

## 1.7.0（2026-12-20）

批次 K：扫码落地页多语言（走查第 18 条）+ 给定位的路径也等车主确认（第 13 条）+ 共享出口场景的限流调参建议（第 20 条）。

- **三张落地页接上多语言**（`index.html` / `qr.html` / `print.html`）：都挂 `i18n.js` + 语言切换按钮，
  字典从 63 条扩到 **225 条**（新增 162 条：场景 / 紧急度 / 留言按钮、车牌提示、等待·确认·拒绝三个状态、
  二维码页与打印页的说明与选项、`describeDelivery` 的失败原因）。繁體 + EN 两份 key 集合仍完全一致，
  EN 无中文残留（`tests/i18n.test.js` 钉住）。实测 `?lang=en` 时 index 页可见文本只剩两个语言按钮是中文。
- **两条硬约束（实测踩出来的，都写进了 features.md）**：
  1. **JS 拼的文案必须在赋值那一刻翻** —— i18n 把「首次见到的原文」记在 WeakMap 里，节点被改成别的中文后
     再 `apply()` 会拿旧原文查字典（原文不动或翻错）。所以新增 `tx()` / `tpl()`（app.js）、
     `dlText()`（common.js）、`i18nT()` / `i18nTpl()`（print / qr）。
  2. **整句必须是一个文本节点** —— 打印页那段说明原来被 `<strong>` 切成 6 段碎片，英文语序拼不回去，
     已改成 `<span>` 整句 + `<br>`（`print.test.js` 的断言同步调整）。
- **给定位的路径也等车主确认**：原来 `if (data.pending_id && !userLat) 等待并轮询 else 直接成功页`
  —— 给了定位（体验更好的那条路）反而看不到车主确认 / 拒绝。现在两条路都进等待态：
  成功页显示「正在等车主确认…」并轮询 `/api/status/{id}`，确认 → 「车主已确认」，拒绝 → 「车主暂时无法挪车」+ 再提醒。
  实测（真浏览器 + 服务端 `/api/confirm`）：定位提交后 3s 内成功页 + 提示位可见，确认后 7s 内自动切到 confirmedView；
  拒绝路径同样切到 rejectedView（EN 下文案是 `The owner can't move right now`）。
- **顺带修掉同一类视图 bug**：`showConfirmedView` / `showRejectedView` 又漏藏 `successView`
  （实测 confirmedView 与 successView 同时 `display:block`，和批次 I 的「返回后两个视图叠住」同源）。
  新增 `showOnlyView(id)` 统一收口五个视图，四个切换点全部改走它，并加源码断言。
- **限流调参（文档收尾）**：所有阈值本来就是环境变量（`MAX_PER_HOUR_PER_IP` / `MAX_REGISTER_PER_HOUR_PER_IP` /
  `REQUESTER_COOLDOWN_MS` / `MAX_SCAN_PER_HOUR_PER_IP`），缺的是「共享出口该怎么设」。
  `docs/config.md` 补了一张按部署场景的推荐取值表（小区 20/5/300s、写字楼与商场 60/20/60s、
  CGNAT 120/40/30s + 读接口 480、自用 5/2/600s），并写明上限仍受 `LIMITS` 与 KV 免费额度约束。
  roadmap 那条改成「按车主维度的限额」（真按车主限流仍未做）。
- **测试**：新增 `tests/batch_k.test.js`（9 条）；`i18n.test.js` 的页面接线扩到六个页面 +
  print.html 没有 common.js 时不查脚本顺序；总数 229 → 238。
- **验证**：`npm run lint` 0；`npm test` **24 files / 238 passed**；覆盖率 Lines 100% · Branch 92.43% ·
  Funcs 99.19%（门槛不变）；`node scripts/e2e-smoke.mjs` 16/16（`/api/health` 报 1.7.0）；
  真浏览器 390×844 复验 `?lang=en` / `?lang=zh-Hant` 三页 + 定位提交→确认→拒绝全链路。

## 1.6.0（2026-12-20）

批次 J：把「车主看不到的信息」补齐 —— 上一批走查里价值最高的三条（roadmap 候选的 14 / 15 / 16）。
接口只增字段、无破坏性改动。

- **推送标题带紧急度徽标**：原来三档只体现在 Bark 的 `sound`（`alarm` / `anticipate` / `bell`），
  标题和正文一模一样 —— 手机静音或翻通知中心时根本分不出急不急。
  现在标题是 `🔴紧急 🔔 小区` / `🟠重要 🔔 小区` / `🔵轻微 🔔 小区`（场景默认档 `low` 不加徽标）；
  穿透免打扰时 `🌙⚠️ ` 仍在最前面，`（再次提醒）`/`（越过免打扰）` 后缀不变。
  实测（假 Bark 收到的原样标题）：`/BadgeKey1/🔴紧急 🔔 小区/位置：22.5,114`（`sound=alarm`）。
- **确认页信息补全**：`/api/status/key/{key}` 早就返回 `submitted_at` / `requester_lat|lon`，
  页面只用到了车牌、场景、留言 —— 车主判断「多急、在哪、什么时候」全靠猜。
  现在新增三行：**紧急程度**（红色 / 橙色 / 绿色徽标，走 token 语义色）、**提交时间**（按查看者本地时区，
  实测 `2026-12-20 12:06`）、**对方位置**（有坐标给 `22.54310, 114.05790` + 高德地图链接，
  没有写「未提供位置」）。接口也补上了 `urgency` 字段。链接带 `rel="noopener noreferrer"`，坐标用 `textContent` 写。
- **管理页「最近通知」列表**：`GET /api/history/{token}` 后端一直有，七个页面一个入口都没有。
  现在自助管理页多一块「最近通知」：三列（本地时间 / 场景 + 留言 / 状态：待确认 · 已确认 · 已拒绝 · 未送达），
  最多 50 条、可滚动，读不到历史不影响改配置。全部 `createElement` + `textContent` 渲染
  —— 留言是扫码人写的，实测塞 `<img src=x onerror=…>` 只会原样当文本显示（`imgCount: 0`、`document.title` 未变）。
- **顺手修掉一个只有做了这个 UI 才暴露的 bug**：`history:<token>` 里的每行是「推送那一刻」的快照，
  车主确认 / 拒绝之后状态永远停在 `pending` ⇒ 列表会一直显示「待确认」。
  新增 `KVStore.updateHistoryStatus()`，`/api/confirm` 与 `/api/reject` 各多写一次 history
  （车主写次数 +1，仍远低于 1000/天免费额度）。
- **多语言**：新增 13 个 key（紧急程度 / 提交时间 / 对方位置 / 查看地图 / 未提供位置 / 三档徽标 /
  最近通知 / 还没有通知记录 / 待确认 / 未送达 + 提示句），繁體与 EN 两份 key 集合仍完全一致。
- **测试**：新增 `tests/batch_j.test.js`（8 条：三档标题徽标、穿透时两种标记共存、`status/key` 带 `urgency`
  且不泄漏 token、历史字段齐全、确认 / 拒绝状态写回、三处页面接线 + 样式守卫）；总数 221 → 229。
- **验证**：`npm run lint` 0；`npm test` **23 files / 229 passed**；覆盖率门槛不变；
  `node scripts/e2e-smoke.mjs` 16/16（`/api/health` 报 1.6.0）；
  真浏览器 390×844 逐页复验（确认页六行信息对齐、徽标红色药丸、地图链接可点；管理页列表三列整齐、
  长留言自动折行不溢出；深色下徽标 / 行 / 状态 / 时间全部取自 token，实测取色通过）。

## 1.5.1（2026-12-20）

批次 I：用户视角深度走查（真浏览器逐页走 + 边界 API 探针）修掉的一批可用性问题。接口不变、无破坏性改动。

- **被冷却 / 限流挡住时看得到真实原因**：`app.js` 原来只读 `data.message`，而 429 的原因在 `detail` 里
  ⇒ 同一人短时间内再点提交只看到「发送失败：请稍后重试」。现在 `detail` 优先（实测：
  「发送失败：您刚刚已通知过这位车主，请 244 秒后再试」）。后端那句原来写「同一位置已通知过」——
  冷却键其实是「同一个 IP（人）×同一位车主」，写成「位置」让人以为定位出故障，已改为直说。
- **成功页点「返回」界面不再叠**：原来只切了 `confirmedView` / `formView`，`successView` 与 `formView`
  同时可见，`submitBtn` 又被成功页那个局部计时器禁用且没有任何说明。现在 5 分钟冷却是模块级状态
  （`cooldownLeft` / `renderCooldown` / `startCooldown`），两个视图共用：返回后 `successView` 收起、
  提交按钮禁用、表单下方 `#cooldownFormTip` 显示倒计时；冷却期内点场景 chip 也不会把按钮重新点亮。
- **「下载 PNG（送打印店）」点了就出文件**：原导出走 `new Image()` + 等它异步解码，解码会被挂起
  （被节流 / 后台标签页里迟迟不 resolve ⇒ 既不出文件也不报错；缓存键缺失时只剩编码错误）。
  现在 `renderQr` 返回 `{ url, canvas }`，导出直接 `drawImage(canvas)`：同步完成，缓存丢了也当场补画，
  成功失败都给一句提示。实测产出 `挪车码_card60_cfHa3GrS.png`（dataURL 46,910 字符），清空缓存后仍可导出。
- **375×667 上车牌格不再被虚拟键盘盖住**：`body.keyboard-open` 原来写 `overflow: hidden`，`scrollY`
  恒为 0（`scrollIntoView` 完全无效）。改成把键盘高度让出来（量完写 `--kb-h` → `padding-bottom`），
  并且同步量高度 + 同步滚动 —— 只挂 `requestAnimationFrame` 的话，被节流的标签页 / 无头浏览器里
  回调根本不触发，`--kb-h` 永远是空。实测键盘 top=419、车牌格 bottom=403、scrollY=316，逐位输入始终可见。
- **注册页空表单提交报对话**：现在给「请至少填写一个完整车牌号」，不再给「车牌格式错误：京A」
  （省 / 字母下拉有默认值，空表单也会拼出一辆假车）；只填了一半提示「车牌还没填完：京AB」。
- **复制失败有反馈**：复制 Token / 复制链接都补上 `.catch` 与「没有 `navigator.clipboard`」分支；
  注册结果视图新增 `#resultMsg`（表单里的 `#msg` 注册成功后是隐藏的，往那里写等于没写）。
- **确认页不再挂着「加载中…」**：已确认 / 已拒绝时 `showDone` 漏了隐藏 `#loading`。
- **定位有超时也有加载态**：`getCurrentPosition` 补 `timeout: 10000 / maximumAge: 60000`，
  按钮点下去禁用、失败一定恢复可点，并写明「不填定位也能通知」。
- **文案与行为对齐**：位置从「必填 · 会告诉车主 / 获取位置后才能提交」改成「可选」+ 延迟 30 秒的说明
  （隐私页本来就写「不给也能通知」，同一个产品两套说法）；被挡车牌改为可不填（服务端 `car_plate`
  本来可选），只填一半才拦。隐私页两处失真改正：删掉「车牌只用于防止同一车牌被别人重复注册」
  （那条规则早取消了，实测粤B12345 可被两人先后注册成功），删掉已经不存在的 `owner_plate:` 键。
- **测试**：新增 `tests/ux_regressions.test.js`（12 条，逐条钉住上面每处改法并注明原来会怎样）；
  `tests/print.test.js` 换成 `{ url, canvas }` 断言 +「导出不许再有异步解码步骤」。
- **验证**：`npm run lint` 0；`npm test` **22 files / 221 passed**；`npm run test:coverage`
  Lines 100% · Branch 92.77% · Funcs 99.18%（门槛 95/95/95/85 仍过）；`node scripts/e2e-smoke.mjs`
  **16/16**（`/api/health` 报 1.5.1）；七个页面在 375×667 / 390×844 真浏览器逐条复验（上面的数字都是实测）。

## 1.5.0（2026-12-19）

批次 H：七个页面整体重构（视觉 + 信息层级 + 深色模式）。接口、后端、e2e 行为不变。

- **一套设计系统替换掉各页各写一套样式**：`public/style.css` 先写 token（颜色 / 圆角 / 阴影 / 字体），
  再写组件（card / field / btn / chip / info / guide / state-icon / keypad…）；`app.css` 并入后删除。
  以前七个页面各有一份内联 `<style>`，按钮有 6 种写法、输入框边框 1px 和 2px 混用、强调色散落成
  `#667eea` / `#4f46e5` / `#28a745` 好几套；现在统一为一个强调色 + 语义色（ok / warn / danger）。
- **视觉取向收敛**：紫蓝渐变 + 大圆角 + 大投影 → 中性纸底 + 白卡片 + 1px 边线 + 细阴影；
  去掉了满屏 emoji（选项、按钮、标题），层级只留 20 / 15 / 13 / 12px 四档。
- **信息层级重排**：
  - 扫码页：场景 9 格 chip 网格（3×3）、紧急程度三档带语义色圆点、位置按钮、车牌格子 + 底部键盘、
    快捷留言 4 项 → 每块都有明确小标题与「必填 / 必选」标注。
  - 注册页：Bark 获取指引收成折叠块（`<details>`），车牌行改成一行等宽控件（省份 / 字母 / 6 位），
    placeholder 缩短（原先 `https://api.day.app/…` 长句会被输入框截断）；语言切换独占一行不再挤标题。
  - 确认页：emoji 换成 64px 圆形状态图标（✓ / ✕ / 🚗），信息用 label/value 行。
  - 管理页：Token 区与配置区用横线分隔；Scan ID 与跳转链接进淡色卡片；**免打扰没勾选时两个时间框置灰**；
    危险区独立成红色卡片（勾确认才能点删除）。
  - 二维码页：生成后「生成二维码」降级为次要按钮（同屏两个实心主按钮会抢焦点），输入改动再恢复；
    二维码区居中。
  - 打印页：左侧参数面板用 CSS grid 自适应列，右侧预览 sticky；打印卡片样式全部收进 `#sheet`
    命名空间并清掉全局 `.card` 的影响（否则毫米尺寸会被网页卡片样式撑开）。
  - 隐私页：成文排版（lead + section + 细线），补了「去自助管理页一键删除」的入口。
- **深色模式**：新增 token 深色一套，跟随 `prefers-color-scheme`；勾选框自绘（原生框在深色下是纯白块），
  深色下把线 / 弱化文字调亮一档；打印页用 `data-theme="light"` 强制纸白。
- **可访问性**：`:focus-visible` 2px 描边统一（去掉输入框上 `outline: none` 的写法）、触控目标 ≥44px、
  动态消息仍是 live region；`tests/a11y.test.js` 全部照旧通过。
- **多语言字典跟着文案走**：删掉 emoji 的 5 个 key 重写（`如何获取 Bark Key？` / `生成/下载二维码` /
  `复制 Token` / `确认挪车` / `拒绝`），placeholder 两项缩短，繁體 + EN 两份 key 集合仍完全一致。
- **验证**：lint 0；208 条单测全过（覆盖率门槛不变）；`e2e-smoke` 16/16；七个页面在 390×844
  手机视口浅色 / 深色都逐页看过截图（含打印页 1000px 宽桌面）。

## 1.4.1（2026-12-19）

批次 G：安全与边界修正（功能行为不变）。

- **修 `public/qr.html` 反射型 DOM XSS**：`?scan_id=` / `?token=` 的值以前用 `innerHTML` 拼成
  `Scan ID：<code>…</code>` —— 等于把 URL 参数交给 HTML 解析器。真浏览器打开
  `qr.html?scan_id="><img src=x onerror="document.title='XSS_OK'">` 时事件处理器当场执行
  （线上 CSP 是 `script-src 'self' 'unsafe-inline'`、没有 nonce/hash ⇒ 内联事件处理器被允许，
  所以线上同样能打）。现在改成 `createElement` + `textContent` 写 `tokenDisplay`。
- **URL 参数拼进 URL 一律 `encodeURIComponent`**：`qr.html` 的二维码链接（`scan_id` / `token`
  以前裸拼，`&` `#` 会把二维码内容截成别的参数）与 `app.js` 的 `/api/scan|qr` 查询路径
  （裸拼时 `../` 会被浏览器归一化到别的路径）。
- **新增前端渲染守卫 `tests/frontend.test.js`**：`public/**` 里 `innerHTML` / `outerHTML`
  只允许赋空串（清空容器），并禁止 `insertAdjacentHTML` / `document.write` / `eval` /
  `new Function`。这层原先**零守护** —— HTML 里的内联脚本既不进 eslint、也不进覆盖率，
  e2e 16 项全是 API 级、不碰页面。
- **写清地域门禁的作用范围**：`wrangler.jsonc` 没有 `assets.run_worker_first`，静态资源由
  Assets 直接返回、不经过 Worker ⇒ 境外能打开首页/注册页/确认页，但一切 `/api/*` 仍 403
  （fail-closed 在 API 层成立）。实测：不带 `CF-IPCountry` 请求 `/` 得 200、`/api/scan/x` 得 403。
  想连静态一起锁：加 `assets.run_worker_first: true`（代价静态也过 Worker）或上 WAF。
- **读限流桶「先清空再记账」**（`src/lib/memlimit.js`）：`buckets.clear()` 以前写在 `get` 之后，
  刚被清空的桶还拿旧 entry 判 `count >= limit`，白拒一次请求。
- **数字参数补上限**（`src/lib/config.js` 新增 `LIMITS`）：只有下限时 `MAX_PER_DAY=999999`
  这类手滑会静默生效、直接打爆免费 KV 写额度（1000/天）；越界一律回落默认值。
- **API 响应补 `Referrer-Policy: no-referrer`**（`_headers` 只作用于静态资源），含 500 兜底那条。
- **删死代码**：`validateNotify` 返回的 `maxPlates`（无人读取，`cfg` 参数随之摘掉）、
  `PLATE_RE` 旧别名、`dayKey`（日额度改成从 history 数之后就没人用了，测试改钉 `dayStartMs`）。
- **补错误路径用例**（`tests/error_paths.test.js`）：兜底 500、`AbortSignal.timeout` 不可用、
  bark_key 像 URL 但解析失败、Bark 200 但非 JSON、`TimeoutError` 归一、高德不可达降级、
  非法 Origin、`request.text()` 抛、脏数据 404、未知投递错误归一成 `failed`。
  全套 **190 → 208 条**（21 个文件），行覆盖 98.94% → **100%**、分支 90.42% → **92.76%**
  （门槛 95 / 85）。
- **文档纠偏**：`deploy.md` 的「81 条用例」「上传 9 个静态文件」「环境变量表在 README（已搬进
  `docs/config.md`）」三处过期数字/指向修掉，health 示例版本号跟上。

## 1.4.0（2026-12-17）

批次 F：夜间免打扰（静音时段）+ 紧急穿透 —— 路线图上最后一个功能项。

- **静音时段（`src/lib/mute.js`，纯函数）**：车主可设起止时间，支持跨零点（23:00 → 07:00 是默认值）；
  时间只认 `H:MM` / `HH:MM`，非法或起止相同一律当「关闭」处理（脏数据不能把通知全吞掉）。
  按时区切「当天」，口径与日额度一致（`TIMEZONE_OFFSET_HOURS`，默认 UTC+8）。
- **窗口内默认不推，但是「可穿透」而不是硬静音**（挪车是紧急场景，硬堵掉会害了真被堵的人）：
  - `/api/notify` 命中静音返回 `200 { success: false, muted: true, can_preempt: true, mute_start, mute_end, mute_until }`，
    文案写明「车主已开启夜间免打扰（23:00–07:00），本次没有推送」；**不写 history**（不污染车主日额度）。
  - 扫码页据此显示**「仍然立即通知」**按钮，点一下带 `preempt: true` 重发即立刻投递，
    推送标题换 `🌙⚠️ …（越过免打扰）`，通知记录里也留 `preempt: true`。
  - 命中静音那次**刻意不记** `recordNotifyAttempt` —— 否则紧接着点穿透会被自己的 5 分钟冷却拦住。
- **同一扇门管住三条路**：立即推送、30 秒延迟后的 `{pending_id}` 释放、车主拒绝后的「再提醒」。
  「再提醒」带 `preempt` 也能穿透。
- **车主侧**：`/api/owner/{token}` 读回 `mute: {enabled, start, end}`、局部更新写 `mute_enabled` /
  `mute_start` / `mute_end`（没传的字段沿用原值 —— 改个称呼不会把静音关掉）；`/manage.html` 加了开关与两个时间输入。
- 统计新增事件 `notify_muted`（reason 一律 `mute_window`），`STATS_EVENTS` 白名单同步。
- 多语言：manage 页那四条新文案进了繁體 / English 字典（字典 key 必须两边一致，有单测钉住）。
- **穿透 + 不给定位**要记住意图：`preempt` 写进 `waiting_confirmation` 记录，
  静默期结束时前端只发 `{pending_id}`，`releaseDelayed` 用 `body.preempt \|\| notif.preempt` 判定 ——
  否则扫码者点了「仍然立即通知」、又被 30 秒静默期和静音连挡两次（浏览器实测抓到的）。
- 新增 `tests/mute.test.js` 20 条（时间解析 / 窗口边界含跨零点 / 时区切换 / `muteEndMs` / 形状校验 /
  静音不推不落历史 / 穿透立刻能发且不受冷却 / 窗口外照常推 / 老车主记录无字段行为不变 /
  延迟释放也过静音 / 穿透意图跨静默期保留 / `notify_muted` 事件 / 管理接口读回与局部更新 / 脏时间 400）；全套 **170 → 190**。
- e2e 冒烟加 5 项（注册时开静音 → 窗口内不推 → `preempt` 穿透 → 管理接口读回 → 删掉静音测试车主），11 → **16 项**。
  最后那步是为了本地可重复跑：不删的话 bark_key 留在本地 dev KV 里，下次撞「该 Bark Key 已注册」。
- 覆盖率：lines 98.94 / branches 90.42 / funcs 99.19 / stmts 98.94（门槛 95/85/95/95），`mute.js` 100%。

## 1.3.0（2026-12-16）

批次 E：打印页美化扩展（配色 6 档 / 底纹 / 圆点码 / 中心图标）。

- **配色 6 档**：黑白省墨 · 蓝 · 绿 · 橙 · 青（teal）· 紫（violet）。
- **底纹**：无 / 细点阵 / 斜线，只画在卡片底色上；二维码加 1.2mm 白色光晕（box-shadow），
  底纹再花也护住四周静区的对比度。PNG 导出同步画底纹，和预览一致。
- **圆点二维码风格**：不再用库的 toDataURL，改成自己按 `QRCode.create()` 的模块矩阵画
  （720px、4 模块静区）：普通模块画半径 0.42 的圆点，**三个定位角保持方块**（`isFinderModule`），
  否则圆点会让扫码器认不出定位图案。
- **中心小车图标**：白底圆角方块占 22% 边长 + 🚗 emoji。
- **纠错等级自动升级**：选了圆点或中心图标就切 H 级（30%），否则 Q 级（25%）；页面顶部说明
  与控件下方提示都写明「已切到 H 级，别缩小、别糊」。
- 二维码按「配色|风格|图标」缓存（`qrKey()`），换任一项自动重画。
- 新增 `tests/print.test.js` 5 条（共 13 条）：纠错等级切换、定位角保方块与 0.42 半径、
  中心图标 22%、底纹类与白边、缓存键。测试 165 → 170。
- 浏览器实测（wrangler dev，扫描回采样比对）：经典 33 模块 1089/1089 采样一致、bad 0；
  圆点 41 模块（H 级）1681/1681 一致、bad 0；圆点+图标 bad 61（3.63%，其中 51 个在中心图标里）
  —— 远低于 H 级 30% 的容错。视觉检查：定位角完整、底纹没盖住码、中心图标清晰。

## 1.2.0（2026-12-16）


批次 D（观测 + 工程化）：

- **事件统计（可选）**：`src/lib/stats.js` 写 Cloudflare Analytics Engine，**不占 KV 写额度**。
  `wrangler.jsonc` 加了 `analytics_engine_datasets` 绑定 `STATS` → `movecar_stats`；
  没配绑定时 `statsEvent()` 静默跳过（本地 dev / 未开通的部署都不受影响，写失败也不抛）。
  事件：`register` / `notify_ok` / `notify_fail` / `nudge_ok` / `nudge_fail` / `confirm` / `reject`，
  blobs = [事件, 场景, 原因码或渠道]，`deliveryReasonCode()` 与给扫码者看的原因码同口径。
  README 附三条 SQL（日通知量与成功率 / 失败原因分布 / 确认率）。
- **静态资源缓存策略**（`public/_headers`）：`/vendor/*` 长缓存 + immutable；
  自己的 `*.js` / `*.css` / `*.html` / `/` 一律 `max-age=0, must-revalidate`
  （无指纹不能长缓存，Assets 自带 ETag，304 很便宜 —— 宁可多一次 304 也不让用户拿到旧代码）。
- **CI 加强**：
  - 覆盖率门槛：`@vitest/coverage-v8` + `vitest.config.js` 的 thresholds
    （lines/statements/functions ≥ 95%、branches ≥ 85%，只统计 `src/`；当前 98.82% / 89.73% / 99.14% / 98.82%），
    `npm run test:coverage` 进 `check` job；
  - 新增独立 `e2e` job：`node scripts/e2e-smoke.mjs` 真起 `wrangler dev`（workerd）+ 本地假 Bark，
    断言 11 项（健康检查 / 注册 / 通知送达 + 推送里带确认链接 / 状态 pending / 历史 1 条 /
    自助改称呼并读回 / text/plain 被 415 挡 / 删除数据 / 删除后二维码 404），不发外网；
  - `.github/dependabot.yml`：npm 依赖每周、GitHub Actions 每月，最多同时开 3 个 PR。
- 新增 `tests/stats.test.js`（7 条）：无绑定不炸、写点失败不炸、事件序列与 blobs 结构、
  失败原因码、再提醒记 `nudge_ok`、`deliveryReasonCode` 口径、事件清单。测试 158 → 165。
- 本地已验证：`npm ci` 通过（193 包）、`vitest --coverage` 过门槛、
  `wrangler deploy --dry-run` 认到 `env.STATS (movecar_stats) Analytics Engine Dataset`、
  `node scripts/e2e-smoke.mjs` 11/11 通过。版本 → 1.2.0。

## 1.1.0（2026-12-16）


批次 C（产品功能）：车主自助管理 + 拒绝后二次触达。

- **车主自助管理**：`/api/owner/{token}` 三个接口 + `public/manage.html`。
  - `GET` 读自己的配置（称呼 / bark_key / webhook_url / 车牌 / scan_id / 渠道列表），响应 no-store；
  - `POST` 局部更新：只传要改的字段；规则复用 `validateRegister`（新加的 `validateOwnerUpdate`
    把 patch 合并进现有记录再过一遍校验，注册能过的修改才能过）；换 Bark Key 时同步换
    `owner_bark:` 索引，且新 Key 不能是别人的（它是投递凭据）；
  - `POST /api/owner/{token}/delete` 删除我的数据：必须 `{ "confirm": true }`，删 owner /
    owner_bark / scan / history，再把 history 里指得到的通知记录连同它们的确认 key 索引一起删
    （返回 `purged_notifications`）。更早（超过 history 50 条上限）的通知记录按 TTL 自然过期，接口如实写明。
  - token 即凭据（16 位随机、只在注册时下发、不进二维码），所以这几个接口不需要额外登录。
- **拒绝后二次触达**：车主点「暂时不便」后，扫码的人可以**再提醒一次**。
  服务端 `releaseDelayed` 多一个 `rejected` 分支：每条通知最多催 1 次（`MAX_NUDGES = 1`），
  催的时候照样过 `checkNotifyAllowed`（同 IP 对同车主 5 分钟冷却 + 每小时上限）并记账，
  通知标题带「（再次提醒）」，记录里写 `nudge_count`，状态回到 `pending` 让车主还能改口确认；
  超过次数返回 429 `nudge_limit`。前端新增「车主已拒绝」视图 + `doNudge()`。
- 注册时把 `scan_id` 写进 owner 记录（删除时才知道要清哪个二维码）。
- kvstore 补 `deleteOwner / deleteOwnerByBarkKey / deleteScan / deleteHistory /
  deleteNotification / deleteNotificationKey`。
- 新增 `tests/owner.test.js`（10 条）：读配置 / 局部更新 / 换 Bark Key 换索引 / 抢别人的 Key 被拒 /
  校验复用 / 删除要 confirm / 删除后六个键全清且扫码与确认链接都 404 / 再提醒一次成功且只一次 /
  冷却挡住连点 / 正常 wait 中的通知不会被当成再提醒。测试 148 → 158。
- 浏览器实测（wrangler dev）：`manage.html?token=…` 读到 name=管理测试、plates=粤B12345,AB1234、
  链接指向 qr/print 页；改称呼保存成功；勾确认后删除 → 「已删除 0 条通知记录，车主数据已清空」，
  随后 `/api/scan/<scan>` 变 404。
- 版本 → 1.1.0（新增功能，非补丁）。静音时段**没做**：挪车是紧急场景，静音可能挡掉真被堵的人，
  要产品拍板。

## 1.0.8（2026-12-16）


多语言（批次 B 的 ②）—— 港车北上 / 澳车北上车主现在能看繁體：

- 新增 `public/i18n.js`（约 13 KB，零依赖）：字典的 key 就是页面上的**简体原文**，
  加载后用 TreeWalker 扫文本节点 + `placeholder` / `title` / `aria-label` / `document.title` 替换，
  HTML 不需要加 `data-i18n` 属性。原文存在 WeakMap 里，所以反复切语言不会「翻译套翻译」。
- 语言判定：`?lang=` → `localStorage['movecar.lang']` → `navigator.languages` → 简体。
  归一化支持 `zh-Hans-CN`→简体、`zh-HK/zh-TW/zh-MO`→繁體、`en-*`→English，认不出就回简体。
- 覆盖范围：`register.html`（28 段文案 + 3 个 placeholder）与 `confirm.html`（12 段 + JS 动态提示）。
  两页顶部加了「简体 / 繁體 / EN」切换按钮（`[data-lang-switch]` 由 i18n.js 填充）。
- 动态插入的文案：`common.js` 的 `showErr/showOk` 与 `confirm.html` 的 `showDone/showError`
  插完 DOM 后调 `MoveCarI18n.apply()` 重扫，所以「操作失败」这类提示也会翻。
- 新增 `tests/i18n.test.js`（11 条）：两份字典 key 完全一致、无空译文、英文里不残留中文、
  translateText 行为（含保留原文两侧空白）、normalize 别名、语言优先顺序、setLang 落盘、
  页面接线（i18n.js 必须在 common.js 之前）、抽查页面原文都在字典里。测试 137 → 148。
- eslint 0 error。浏览器实测：`register.html?lang=zh-Hant` → 「車主註冊」/「註冊並生成二維碼」；
  `?lang=en` → 「Owner sign-up」/「+ Add vehicle」；`confirm.html?lang=en` →「Link expired」，
  点「简体」切回中文、再点 EN 仍是英文（不是二次翻译）。

## 1.0.7（2026-12-16）


批次 B-其余（① 失败原因可见 ③ 可访问性；② 繁体/英文留到下一批）：

- **失败原因可见**：`GET /api/status/{id}` 在投递失败时多回一个 `delivery: {reasons: [...]}`，
  原因码 `timeout` / `http_5xx` / `http_4xx` / `no_channel` / `failed`。
  **只给原因码、不带渠道类型** —— 扫码的人不会知道车主用的是 Bark 还是自建 Webhook。
  前端 `describeDelivery()`（common.js）把它翻成「车主设备未响应（推送超时）」「推送渠道拒收（404，车主可能换了 Key）」等，
  取消倒计时后发送失败的提示也带上原因。成功送达时不带 `delivery` 字段。
- **可访问性**：
  - `#msg` 四个页面统一 `role="status" aria-live="polite"`，动态错误会被读屏器念出来；
  - `confirm.html` 加载/状态/完成区改成 live region，错误区 `role="alert"`，完成后焦点落到结果标题；
  - `register.html` 三个输入框的 `<label>` 补 `for`；`qr.html` 输入框补 `aria-label`；
  - `index.html` 车牌格子与虚拟键盘成 `role="group"` + `aria-label`，`plateHint` / `locHint` 变 live region；
  - `style.css` 去掉 `outline: none` 换成 `:focus-visible` 焦点环（Tab 才出现），并加 `.sr-only`；
  - `app.js` 视图切换后 `focusView()` 把焦点交给新视图。
- 新增 `tests/delivery_reason.test.js`（5 条）与 `tests/a11y.test.js`（8 条）。测试 124 → 137。
- eslint：`public/app.js` 单独放开 `describeDelivery` 这个跨文件全局函数（其它文件仍然严格）。

## 1.0.6（2026-12-16）


新增美化打印页 `public/print.html`（二维码打印不再只有 A4 或一个简陋弹窗）：

- **五种版式**，尺寸全部用 mm 排版（1:1 打印不缩水）：车窗小卡 60×80mm（默认）、名片 90×54mm、
  圆贴 Ø50mm、A4 九宫格（60×80mm × 9）、A4 名片拼版（90×54mm × 10，带裁切参考线）。
  `@page` 按版式自动切换（单卡用实际毫米，拼版用 A4 + 6mm 边距）。
- **二维码参数**：Q 级纠错（遮挡 25% 仍可扫）+ 4 模块静区 + 白底（彩色主题只改前景色，二维码底色永远白）。
- **美化 / 自定义**：主标题、副标题、底部小字随便改；可印车主称呼（来自 `/api/scan`，拿不到就禁用该选项）；
  边框开关；配色四档（黑白省墨 / 蓝 / 绿 / 橙）；拼版带裁切参考线。
- **一键导出 300dpi PNG**（送打印店）：按当前版式合成卡片图，文件名带版式与 scan_id。
- 布局是「左配置 / 右预览」，预览卡片在首屏；打印时自动隐藏配置面板并 `print-color-adjust: exact`。
- 页面写明关键坑：打印别勾「适应页面」、贴车窗内侧**不用镜像**、别往码上压字。
- `qr.html` 的「打印」按钮改成打开 `/print.html?scan_id=…`（原来是弹窗塞图片再打印）。
- 新增 `tests/print.test.js`（8 条）：版式表尺寸、Q 级/静区/白底、`@page` 切换、自定义字段 id、
  缺参提示、PNG 导出、说明文案、qr.html 跳转。测试 116 → 124 条。
- README 同步：特性、目录结构、路线图（打印页已完成，剩下项重排），并修正一处过期说法
  （车牌重复注册现在**允许**）。

## 1.0.5（2026-12-16）


省额度 + 补防护：

- **限流键合并**：`rl:hour:<ip>:<hour>` + `rl:cd:<ip>:<token>` 合成一个 `rl:ip:<ip>`
  （JSON：`{h, n, cd:{token:until}}`）。带定位的通知 **5 写 → 4 写**，延迟释放路径 6 写 → 5 写；
  冷却表写时裁剪（丢过期、最多留 50 条），别让记录无限长。
- **删掉 `owner_plate:` 索引**：这条「防同一车牌重复注册」的规则早就取消了，索引只写不读 ——
  纯浪费写额度。现在一次注册固定 4 次写（`owner` / `owner_bark` / `scan` / `rl:reg`），
  不再随车牌数量上涨。
- **跨站「简单请求」防护**：浏览器跨站发 `text/plain` / 表单的 POST 不触发 preflight，
  能直接打写接口烧额度。现在写接口要求 `Content-Type: application/json`（否则 415），
  带 `Origin` 时必须在白名单内（否则 403）；GET 读接口不受影响。
- **响应头**：所有 API 响应加 `X-Content-Type-Options: nosniff`（`_headers` 只管静态资源）；
  429 带 `Retry-After`（取 JSON 里的 `retry_after`，延迟释放的「还需等待 N 秒」也补了该字段）。
- **投递失败留痕**：渠道全失败时打一行结构化日志 `{"evt":"deliver_fail","notif_id":…,"results":…}`，
  在 Workers Logs 里直接搜得到，不用先翻 KV 才知道是超时还是渠道拒收。
- 新增 `tests/hardening.test.js`（10 条）：一次通知只写 4 个键、冷却表裁剪、415/403/同源放行、
  nosniff、`Retry-After` 与 JSON 一致、失败日志与 KV 记录一致。
- 测试 107 → 116 条。

## 1.0.4（2026-12-16）

批次 C（打磨）：

- **首页拆包**：`index.html` 里 8.3 KB 内联 CSS + 21.8 KB 内联 JS 拆成 `public/app.css`、
  `public/app.js`（HTML 38 KB → 9 KB）。二次访问能走 Assets 缓存，首屏也少解析 30 KB 内联。
- **延迟释放改成先落状态再投递**：`releaseDelayed` 先写 `status: 'pending'` 再调渠道，
  两个并发 `POST /api/notify {pending_id}` 只有一个能进投递（KV 非原子，窗口从
  「整个投递耗时」压到「一次写」）。
- 新增 `tests/misc.test.js`：id 生成器（长度/字符集/500 次不重复、字母表无 I/l/O）、
  `/api/history` 正向用例（倒序、6 个字段、不含坐标、空历史）、延迟释放的并发顺序。
- 新增 `THIRD-PARTY-LICENSES.md`：`public/vendor/qrcode.min.js` 是 jsDelivr 的压缩产物，
  文件头只有打包注释、没有许可正文 —— 按 MIT 要求把 qrcode 1.5.1 的许可与版权声明补上。
- README 里的测试条数同步（81 → 102 → 107），不再是过期数字。

## 1.0.3（2026-12-16）

适配港车北上 / 澳车北上：

- **地域门禁去掉 TW**，默认白名单 `CN,HK,MO`（`wrangler.jsonc` 的 `ALLOW_COUNTRIES` 同步）。
- **车牌格式支持港澳**（原来只认内地 31 省）：
  - 内地蓝 / 绿牌：`粤B12345`、`粤BD12345`
  - 港澳入出内地：`粤Z1234港`、`粤Z1234澳`
  - 香港本地牌：`AB1234`（2 位字母 + 1~4 位数字）
  - 澳门本地牌：`MA1234`（M + 字母 + 4 位数字）
  校验统一走 `isValidPlate()`，注册和使用被挡车牌两个入口都生效；新增 `tests/plate.test.js`（7 条）。
- `normalizePlate` 依旧先去掉空格 / 点 / 横杠，`ab 1234`、`MA-12-34`、`粤Z·1234·港` 都能识别。

## 1.0.2（2026-12-16）

少写一个 KV 键（免费额度 1000 写/天）：

- 车主当天已送达次数不再单独记 `rate:<token>:<日期>` 键，改成直接数 `history:<token>`
  里当天 `success=1` 的条数（每次投递本来就要写 history）。一次带定位的通知
  从 6 次 KV 写降到 5 次（`notif:` / `notif_key:` / `history:` / `rl:hour:` / `rl:cd:`）。
  副作用写明：history 只留 50 条 ⇒ 日额度实际以 50 为上限（默认 20 不受影响）。
- `recordNotifyAttempt` 不再需要 `delivered` 参数；`KEYS.rate` / `getDailyCount` / `incrDailyCount` 删除。

## 1.0.1（2026-12-16）

一轮安全与额度加固（单测 81 → 95 条，新增 ratelimit / geocode 两个测试文件）：

- **注册接口 IP 限流**（`MAX_REGISTER_PER_HOUR_PER_IP`，默认 5/小时）：注册是写接口，之前完全没限流，
  被脚本刷会直接烧掉 KV 免费写额度（1000 写/天，一次注册 4~6 次写）。
- **读接口内存限流**（`MAX_SCAN_PER_HOUR_PER_IP`，默认 120/小时）：扫码 / 状态 / 历史 / 二维码
  走每 isolate 固定窗口计数，零 KV 写，防扫码 id 枚举与手滑刷新。被挡的请求只读不写。
- **车牌不再硬占用**：同一车牌允许多位车主各自注册（通知按各自的 scan_id 找车主，车牌不参与鉴权）。
  原先「该车牌已注册」既是占坑攻击面，也是「某车牌在不在用本服务」的探测口子；现在重复注册
  与首次注册响应完全一致。
- **地域门禁 fail-closed**：缺 `CF-IPCountry` 时不再当成放行（本地调试用 `GEO_GATE=off`）。
- **额度按 UTC+8 切分**（`TIMEZONE_OFFSET_HOURS`）：原按 UTC 算，国内用户是早上 8 点重置额度。
- `clientIp` 的 XFF 兜底取最后一跳（第一跳是客户端自己能伪造的）。
- 高德逆地理编码加 24 小时坐标缓存（同一车位反复被扫不再反复打高德）。
- 渠道投递改成并行（Bark + Webhook 不再叠两个 8 秒超时）。
- 四档紧急度真的四档：`warning` 由 `static` 改 `bell`（原来和 `low` 同音）。
- 静态资源加安全响应头（`public/_headers`：CSP / nosniff / no-referrer / X-Frame-Options / noindex）
  与 `robots.txt`（确认页 URL 带 key，不该被收录）。
- 清掉死代码（`http.js` 未使用的 `text()`、`kvstore.deleteNotificationKey()`）与残留 `v: 2` 字段。
- 隐私说明页同步限流键的真实过期时间（小时计数 2 小时、冷却键约 5 分钟、注册计数 2 小时）。

## 1.0.0（2026-12-16）

首次发布。

### 功能

- 车主注册：称呼 + 车牌（最多 5 个）+ 推送渠道（Bark Key 和/或 https Webhook），返回 owner token 与二维码 scan_id
- 扫码通知：场景、留言、可选被挡车牌、可选定位；有定位立即推，无定位走 30 秒静默期由扫码者二次确认
- 车主响应：确认 / 拒绝（幂等），确认链接可重复打开；`/s/c?k=` 短链
- 通知历史：最近 50 条摘要，不含坐标
- 双通道推送：Bark（iOS）+ 任意 https Webhook（ntfy / 自建机器人 / 企业微信机器人 …），都配则都发、任一成功即算送达
- 地域门禁（默认 CN/HK/MO/TW，可用 `GEO_GATE=off` 关掉）
- 可选高德逆地理编码（`AMAP_KEY`），把坐标换成中文地址
- 隐私说明页 `public/privacy.html`

### 可靠性与安全

- 三道限流闸：请求方 IP 对同车主冷却 5 分钟 + 同 IP 每小时 20 次 + 车主每天 20 次
- 通知记录带 TTL（默认 7 天，确认/拒绝后 24 小时），写通知时即便忘了传 TTL 也有 7 天兜底
- CORS 默认拒绝，跨域必须显式进 `ALLOWED_ORIGINS`
- `/api/scan/{scanId}` 只返回 `{valid, scan_id, owner_name}`，不吐 token 和车牌
- `GET /api/status/{id}` 纯读、无副作用；延迟推送只由 `POST /api/notify {pending_id}` 触发
- 服务端全量输入校验：车牌正则 + 数量上限、Bark Key 格式、Webhook 必须 https、字段长度、坐标范围
- 出站请求全部带 `AbortSignal` 超时，失败只记投递结果不炸请求
- Worker 入口统一捕获未处理异常，只记日志不回显堆栈
- 所有可调参数由 env 驱动，非法值回落默认值

### 工程

- Vitest 81 条单测：内存 KV + 假 fetch + 可注入时钟，不发外网、不需要 workerd
- ESLint（flat config）+ GitHub Actions（lint → test → `wrangler deploy --dry-run`）
- 单 Worker + Workers Static Assets 同源部署，前端全部用相对路径，无硬编码域名
- 二维码生成库本地 vendor（`public/vendor/qrcode.min.js`），不依赖第三方 CDN
