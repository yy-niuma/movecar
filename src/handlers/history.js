import { json } from '../lib/http.js';

/** GET /api/history/{token} —— 车主自己的通知历史（最多 50 条）。 */
export async function handleHistory(ctx, token) {
  const owner = await ctx.store.getOwner(token);
  if (!owner) return json({ detail: '车主不存在' }, 404, ctx);
  const rows = await ctx.store.getHistory(token);
  return json(
    rows.map((r) => ({
      id: r.id,
      scenario: r.scenario,
      message: r.message,
      pushed_at: r.pushed_at,
      success: r.success,
      status: r.status,
    })),
    200,
    ctx,
  );
}
