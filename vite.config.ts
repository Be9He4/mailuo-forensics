import { defineConfig, normalizePath } from 'vite';
import { createRequire } from 'node:module';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'node:path';

import { richAssetsProfile, omittedExtensions } from './scripts/rich-assets-profile.ts';
const profile = richAssetsProfile();
export default defineConfig({
  root: 'apps/desktop',
  define: { __OMITTED_RICH_EXTENSIONS__: JSON.stringify(omittedExtensions(profile)) },
  base: './',
  plugins: [
    vue(),
    {
      name: 'offline-ui-font',
      transformIndexHtml(_html, context) {
        if (!context.filename.endsWith('index.html')) return [];
        const href = context.server
          ? '/@fs/' +
            normalizePath(
              createRequire(import.meta.resolve('@file-viewer/preset-standard')).resolve(
                '@file-viewer/assets-standard/viewer/vendor/pdf/fonts/noto-sans-sc.css',
              ),
            )
          : './file-viewer/vendor/pdf/fonts/noto-sans-sc.css';
        return [
          {
            tag: 'link',
            attrs: { rel: 'stylesheet', href },
            injectTo: 'head',
          },
        ];
      },
    },
  ],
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
    alias: {
      '@rich-profile': resolve('apps/desktop/rich/' + profile + '.ts'),
      '@contracts': resolve('packages/contracts/src/index.ts'),
    },
  },
  build: {
    outDir: resolve('dist/renderer'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        assetFileNames: (asset) =>
          profile === 'full' && asset.names.includes('ppt-font-cjk.otf')
            ? 'file-viewer/vendor/ppt/ppt-font-cjk.otf'
            : 'assets/[name]-[hash][extname]',
      },
      input: {
        app: resolve('apps/desktop/index.html'),
        rich: resolve('apps/desktop/rich-preview.html'),
      },
    },
  },
});
