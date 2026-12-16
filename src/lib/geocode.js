/**
 * 高德逆地理编码：坐标 → 文字地址。没有 key / 失败一律降级为原始坐标。
 *
 * 坐标级缓存（每 isolate 内存，24 小时）：同一个车位反复被扫时不该反复打高德
 * （免费 key 有 QPS 上限）。坐标四舍五入到 4 位小数（约 10m）再当 key。
 */
const CACHE_TTL_MS = 24 * 3600 * 1000;
const CACHE_MAX = 500;
const cache = new Map(); // `lat,lon` → { at, address }

/** 测试用：清空坐标缓存。 */
export function resetGeocodeCache() {
  cache.clear();
}

function cacheKey(lat, lon) {
  return `${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`;
}

export async function reverseGeocode(lat, lon, cfg, fetchImpl = fetch, nowMs = Date.now()) {
  if (!cfg.amapKey || !lat || !lon) return null;

  const key = cacheKey(lat, lon);
  const hit = cache.get(key);
  if (hit && nowMs - hit.at < CACHE_TTL_MS) return hit.address;

  const url =
    `https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(cfg.amapKey)}` +
    `&location=${lon},${lat}&extensions=base`;
  try {
    const resp = await fetchImpl(url, { signal: AbortSignal.timeout(cfg.outboundTimeoutMs) });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (data?.status === '1' && data?.regeocode?.formatted_address) {
      const address = String(data.regeocode.formatted_address);
      if (cache.size > CACHE_MAX) cache.clear();
      cache.set(key, { at: nowMs, address });
      return address;
    }
  } catch {
    /* 降级 */
  }
  return null;
}

/** 拼出推送里的位置文案。 */
export async function locationLine(lat, lon, cfg, fetchImpl = fetch, nowMs = Date.now()) {
  if (!lat || !lon) return '';
  const address = await reverseGeocode(lat, lon, cfg, fetchImpl, nowMs);
  return address ? `位置：${address}\n` : `位置：${lat},${lon}\n`;
}
