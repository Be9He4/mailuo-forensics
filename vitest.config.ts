import { defineConfig } from 'vitest/config';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Several fixtures use mkdtemp under this ignored directory, absent on a fresh checkout.
mkdirSync(resolve('.work'), { recursive: true });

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
