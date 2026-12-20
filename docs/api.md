# API 与数据结构

## 接口一览

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 探活（不受地域门禁影响）→ `{ok, version, time}` |
| POST | `/api/register` | `{name, bark_key?, webhook_url?, license_plates[], mute_enabled?, mute_start?, mute_end?}` → `{token, scan_id, channels}` |
| GET | `/api/scan/{scanId}` | 扫码页用 → `{valid, scan_id, owner_name}`（**不含 token、不含车牌**）|
| GET | `/api/qr/{token}` | 车主二维码页用 → `{token, name, license_plates, channels}` |
| POST | `/api/notify` | `{scan_id \| token, scenario, message, urgency?, car_plate?, user_lat?, user_lon?, preempt?}`，或 `{pending_id}` 释放延迟通知 |
| GET | `/api/status/{id}` | 纯读状态（**不发推送**）；延迟中带 `remaining_seconds` |
| GET | `/api/status/key/{key}` | 确认页用（confirm key 本身是凭据）→ `{status, scenario, message, submitted_at, car_plate, urgency, requester_lat, requester_lon}` |
| POST | `/api/confirm/{key}` · `/api/reject/{key}` | 车主确认 / 拒绝，幂等 |
| GET | `/api/history/{token}` | 车主通知历史（最多 50 条，不含坐标）→ `[{id, scenario, message, pushed_at, success, status}]`；确认 / 拒绝会把对应条目的 `status` 写回 |
| GET | `/api/owner/{token}` | 车主自助管理：读自己的配置（称呼 / Bark / Webhook / 车牌 / `mute` / scan_id）|
| POST | `/api/owner/{token}` | 局部更新配置（换 Bark Key 会同步换索引；新 Key 不能是别人的；`mute_enabled` / `mute_start` / `mute_end` 设夜间免打扰，未传字段沿用原值）|
| POST | `/api/notice/{pendingId}` | 扫码者的状态回传：`{kind:"arrived"}` → 给车主补一条「对方已经到车边了」推送（每条通知只一次、不写 history、不占额度）；`{kind:"resolved"}` → 状态与历史行写 `resolved`（不外呼）。凭据就是 `pendingId` |
| POST | `/api/owner/{token}/test` | **渠道自检**：给车主自己发一条测试推送 → `{ok, results:[{type, ok, error?}], message}`；不写 history、不占当天额度，只吃 `MAX_TEST_PUSH_PER_HOUR_PER_IP` |
| POST | `/api/owner/{token}/delete` | 删除我的数据（必须 `{"confirm": true}`；同时清掉二维码与通知记录）|
| GET | `/s/c?k={key}` | 短链 → 302 到 `/confirm?key=…` |

### `POST /api/notify` 的特殊返回

**夜间免打扰命中**（`200`，不推送、不写 history、不记 IP 冷却）：

```json
{
  "success": false,
  "muted": true,
  "can_preempt": true,
  "mute_start": "23:00",
  "mute_end": "07:00",
  "mute_until": "2026-12-17T23:00:00.000Z",
  "message": "车主已开启夜间免打扰（23:00–07:00），本次没有推送。如果确实急着挪车，请点「仍然立即通知」。"
}
```

