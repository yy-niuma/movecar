# 部署手册（movecar）

## 0. 前置

```bash
git clone https://github.com/yy-niuma/movecar.git
cd movecar
npm ci
```

- 有 Cloudflare 账号（免费额度足够本项目）
- Node 22+
- 登录 wrangler：`npx wrangler login`（**或**设 `CLOUDFLARE_API_TOKEN`，
  token 需要 `Workers Scripts:Edit` + `Workers KV Storage:Edit`）

## 1. 建 KV 命名空间

```bash
npx wrangler kv namespace create SCAN_KV
# 输出里会有 id = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
```

把 id 填进 `wrangler.jsonc`：

```jsonc
"kv_namespaces": [{ "binding": "SCAN_KV", "id": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" }]
```

（已有命名空间用 `npx wrangler kv namespace list` 查 id。）

## 2. 可选的环境变量

`wrangler.jsonc` 的 `vars` 里已有默认值；敏感项用 secret：

```bash
npx wrangler secret put AMAP_KEY         # 可选：高德逆地理编码
npx wrangler secret put BARK_BASE_URL    # 可选：自建 Bark 服务器
npx wrangler secret put CONFIRM_BASE_URL # 可选：留空则用请求自身 origin
npx wrangler secret put ALLOWED_ORIGINS  # 可选：跨域白名单，逗号分隔
```

各变量含义见 [`config.md`](config.md)。

## 3. 部署

```bash
npx --yes wrangler@4 deploy
```

输出会列出 `env.SCAN_KV` 绑定的 KV id、vars 列表、上传的静态文件数（`wrangler deploy --dry-run` 实测 16 个）。
静态资源与 API 在同一个 Worker 上，**不需要**再用 Pages，也不用改前端域名。

自定义域名（可选）：Workers → 你的 worker → Settings → Domains & Routes → Add Custom Domain。

## 4. 部署后验证

```bash
# 1) 探活（不受地域门禁影响）
curl -s https://<域名>/api/health
# {"ok":true,"version":"1.4.1","time":"..."}

# 2) 静态资源
curl -sI https://<域名>/ | head -1          # 200
curl -sI https://<域名>/confirm | head -1   # 200（/confirm.html 会 307 到 /confirm）

# 3) 注册一个测试车主
curl -s -X POST https://<域名>/api/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"测试","bark_key":"<你的 Bark Key>","license_plates":["粤B12345"]}'
# -> {"token":"...","scan_id":"...","channels":["bark"]}

# 4) 扫码接口（响应里不该出现 token）
curl -s https://<域名>/api/scan/<scan_id>
# -> {"valid":true,"scan_id":"...","owner_name":"测试"}

# 5) 发一条通知（带定位立即推）
curl -s -X POST https://<域名>/api/notify \
  -H 'Content-Type: application/json' \
  -d '{"scan_id":"<scan_id>","scenario":"路边","message":"测试","user_lat":22.5431,"user_lon":114.0579}'
# -> {"success":true,"pending_id":"...","message":"推送成功"}，手机上应收到 Bark
```

⚠️ 第 3-5 步在**境外 IP** 上会被地域门禁挡掉（403）。注意门禁只覆盖 `/api/*`：
境外请求 `curl -sI https://<域名>/` 仍会拿到 200（静态资源由 Assets 直接返回，不过 Worker）。要在境外做验证：
把出口国家加进 `ALLOWED_COUNTRIES`，或临时 `GEO_GATE=off`（**用完改回来**）。

## 5. 本地全链路自测（不发外网）

`npm test` 用内存 KV + 假 fetch 覆盖 208 条用例；端到端冒烟是 `node scripts/e2e-smoke.mjs`
（16 项，真起 workerd，CI 的 `check` / `e2e` 两个 job 跑的就是这些）。本地手工复现最省事的写法：

```bash
# 起一个假 Bark 服务
python3 - <<'PY' &
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self): self.send_response(200); self.end_headers(); self.wfile.write(b'{"code":200}')
    def log_message(self, *a): pass
HTTPServer(('127.0.0.1', 8799), H).serve_forever()
PY

npx --yes wrangler@4 dev --port 8790 \
  --var BARK_BASE_URL:http://127.0.0.1:8799 \
  --var GEO_GATE:off
```

（`wrangler dev` 的 KV 是本地模拟的，落在 `.wrangler/state`，不会碰线上数据。）

## 6. 回滚与升级

- 重新 `npx --yes wrangler@4 deploy` 就是升级；KV 结构向后兼容，不用改数据。
- 回滚到上一个版本：`npx --yes wrangler@4 rollback`。
- 清掉某位车主的数据：删 KV 里 `owner:<token>`、`owner_bark:<key>`、
  `scan:<scanId>`、`history:<token>`；通知记录会按 TTL 自然过期。
