/** 测试脚手架：内存 KV + 假 fetch + 可控时钟，全程不发外网请求。 */
import { createApp } from '../src/app.js';
import { MemoryKV } from '../src/lib/kvstore.js';

export const ORIGIN = 'https://car.example.com';

export function makeHarness({ env = {}, now = 1_700_000_000_000, respond } = {}) {
  const clock = { now };
  const kv = new MemoryKV(() => clock.now);
  const outbound = [];

  const fetchImpl = async (url, init = {}) => {
    outbound.push({ url: String(url), init });
    if (respond) return respond(url, init);
    return new Response(JSON.stringify({ code: 200, message: 'success' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const app = createApp({
    env: { GEO_GATE: 'off', SCAN_KV: kv, ...env },
    fetchImpl,
    now: () => clock.now,
  });

  const handle = (request) => app.handle(request);

  /** 发请求并解析 JSON。 */
  async function call(method, path, { body, headers = {}, origin = ORIGIN } = {}) {
    const init = { method, headers: { ...headers } };
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
      if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
        init.headers['Content-Type'] = 'application/json';
      }
    }
    const resp = await handle(new Request(origin + path, init));
    const text = await resp.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { resp, status: resp.status, data, headers: resp.headers };
  }

  return { kv, clock, outbound, app, handle, call, fetchImpl };
}

export function json(body, headers = {}) {
  return { body, headers: { 'Content-Type': 'application/json', ...headers } };
}

/** 一次成功的车主注册，返回 {token, scan_id}。 */
export async function registerOwner(h, overrides = {}) {
  const payload = {
    name: '张三',
    bark_key: 'testbarkkey123456',
    license_plates: ['粤B12345'],
    ...overrides,
  };
  const r = await h.call('POST', '/api/register', { body: payload });
  if (r.status !== 200) {
    throw new Error(`register failed: ${r.status} ${JSON.stringify(r.data)}`);
  }
  return { token: r.data.token, scanId: r.data.scan_id, payload, ...r.data };
}
