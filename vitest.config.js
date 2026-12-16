import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.js'],
    environment: 'node',
    restoreMocks: true,
    // 测试全部走注入式内存 KV + 假 fetch，不发任何外网请求。
    testTimeout: 10_000,
  },
});
