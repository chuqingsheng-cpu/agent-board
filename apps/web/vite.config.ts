import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@ab/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // 本机开发：接口转给 pnpm dev 起的服务端
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: true } },
  },
  build: {
    // Element Plus 单独一个包，方便浏览器缓存
    rollupOptions: { output: { manualChunks: { 'element-plus': ['element-plus'] } } },
    chunkSizeWarningLimit: 1200,
  },
  test: { environment: 'jsdom', include: ['test/**/*.test.ts'] },
});
