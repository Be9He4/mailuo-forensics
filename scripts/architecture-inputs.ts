// Keep source provenance in verification receipts when an implementation spans several files.
import { readdirSync } from 'node:fs';

const handlers = 'packages/application/src/handlers';
const adapters = 'packages/adapters/src';
export const applicationInputs = [
  'packages/application/src/index.ts',
  'packages/application/src/composition.ts',
  ...readdirSync(handlers)
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => handlers + '/' + name),
];
export const nativeEvidenceInputs = readdirSync(adapters)
  .filter((name) => /^native-evidence(?:-[\w-]+)?\.ts$/.test(name))
  .sort()
  .map((name) => adapters + '/' + name);
