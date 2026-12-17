# 事件统计（可选，不占 KV 写额度）

`wrangler.jsonc` 里已经绑了 Analytics Engine：`STATS` → dataset `movecar_stats`。
本地 `wrangler dev` 没有真实 dataset，`statsEvent()` 会静默跳过（业务不受影响、写失败也不抛）。

为什么不用 KV 计数：KV 免费额度 1000 写/天，一个计数键就是一次写，统计比业务还费额度。

## 写入的点（`src/lib/stats.js`）

| 字段 | 内容 |
|---|---|
| `blobs[0]` | 事件：`register` / `notify_ok` / `notify_fail` / `notify_muted` / `nudge_ok` / `nudge_fail` / `confirm` / `reject` |
| `blobs[1]` | 场景（`小区` / `路边` …），没有为空串 |
| `blobs[2]` | 原因码（`timeout` / `http_500` / `no_channel` / `mute_window`）或渠道（`bark` / `bark+webhook`） |
| `doubles[0]` | `1`（方便 `SUM(double1)` 计数） |
| `indexes[0]` | 事件名（按事件过滤走索引） |

`STATS_EVENTS` 是白名单常量，新增事件要同步（`tests/stats.test.js` 钉着）。

## 查法

Workers Analytics Engine 的 SQL API：`POST /accounts/<id>/analytics_engine/sql`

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
