import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@contracts': resolve('packages/contracts/src/index.ts'),
      '@domain': resolve('packages/domain/src'),
      '@modules': resolve('packages/modules'),
      '@adapters': resolve('packages/adapters/src'),
      '@application': resolve('packages/application/src/index.ts'),
    },
  },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 15000 },
});
