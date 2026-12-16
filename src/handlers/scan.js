import { json } from '../lib/http.js';

/**
 * GET /api/scan/{scanId} —— 扫码页用：只回答「这个码有效吗，车主怎么称呼」。
 *
 * ⚠️ 绝不能返回 owner 的 token 或车牌：任何扫码的人都能看到这个响应，
 * 拿到 token 就等于能查 /api/history/{token}。这里只回答 valid + 车主称呼，
 * 发通知时直接提交 scan_id。
 */
export async function handleScan(ctx, scanId) {
  const scan = await ctx.store.getScan(scanId);
  if (!scan || !scan.active) return json({ detail: '二维码不存在或已禁用' }, 404, ctx);
  const owner = await ctx.store.getOwner(scan.owner_token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);
  return json({ valid: true, scan_id: scan.scan_id, owner_name: owner.name || '' }, 200, ctx);
}

/**
 * GET /api/qr/{token} —— 车主自己的二维码页用（token 在车主手里）。
 * 只返回二维码页需要的字段，少给一个字段就少一个泄漏面。
 */
export async function handleQr(ctx, token) {
  const owner = await ctx.store.getOwner(token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);
  return json(
    {
      token: owner.token,
      name: owner.name,
      license_plates: owner.license_plates || [],
      channels: [owner.bark_key ? 'bark' : null, owner.webhook_url ? 'webhook' : null].filter(Boolean),
    },
    200,
    ctx,
  );
}
