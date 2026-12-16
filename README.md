# MoveCar · 扫码挪车

[![CI](https://github.com/yy-niuma/movecar/actions/workflows/ci.yml/badge.svg)](https://github.com/yy-niuma/movecar/actions/workflows/ci.yml)
[![tests](https://img.shields.io/badge/tests-170%20passed-brightgreen)](tests/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

扫车窗上的二维码，就能通知车主挪车。**零服务器、零成本、零账号** —— 不需要手机号，
不需要服务器，全部跑在 Cloudflare Workers + KV 上（免费额度内）。

- 后端：单 Worker（ES module）+ Workers Static Assets，前端静态页由同一个 Worker 提供（**同源，无需配 API 域名**）
- 存储：Cloudflare KV（绑定名 `SCAN_KV`）
- 推送：Bark（iOS）+ 任意 https Webhook（ntfy / 自建机器人 / 企业微信机器人 …）
- 测试：Vitest，内存 KV + 假 fetch，**不发外网、不装 workerd**，170 条用例 4 秒跑完；覆盖率门槛 lines/statements/functions ≥ 95%、branches ≥ 85%（只统计 `src/`）
- 端到端冒烟：`scripts/e2e-smoke.mjs` 真起 `wrangler dev`（workerd）+ 本地假 Bark，走完注册 → 通知 → 状态 → 历史 → 自助管理 → 删除，CI 里有独立 `e2e` job

## 特性

**对车主**
- 填称呼 + 车牌 + 推送方式即可注册，立刻拿到自己的二维码（可直接保存 / 进打印页出卡片）
- 一个车主最多绑 5 个车牌；同一车牌允许多人各自注册（不做车牌硬占用，避免「车牌在不在用」的探测口子），Bark Key 仍然唯一
- 收到推送后可「确认马上挪」或「暂时不便」，确认链接幂等，重复点不会出问题
- 通知历史（最近 50 条，不含定位坐标）；推送记录 7 天后自动过期
- **失败原因可见**：扫码的人能看到是「车主设备超时 / 推送渠道拒收 / 服务出错 / 车主没配渠道」，服务端只给原因码，不暴露车主用的哪个渠道
- **多语言**：注册页与确认页支持 简体 / 繁體 / English，按浏览器语言自动选（港/澳/台 → 繁體），也可用 `?lang=` 或页面右上角按钮切换并记住选择
- **车主自助管理**（`/manage.html?token=…`）：改称呼、换 Bark Key / Webhook、增删车牌、**删除我的数据**（`POST /api/owner/{token}/delete`，需 `confirm: true`，删车主记录 + Bark 索引 + 二维码 + 通知历史 + 找得到的通知记录与确认链接）
- 车主点「暂时不便」后，扫码的人可以**再提醒一次**（每条通知一次，吃 IP 冷却）
- **打印页**（`/print.html?scan_id=…`）：60×80mm 车窗小卡 / 90×54 名片 / Ø50 圆贴 / A4 九宫格 / A4 名片拼版；自定义标题与底部小字、印不印车主称呼、6 档配色、加边框、底纹（细点阵 / 斜线）、**圆点二维码风格**与**中心小车图标**（这两项自动升到 H 级纠错并给提示，定位角保持方块）、一键 300dpi PNG 导出

**对扫码的人**
- 一个页面选场景（小区 / 商场 / 路边 / 停车场出口 / 地下车库 / 医院/学校 / 景区 / 加油站 / 其他）+ 可填一句留言 + 可选被挡车牌
- 可不给定位：不给也能通知，只是有 30 秒静默期（防随手乱扫打扰车主）
- **看不到车主的车牌，也拿不到任何 token**

**系统**
- 三道限流闸：请求方 IP 对同车主冷却 5 分钟 + IP 每小时 20 次 + 车主每天 20 次；额度按 UTC+8 零点重置
- 注册另有 IP 每小时上限（默认 5）；被限流挡掉的请求只读不写，刷接口烧不掉 KV 写额度
- 读接口（扫码 / 状态 / 历史 / 二维码）走每 isolate 内存限流，零 KV 写
- 地域门禁 fail-closed（拿不到 `CF-IPCountry` 也不放行），默认 `CN,HK,MO`（配合港车北上 / 澳车北上，不含台湾）；本地调试用 `GEO_GATE=off`
- 车牌支持：内地蓝/绿牌、港澳入出内地（`粤Z1234港` / `粤Z1234澳`）、香港本地牌（`AB1234`）、澳门本地牌（`MA1234`）
- 静态资源带 CSP / nosniff / no-referrer / X-Frame-Options / noindex（`public/_headers`）+ `robots.txt`
- 所有可调参数都从 env 读 + 有默认值 + 有单测钉住
- 地域门禁可关（`GEO_GATE=off`），本地联调方便
- 高德逆地理编码可选：填了 `AMAP_KEY` 就把经纬度换成中文地址

## 快速开始（本地）

```bash
git clone https://github.com/yy-niuma/movecar.git
cd movecar
npm ci
npm test          # 170 条单测
npm run lint      # ESLint
npm run dev       # 本地起 workerd（KV 是本地模拟的）
```

本地调试建议关掉地域门禁（否则非 CN 访问一律 403）：

```bash
npx --yes wrangler@4 dev --var GEO_GATE:off
```

> `wrangler` **刻意不放进 devDependencies**：它的可选依赖会让 `npm ci` 判锁文件不同步
> （`Invalid: lock file's @types/node@… does not satisfy …`）。所以 `dev` / `deploy` / `deploy:dry`
> 都用 `npx --yes wrangler@4 …` 现取现用，devDeps 只剩 eslint + vitest。

## 部署

五分钟，详见 [`docs/deploy.md`](docs/deploy.md)。核心三步：

```bash
npx wrangler login
npx wrangler kv namespace create SCAN_KV     # 把返回的 id 填进 wrangler.jsonc 的 kv_namespaces[0].id
npx --yes wrangler@4 deploy
```

部署完直接开 `https://<你的 worker 域名>/` 就能用。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `MAX_PER_DAY` | `20` | 每位车主每天最多被通知几次 |
| `NO_LOCATION_DELAY_MS` | `30000` | 请求方不给定位时的静默期 |
| `REQUESTER_COOLDOWN_MS` | `300000` | 同一 IP 对同一车主的冷却时间 |
| `MAX_PER_HOUR_PER_IP` | `20` | 同一 IP 每小时发送上限（防跨车主扫射）|
| `MAX_REGISTER_PER_HOUR_PER_IP` | `5` | 同一 IP 每小时注册次数上限（注册是写接口）|
| `MAX_SCAN_PER_HOUR_PER_IP` | `120` | 读接口（扫码 / 状态 / 历史 / 二维码）每 isolate 每小时上限 |
| `TIMEZONE_OFFSET_HOURS` | `8` | 日 / 小时额度的时区偏移（默认 UTC+8，零点在北京时间重置）|
| `NOTIF_TTL_SECONDS` | `604800` | 通知记录存活时间（下限 60 秒）|
| `CONFIRM_TTL_SECONDS` | `86400` | 确认/拒绝后的记录存活时间 |
| `OUTBOUND_TIMEOUT_MS` | `8000` | 出站推送超时 |
| `MAX_PLATES` | `5` | 单个车主最多绑几个车牌 |
| `BARK_BASE_URL` | `https://api.day.app` | 自建 Bark 服务器地址 |
| `CONFIRM_BASE_URL` | 空 | 确认链接前缀；留空用请求自身 origin（同源部署不必配）|
| `AMAP_KEY` | 空 | 高德逆地理编码（可选，不填就显示经纬度）|
| `ALLOWED_ORIGINS` | 空 | 跨域白名单，逗号分隔；留空 = 只允许同源 |
| `ALLOWED_COUNTRIES` | `CN,HK,MO` | 地域门禁白名单（`CF-IPCountry`；配合港车北上 / 澳车北上，不含台湾）|
| `GEO_GATE` | `on` | 置 `off` 关闭地域门禁（本地调试用）|

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 探活（不受地域门禁影响）→ `{ok, version, time}` |
| POST | `/api/register` | `{name, bark_key?, webhook_url?, license_plates[]}` → `{token, scan_id, channels}` |
| GET | `/api/scan/{scanId}` | 扫码页用 → `{valid, scan_id, owner_name}`（**不含 token、不含车牌**）|
| GET | `/api/qr/{token}` | 车主二维码页用 → `{token, name, license_plates, channels}` |
| POST | `/api/notify` | `{scan_id \| token, scenario, message, urgency?, car_plate?, user_lat?, user_lon?}`，或 `{pending_id}` 释放延迟通知 |
| GET | `/api/status/{id}` | 纯读状态（**不发推送**）；延迟中带 `remaining_seconds` |
| GET | `/api/status/key/{key}` | 确认页用（confirm key 本身是凭据）|
| POST | `/api/confirm/{key}` · `/api/reject/{key}` | 车主确认 / 拒绝，幂等 |
| GET | `/api/history/{token}` | 车主通知历史（最多 50 条，不含坐标）|
| GET | `/api/owner/{token}` | 车主自助管理：读自己的配置（称呼 / Bark / Webhook / 车牌 / scan_id）|
| POST | `/api/owner/{token}` | 局部更新配置（换 Bark Key 会同步换索引；新 Key 不能是别人的）|
| POST | `/api/owner/{token}/delete` | 删除我的数据（必须 `{"confirm": true}`；同时清掉二维码与通知记录）|
| GET | `/s/c?k={key}` | 短链 → 302 到 `/confirm?key=…` |

场景白名单：`小区` `商场` `路边` `停车场出口` `地下车库` `医院/学校` `景区` `加油站` `其他`
紧急度：`critical` / `high` / `warning` / `low`（不传则按场景给默认值：停车场出口、医院/学校 = critical；路边、加油站 = high；其余 low）。

## KV 结构

| key | 值 | TTL |
|---|---|---|
| `owner:{token}` | 车主 JSON（`name` / `bark_key` / `webhook_url` / `license_plates` / `created_at`）| 无 |
| `owner_bark:{barkKey}` | token | 无 |
| `scan:{scanId}` | `{scan_id, owner_token, active, created_at}` | 无 |
| `notif:{id}` | 通知 JSON（状态机 + 投递结果）| 默认 7 天 |
| `notif_key:{confirmKey}` | 通知 id | 默认 7 天 |
| `rl:ip:{ip}` | IP 限流记录 JSON：`{h: 小时桶, n: 本小时次数, cd: {token: 冷却截止毫秒}}` | 2 小时 |
| `rl:reg:{ip}:{hour}` | 该 IP 本小时注册次数 | 2 小时 |
| `history:{token}` | 最近 50 条通知摘要 | 无 |

> 车牌**不建索引**（没有 `owner_plate:`）：那条「防重复注册」的规则已经取消，索引只写不读。
>
> 车主「当天已送达次数」不单独存键：直接数 `history:<token>` 里当天 `success=1` 的条数
> （每次投递本来就会写 history）。副作用是历史只留 50 条 ⇒ 日额度实际以 50 为上限。
>
> 一次带定位的通知 = **4 次 KV 写**（`notif` / `notif_key` / `history` / `rl:ip`）：
> 小时计数和「对每位车主的冷却」合在同一个 `rl:ip` 里。免费额度 1000 写/天 ⇒ 约 250 次/天。

> ⚠️ Cloudflare KV 最终一致、没有原子自增，所以限流是**软限流**：极端并发下可能多放过一两条。
> 要硬限流得上 Durable Objects（每月最低 $5，破坏「零成本」定位），本项目明确不做。

## 统计（可选，不占 KV 写额度）

`wrangler.jsonc` 里已经绑了 Analytics Engine：`STATS` → dataset `movecar_stats`。
本地 `wrangler dev` 没有真实 dataset，`statsEvent()` 会静默跳过（业务不受影响）。

写入的点（`src/lib/stats.js`）：

| 字段 | 内容 |
|---|---|
| `blobs[0]` | 事件：`register` / `notify_ok` / `notify_fail` / `nudge_ok` / `nudge_fail` / `confirm` / `reject` |
| `blobs[1]` | 场景（`小区` / `路边` …），没有为空串 |
| `blobs[2]` | 原因码（`timeout` / `http_500` / `no_channel`）或渠道（`bark` / `bark+webhook`） |
| `doubles[0]` | `1`（方便 `SUM(double1)` 计数） |
| `indexes[0]` | 事件名（按事件过滤走索引） |

查法（Workers Analytics Engine 的 SQL API，`POST /accounts/<id>/analytics_engine/sql`）：

```sql
-- 每天的通知量与成功率
SELECT toStartOfDay(timestamp) AS day, blob1 AS event, SUM(double1) AS n
FROM movecar_stats
WHERE timestamp > NOW() - INTERVAL '7' DAY
GROUP BY day, event ORDER BY day DESC;

-- 失败原因分布
SELECT blob3 AS reason, SUM(double1) AS n FROM movecar_stats
WHERE blob1 = 'notify_fail' AND timestamp > NOW() - INTERVAL '7' DAY
GROUP BY reason ORDER BY n DESC;

-- 确认率（confirm / (confirm + reject)）
SELECT SUM(if(blob1 = 'confirm', double1, 0)) / SUM(if(blob1 IN ('confirm','reject'), double1, 0)) AS confirm_rate
FROM movecar_stats WHERE timestamp > NOW() - INTERVAL '7' DAY;
```

免费额度：每天 10 万数据点写入、1 万次查询；数据保留 90 天（目前不计费）。

## 静态资源缓存策略

`public/_headers` 分两档：

- `/vendor/*` → `public, max-age=31536000, immutable`（第三方库内容不变，换版本才换文件）
- `*.js` / `*.css` / `*.html` / `/` → `public, max-age=0, must-revalidate`
  （自己的资源没有指纹，不能长缓存；Assets 自带 ETag，304 很便宜 —— 宁可多一次 304，
  也不能发版后让用户拿到旧代码）

## 通知状态机

```
（有定位）                    ┌─> pending ──> confirmed
  notify ──> deliver ────────┤           └─> rejected
                              └─> failed（渠道全失败，不占车主当天额度）

（无定位）
  notify ──> waiting_confirmation ──(POST pending_id 且已过静默期)──> pending ──> …
                        └─(静默期内提前释放)─> 429
```

## 隐私

- 不收集手机号、不需要账号；扫码的人看不到车主的车牌和推送地址。
- 通知记录默认 7 天过期，确认/拒绝后 24 小时；历史最多 50 条且不含坐标。
- IP 只用于限流，键 2 小时自然过期。
- 页面级说明见 [`public/privacy.html`](public/privacy.html)。

## 目录结构

```
src/
  app.js            路由表 + 地域门禁 + 依赖注入（KV / fetch / 时钟）
  index.js          Worker 入口（未捕获异常统一 500，不吐栈）
  handlers/         register · notify · status · confirm · history · scan · owner
  lib/              config · kvstore · validate · ratelimit · channels · geocode · ids · http · stats · memlimit
public/             静态页（index/register/confirm/qr/print/manage/privacy）+ common.js + i18n.js + style.css + vendor/qrcode.min.js
tests/              170 条单测（内存 KV + 假 fetch）
public/i18n.js      简体 / 繁體 / English 字典 + 文本节点替换（?lang= / localStorage / navigator）
scripts/e2e-smoke.mjs  端到端冒烟（真 wrangler dev + 本地假 Bark，CI 跑，不发外网）
docs/               部署手册（deploy.md）
THIRD-PARTY-LICENSES.md  随前端分发的第三方代码许可（qrcode 1.5.1, MIT）
```

## 路线图

按价值排序：

1. ~~**车主自助管理**~~ ✅ 已做（`public/manage.html` + `/api/owner/{token}`：改称呼 / 换 Bark Key / 换 Webhook / 增删车牌 / **删除我的数据**）；**静音时段还没做**（要产品决定：挪车是紧急场景，静音可能挡掉真被堵的人）
2. ~~**拒绝后的二次触达**~~ ✅ 已做（车主拒绝后扫码者可「再提醒一次」，标题带「再次提醒」，每条通知只允许一次且吃 IP 冷却）
3. ~~**轻量统计**~~ ✅ 已做（`src/lib/stats.js` 写 Analytics Engine：`register / notify_ok / notify_fail / nudge_ok / nudge_fail / confirm / reject`，不占 KV 写额度）
4. ~~**失败原因可见**~~ ✅ 已做（`/api/status` 回 `delivery.reasons` 原因码 + 前端翻成人话）
5. ~~**繁体 / 英文**~~ ✅ 已做（`public/i18n.js`：简体 / 繁體 / English，覆盖 register + confirm 页）
6. ~~**可访问性**~~ ✅ 已做（label for / role=status 的 live region / 可见焦点环 / 视图切换后聚焦）
7. ~~**打印页扩展**~~ ✅ 已做（配色加到 6 档；底纹 细点阵/斜线；圆点码风格 + 中心小车图标，两者自动升到 H 级纠错并给提示；二维码四周 1.2mm 白边护住静区）

## 授权

[MIT](LICENSE) © yy-niuma
