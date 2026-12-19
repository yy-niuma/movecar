/**
 * Cloudflare Worker 入口（ES module 格式）。
 *
 * 部署：wrangler deploy
 * 前端静态文件由同一 Worker 的 Assets 提供（见 wrangler.jsonc 的 assets.directory），
 * 所以前端用相对路径调 /api/*，不需要硬编码域名。
 */
import { createApp } from './app.js';

export default {
  async fetch(request, env, ctx) {
    void ctx;
    try {
      return await createApp({ env }).handle(request);
    } catch (error) {
      // 兜底：不把栈信息返回给调用方，只记日志
      console.error('[movecar] unhandled error:', error?.stack || error);
      return new Response(JSON.stringify({ detail: '服务异常，请稍后重试' }), {
        status: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
        },
      });
    }
  },
};
