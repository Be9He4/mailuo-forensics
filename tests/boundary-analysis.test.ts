import { expect, it } from 'vitest';
import { analyze } from '../scripts/boundary-analysis';
it('detects cycles through public re-exports and dynamic imports', () => {
  expect(
    analyze(
      new Map([
        ['packages/modules/a/index.ts', "export * from '@modules/b'"],
        ['packages/modules/b/index.ts', "const a = import('../a')"],
      ]),
    ),
  ).toEqual(['module cycle: a -> b -> a']);
});
it.each(['../../b/src/internal', '@modules/b/src/internal'])(
  'rejects internal dynamic import: %s',
  (spec) => {
    expect(
      analyze(new Map([['packages/modules/a/src/service.ts', `import('${spec}')`]]))[0],
    ).toContain('internal module import');
  },
);
it('rejects a reverse contract re-export', () => {
  expect(
    analyze(
      new Map([['packages/contracts/src/index.ts', "export type { X } from '@domain/types'"]]),
    )[0],
  ).toContain('forbidden dependency');
});
it('resolves custom aliases and rejects unresolvable dynamic edges', () => {
  const source = "export * from '@private/thing'; import(variable)";
  const errors = analyze(new Map([['packages/modules/a/src/file.ts', source]]), {
    '@private/*': ['packages/modules/b/src/*'],
  });
  expect(errors).toHaveLength(2);
  expect(errors.join('\n')).toMatch(/internal module import[\s\S]*dynamic import/);
});

it('requires adapter imports, including type-only and relative imports, to use module entries', () => {
  const errors = analyze(
    new Map([
      [
        'packages/adapters/src/job.ts',
        `
    import type { Port } from '@modules/response/src/approval';
    export * from '../../modules/investigation/src/correlation';
    import('@modules/investigation');
    import type { PublicPort } from '../../modules/response/index';
  `,
      ],
    ]),
  );
  expect(errors).toEqual([
    'packages/adapters/src/job.ts: internal module import @modules/response/src/approval',
    'packages/adapters/src/job.ts: internal module import ../../modules/investigation/src/correlation',
  ]);
});
