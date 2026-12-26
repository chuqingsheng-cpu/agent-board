import swc from 'unplugin-swc';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// NestJS 依赖注入要装饰器元数据，esbuild 不生成，所以测试用 swc 编译。
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  resolve: {
    alias: {
      '@ab/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      'agent-board-mcp': fileURLToPath(new URL('../../packages/mcp/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    // 测试不碰本机数据目录，也不跑定时收回租约
    env: { PGLITE_DIR: 'memory', LEASE_SWEEP: 'off' },
    testTimeout: 20_000,
    // 用真 PostgreSQL 时多个测试文件共用一个库，只能串行
    fileParallelism: !process.env.TEST_DATABASE_URL,
  },
});
