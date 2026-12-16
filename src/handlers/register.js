import { json, readJson } from '../lib/http.js';
import { validateRegister } from '../lib/validate.js';
import { genScanId, genToken } from '../lib/ids.js';

/**
 * POST /api/register
 *
 * 依赖 lib/kvstore.js 的 `getOwnerByPlate/setOwnerPlate` 做车牌唯一性校验 ——
 * tests/register.test.js 会断言这两个方法存在，缺了立刻红。
 */
export async function handleRegister(ctx) {
  const { request, cfg, store, nowMs } = ctx;
  const body = await readJson(request);

  const validated = validateRegister(body, cfg);
  if (!validated.ok) return json({ detail: validated.error }, 400, ctx);
  const { name, bark_key, webhook_url, plates } = validated.value;

  if (bark_key) {
    const dup = await store.getOwnerByBarkKey(bark_key);
    if (dup) return json({ detail: '该 Bark Key 已注册，请使用原有 Token' }, 400, ctx);
  }
  for (const plate of plates) {
    const dup = await store.getOwnerByPlate(plate);
    if (dup) return json({ detail: `车牌 ${plate} 已注册，请使用原有 Token` }, 400, ctx);
  }

  const token = genToken();
  const scanId = genScanId();
  const createdAt = new Date(nowMs).toISOString();

  const owner = {
    token,
    name,
    bark_key,
    webhook_url,
    license_plates: plates,
    created_at: createdAt,
    v: 2,
  };

  await store.setOwner(token, owner);
  if (bark_key) await store.setOwnerByBarkKey(bark_key, token);
  for (const plate of plates) await store.setOwnerPlate(plate, token);
  await store.setScan(scanId, { scan_id: scanId, owner_token: token, active: true, created_at: createdAt });

  const channels = [];
  if (bark_key) channels.push('bark');
  if (webhook_url) channels.push('webhook');

  return json(
    { token, name, scan_id: scanId, channels, message: '注册成功' },
    200,
    ctx,
  );
}
