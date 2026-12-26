import swc from 'unplugin-swc';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// NestJS 依赖注入要装饰器元数据，esbuild 不生成，所以测试用 swc 编译。
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  resolve: {
    alias: {
      '@ab/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
    },
  },
  test: { include: ['test/**/*.test.ts', 'src/**/*.test.ts'] },
});
