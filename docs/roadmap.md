# 路线图（全部已完成）

按价值排序的八项，都做完了；每项的落地细节见 [`features.md`](features.md)，逐次改动见 [`../CHANGELOG.md`](../CHANGELOG.md)。

| # | 功能 | 落地 |
|---|---|---|
| 1 | 车主自助管理 | `public/manage.html` + `/api/owner/{token}`：改称呼 / 换 Bark Key / 换 Webhook / 增删车牌 / 删除我的数据 / 夜间免打扰 |
| 2 | 拒绝后的二次触达 | 车主拒绝后扫码者「再提醒一次」，标题带「再次提醒」，每条通知只允许一次且吃 IP 冷却 |
| 3 | 轻量统计 | `src/lib/stats.js` 写 Analytics Engine（8 个事件），不占 KV 写额度 → [`stats.md`](stats.md) |
| 4 | 失败原因可见 | `/api/status` 回原因码 + 前端翻成人话 |
| 5 | 繁体 / 英文 | `public/i18n.js`（简体 / 繁體 / English）|
| 6 | 可访问性 | `label for` / `role=status` live region / 可见焦点环 / 视图切换聚焦 |
| 7 | 打印页扩展 | 6 档配色 / 底纹 / 圆点码风格 / 中心小车图标（自动升 H 级纠错）/ 300dpi PNG |
| 8 | 静音时段 | `src/lib/mute.js` + `/api/notify` 的 `preempt`：默认不推但可一键穿透，不搞硬静音 |

## 明确不做

- **Durable Objects 硬限流**：每月最低 $5，破坏「零成本」定位；KV 是软限流（极端并发下可能多放过一两条），已经写在 [`api.md`](api.md#额度与写次数)。
- **车牌硬占用 / 车牌索引**：既挡不住「占坑」，又会变成「某车牌在不在用」的探测口子。
- **手机号 / 账号体系**：隐私定位是不收集，token 即凭据。

## 下一步候选（未排期）

- manage 页全量多语言（现在只覆盖夜间免打扰那几条文案）。
- 静音时段按星期区分（现在只有每天同一段）。
