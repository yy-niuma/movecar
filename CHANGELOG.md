# 更新日志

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
