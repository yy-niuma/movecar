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
];
