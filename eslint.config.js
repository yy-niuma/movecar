import js from '@eslint/js';
import globals from 'globals';

const commonRules = {
  'no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  eqeqeq: ['error', 'always'],
  'no-var': 'error',
  'prefer-const': 'error',
};

export default [
  {
    ignores: ['node_modules/**', '.wrangler/**', '.wrangler-dry/**', 'public/vendor/**', 'coverage/**'],
  },
  js.configs.recommended,
  {
    files: ['src/**/*.js', 'tests/**/*.js', '*.config.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.serviceworker },
    },
    rules: commonRules,
  },
  {
    // 前端公共脚本：挂在 window 上给 HTML 内联脚本调用，不是模块导出，
    // 所以 no-unused-vars 必须关掉；空 catch 是有意的降级写法。
    files: ['public/**/*.js'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'script',
      globals: { ...globals.browser },
    },
    rules: { ...commonRules, 'no-unused-vars': 'off', 'no-empty': 'off' },
  },
  {
    // app.js 用 common.js 里的 describeDelivery（同页先后加载的全局函数）
    files: ['public/app.js'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'script',
      globals: { ...globals.browser, describeDelivery: 'readonly' },
    },
    rules: { ...commonRules, 'no-unused-vars': 'off', 'no-empty': 'off' },
  },
  {
    // CI 冒烟脚本跑在 Node 里（spawn wrangler dev + 本地假 Bark 服务）
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: commonRules,
  },
];
