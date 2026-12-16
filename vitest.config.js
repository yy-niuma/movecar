import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.js'],
    environment: 'node',
    restoreMocks: true,
    // 测试全部走注入式内存 KV + 假 fetch，不发任何外网请求。
    testTimeout: 10_000,
    coverage: {
      provider: 'v8',
      // 只统计 Worker 侧代码：public/ 里的页面脚本没有 DOM 测试，算进去只会拉低数字骗自己
      include: ['src/**/*.js'],
      reporter: ['text-summary', 'text'],
      // 门槛定在现状之下一点点：掉下来就说明新代码没测，别让它无声退化
      thresholds: {
        lines: 95,
        statements: 95,
        functions: 95,
        branches: 85,
      },
    },
  },
});
