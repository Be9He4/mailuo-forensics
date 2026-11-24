import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'node:path';

export default defineConfig({
  root: 'apps/desktop',
  base: './',
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    strictPort: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4318',
        headers: { 'x-mailuo-token': process.env.MAILUO_DEV_TOKEN ?? '' },
      },
    },
  },
  resolve: {
    dedupe: ['vue'],
    alias: { '@contracts': resolve('packages/contracts/src/index.ts') },
  },
  build: {
    outDir: resolve('dist/renderer'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        app: resolve('apps/desktop/index.html'),
        rich: resolve('apps/desktop/rich-preview.html'),
      },
    },
  },
});