带 `preempt: true` 重发即穿透（推送标题变 `🌙⚠️ …（越过免打扰）`，通知记录留 `preempt: true`）。
若这次也没带定位，`preempt` 会随 `waiting_confirmation` 记录一起存下来，静默期结束时只需 POST `{pending_id}`。
详见 [`features.md`](features.md#夜间免打扰静音时段)。

**无定位**时先回 `{pending_id, status: "waiting_confirmation", remaining_seconds}`，静默期后再 POST `{pending_id}` 才真正投递。

**有定位**时同步投递，回 `{success, pending_id, message}`（`message` 是「推送成功」或「推送失败，请稍后重试」；
失败原因码看 `GET /api/status/{id}` 的 `delivery.reasons`：`timeout` / `http_XXX` / `no_channel` / `failed`）。

### 场景与紧急度

场景白名单：`小区` `商场` `路边` `停车场出口` `地下车库` `医院/学校` `景区` `加油站` `其他`。

紧急度：`critical` / `high` / `warning` / `low`（`sound` 分别是 `alarm` / `anticipate` / `bell` / `static`）。
不传则按场景给默认值：停车场出口、医院/学校 = `critical`；路边、加油站 = `high`；其余 `low`。

推送标题也带档次：`critical` → `🔴紧急 `、`high` → `🟠重要 `、`warning` → `🔵轻微 `（`low` = 场景默认档，不加徽标）。
完整形态：`🌙⚠️ `（仅穿透免打扰时）+ 徽标 + `🔔 场景` + `（再次提醒）` + `（越过免打扰）`。

## 通知状态机

```
（有定位）                    ┌─> pending ──> confirmed
  notify ──> deliver ────────┤           └─> rejected
                              └─> failed（渠道全失败，不占车主当天额度）

（无定位）
  notify ──> waiting_confirmation ──(POST pending_id 且已过静默期)──> pending ──> …
                        └─(静默期内提前释放)─> 429
```

## KV 结构（绑定名 `SCAN_KV`）

| key | 值 | TTL |
|---|---|---|
| `owner:{token}` | 车主 JSON（`name` / `bark_key` / `webhook_url` / `license_plates` / `mute_enabled` / `mute_start` / `mute_end` / `created_at`）| 无 |
| `owner_bark:{barkKey}` | token | 无 |
| `scan:{scanId}` | `{scan_id, owner_token, active, created_at}` | 无 |
| `notif:{id}` | 通知 JSON（状态机 + 投递结果）| 默认 7 天 |
| `notif_key:{confirmKey}` | 通知 id | 默认 7 天 |
| `rl:ip:{ip}` | IP 限流记录 JSON：`{h: 小时桶, n: 本小时次数, cd: {token: 冷却截止毫秒}}` | 2 小时 |
| `rl:reg:{ip}:{hour}` | 该 IP 本小时注册次数 | 2 小时 |
| `rl:test:{ip}:{hour}` | 该 IP 本小时「测试推送」次数 | 2 小时 |
| `history:{token}` | 最近 50 条通知摘要 | 无 |

## 额度与写次数

- 车牌**不建索引**（没有 `owner_plate:`）：那条「防重复注册」的规则已经取消，索引只写不读。
- 车主「当天已送达次数」不单独存键：直接数 `history:<token>` 里当天 `success=1` 的条数
  （每次投递本来就会写 history）。副作用是历史只留 50 条 ⇒ 日额度实际以 50 为上限。
- 一次带定位的通知 = **4 次 KV 写**（`notif` / `notif_key` / `history` / `rl:ip`）：
  小时计数和「对每位车主的冷却」合在同一个 `rl:ip` 里。免费额度 1000 写/天 ⇒ 约 250 次/天。
- 「我到车边了」= **1 次 notif 写 + 1 次外呼**（每条通知最多一次，再点只回 `already: true`）；
  「已经挪走了」= **1 次 notif 写 + 1 次 history 写，0 次外呼**。
- 测试推送 = **0 次通知写 + 1 次桶计数**（`rl:test:{ip}:{hour}`）：只外呼，不写 `notif` / `history`，
  所以自己测 10 次也不会把车主当天 20 次额度用掉。
- 车主确认 / 拒绝 = **2 次 KV 写**（`notif` 状态 + `history` 里那条的状态写回）。
  历史行是推送那一刻的快照，不写回的话管理页列表会永远显示「待确认」。
- ⚠️ Cloudflare KV 最终一致、没有原子自增，所以限流是**软限流**：极端并发下可能多放过一两条。
  要硬限流得上 Durable Objects（每月最低 $5，破坏「零成本」定位），本项目明确不做。
