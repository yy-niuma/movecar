# 环境变量

全部从 `env` 读，都有默认值，并且有单测钉住（`tests/config.test.js`）——
不会出现「文档写能配、代码根本不读」。

数字参数同时有**下限和上限**（`src/lib/config.js` 的 `LIMITS`）：越界一律回落默认值，
不让 `MAX_PER_DAY=999999` 这种手滑静默生效（免费 KV 写额度是 1000/天）。

| 变量 | 默认 | 说明 |
|---|---|---|
| `MAX_PER_DAY` | `20` | 每位车主每天最多被通知几次 |
| `NO_LOCATION_DELAY_MS` | `30000` | 请求方不给定位时的静默期 |
| `REQUESTER_COOLDOWN_MS` | `300000` | 同一 IP 对同一车主的冷却时间 |
| `MAX_PER_HOUR_PER_IP` | `20` | 同一 IP 每小时的扫码通知上限（防跨车主扫射）|
| `MAX_PER_HOUR_PER_OWNER` | `5` | 按**车主**的小时上限：换 IP 也拦得住（条数从 history 里数，不写计数键）|
| `MAX_REGISTER_PER_HOUR_PER_IP` | `5` | 同一 IP 每小时注册次数上限（注册是写接口）|
| `MAX_SCAN_PER_HOUR_PER_IP` | `120` | 读接口（扫码 / 状态 / 历史 / 二维码）每 isolate 每小时上限 |
| `MAX_TEST_PUSH_PER_HOUR_PER_IP` | `10` | 「发一条测试推送」的 IP 每小时上限（渠道自检；每次会外呼一次）|
| `TIMEZONE_OFFSET_HOURS` | `8` | 日 / 小时额度与静音时段按此时区切分（默认 UTC+8）|
| `NOTIF_TTL_SECONDS` | `604800` | 通知记录存活时间（下限 60 秒）|
| `CONFIRM_TTL_SECONDS` | `86400` | 确认/拒绝后的记录存活时间 |
| `OUTBOUND_TIMEOUT_MS` | `8000` | 出站推送超时 |
| `MAX_PLATES` | `5` | 单个车主最多绑几个车牌 |
| `BARK_BASE_URL` | `https://api.day.app` | 自建 Bark 服务器地址 |
| `CONFIRM_BASE_URL` | 空 | 确认链接前缀；留空用请求自身 origin（同源部署不必配）|
| `AMAP_KEY` | 空 | 高德逆地理编码（可选，不填就显示经纬度）|
| `ALLOWED_ORIGINS` | 空 | 跨域白名单，逗号分隔；留空 = 只允许同源 |
| `ALLOWED_COUNTRIES` | `CN,HK,MO` | 地域门禁白名单（看 `CF-IPCountry`；不含台湾）|
| `GEO_GATE` | `on` | 置 `off` 关闭地域门禁（本地调试用）|
| `APP_VERSION` | `1.9.0` | `/api/health` 回报的版本号（一般不用手配）|

## 按部署场景调参（都是上面这几个变量，不用改代码）

限流是**按 IP** 算的。商场 / 写字楼 / 医院 / 运营商 CGNAT 下，同一个出口 IP 后面可能是几百人，
默认值会把同楼的人连带限制住（实测：同 IP 第 6 次注册就吃到「本小时注册次数已达上限」）。按场景取值：

| 场景 | `MAX_PER_HOUR_PER_IP` | `MAX_REGISTER_PER_HOUR_PER_IP` | `REQUESTER_COOLDOWN_MS` | 说明 |
|---|---|---|---|---|
| 小区 / 只有自家几辆车（默认） | `20` | `5` | `300000` | 够用，噪声小 |
| 写字楼 / 商场 / 公共停车场（共享出口） | `60` | `20` | `60000` | 冷却从 5 分钟缩到 1 分钟，防「同楼的人互相挡」 |
| 运营商 CGNAT / 校园网出口 | `120` | `40` | `30000` | 同时把 `MAX_SCAN_PER_HOUR_PER_IP` 提到 `480`，否则读接口先被挡 |
| 自建只给自己家用 | `5` | `2` | `600000` | 更严；注册入口基本关掉 |

⚠️ 上限仍受 `LIMITS`（`src/lib/config.js`）和 KV 免费额度约束：一次带定位的通知 = 4 次 KV 写，
免费 1000 写/天 ⇒ 放太宽只是把额度烧得更快，不等于更能抗刷。要硬限流只能上 Durable Objects（本项目明确不做）。

绑定（不是环境变量，在 `wrangler.jsonc` 里）：

| 绑定 | 用途 |
|---|---|
| `SCAN_KV`（KV namespace） | 全部持久化数据，key 结构见 [`api.md`](api.md#kv-结构绑定名-scan_kv) |
| `STATS`（Analytics Engine，dataset `movecar_stats`） | 事件统计，可选；没绑就静默跳过，见 [`stats.md`](stats.md) |
