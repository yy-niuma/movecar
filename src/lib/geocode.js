/** 高德逆地理编码：坐标 → 文字地址。没有 key / 失败一律降级为原始坐标。 */

export async function reverseGeocode(lat, lon, cfg, fetchImpl = fetch) {
  if (!cfg.amapKey || !lat || !lon) return null;
  const url =
    `https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(cfg.amapKey)}` +
    `&location=${lon},${lat}&extensions=base`;
  try {
    const resp = await fetchImpl(url, { signal: AbortSignal.timeout(cfg.outboundTimeoutMs) });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (data?.status === '1' && data?.regeocode?.formatted_address) {
      return String(data.regeocode.formatted_address);
    }
  } catch {
    /* 降级 */
  }
  return null;
}

/** 拼出推送里的位置文案。 */
export async function locationLine(lat, lon, cfg, fetchImpl = fetch) {
  if (!lat || !lon) return '';
  const address = await reverseGeocode(lat, lon, cfg, fetchImpl);
  return address ? `位置：${address}\n` : `位置：${lat},${lon}\n`;
}
