# MoveCar · 扫码挪车

[![CI](https://github.com/yy-niuma/movecar/actions/workflows/ci.yml/badge.svg)](https://github.com/yy-niuma/movecar/actions/workflows/ci.yml)
[![tests](https://img.shields.io/badge/tests-190%20passed-brightgreen)](tests/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

扫车窗上的二维码，就能通知车主挪车。**零服务器、零成本、零账号** —— 不收集手机号，
全部跑在 Cloudflare Workers + KV 免费额度内。

- 车主侧：填称呼 + 车牌 + 推送方式（Bark / 任意 https Webhook）就拿到自己的二维码，可打印成车窗小卡
- 扫码侧：不用注册，看不到车主车牌、拿不到任何 token；可不给定位（30 秒静默期）
- 夜里不吵人：车主可设免打扰时段，期间默认不推，但急事能一键穿透（不做硬静音）

## 文档

| 想了解 | 看 |
|---|---|
| 全部功能细节（自助管理 / 免打扰 / 打印页 / 多语言 / 限流 / 缓存策略）| [`docs/features.md`](docs/features.md) |
| API、通知状态机、KV 结构、额度与写次数 | [`docs/api.md`](docs/api.md) |
| 环境变量与绑定清单 | [`docs/config.md`](docs/config.md) |
| 事件统计（Analytics Engine）与查询 SQL | [`docs/stats.md`](docs/stats.md) |
| 部署五步、部署后验证、回滚升级 | [`docs/deploy.md`](docs/deploy.md) |
| 路线图（八项已完成）+ 明确不做的事 | [`docs/roadmap.md`](docs/roadmap.md) |
| 逐次改动 | [`CHANGELOG.md`](CHANGELOG.md) |
| 随前端分发的第三方代码许可 | [`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md) |

## 快速开始（本地）

```bash
git clone https://github.com/yy-niuma/movecar.git && cd movecar
npm ci
npm test                                       # 190 条单测，4 秒，不发外网
npm run lint
npx --yes wrangler@4 dev --var GEO_GATE:off     # 本地起 workerd；关掉地域门禁
```

> `wrangler` 刻意不进 devDependencies（它的可选依赖会让 `npm ci` 判锁文件不同步），
> `dev` / `deploy` / `deploy:dry` 都走 `npx --yes wrangler@4`，devDeps 只有 eslint + vitest。

## 部署

```bash
npx wrangler login
npx wrangler kv namespace create SCAN_KV     # 把返回的 id 填进 wrangler.jsonc 的 kv_namespaces[0].id
npx --yes wrangler@4 deploy
```

部署完开 `https://<你的 worker 域名>/` 就能用。完整流程（可选环境变量、部署后五个验证、
本地假 Bark 全链路自测、回滚与升级）见 [`docs/deploy.md`](docs/deploy.md)。

## 技术栈与工程化

| 项 | 现状 |
|---|---|
| 后端 | 单 Worker（ES module）+ Workers Static Assets，前端同源，无需配 API 域名 |
| 存储 | Cloudflare KV（绑定名 `SCAN_KV`）；一次带定位的通知 = 4 次 KV 写 |
| 推送 | Bark（iOS）+ 任意 https Webhook（ntfy / 自建机器人 / 企业微信机器人 …）|
| 测试 | Vitest，内存 KV + 假 fetch，不发外网、不装 workerd；190 条 4 秒跑完；覆盖率门槛 lines/statements/functions ≥ 95%、branches ≥ 85%（只统计 `src/`）|
| 端到端 | `scripts/e2e-smoke.mjs` 真起 `wrangler dev`（workerd）+ 本地假 Bark，16 项，CI 里有独立 `e2e` job |

## 目录结构

```
src/
  app.js            路由表 + 地域门禁 + 依赖注入（KV / fetch / 时钟）
  index.js          Worker 入口（未捕获异常统一 500，不吐栈）
  handlers/         register · notify · status · confirm · history · scan · owner
  lib/              config · kvstore · validate · mute · ratelimit · channels · geocode · ids · http · stats · memlimit
public/             静态页 index/register/confirm/qr/print/manage/privacy + app.js · common.js · i18n.js · style.css · vendor/
tests/              190 条单测（内存 KV + 假 fetch）
scripts/            e2e-smoke.mjs（端到端冒烟）
docs/               features · api · config · stats · deploy · roadmap
```

## 隐私

不收集手机号、不需要账号；扫码的人看不到车主的车牌和推送地址；通知记录默认 7 天过期，
确认/拒绝后 24 小时；历史最多 50 条且不含坐标；IP 只用于限流、键 2 小时自然过期。
页面级说明见 [`public/privacy.html`](public/privacy.html)。

## 授权

[MIT](LICENSE) © yy-niuma
