import type { NativeReply as Reply } from '@domain/native-result';
import {
  extensionCounts,
  extractedStrings,
  flatPage,
  identification,
  locateResult,
  mactimeSummary,
  nativeUnsigned,
  type BrowseToolsRequest,
} from '@contracts';
import { z } from 'zod';
import { invariant } from '@domain/errors';
import { checkedNativeReply } from './native-reply';

export const browseCommands = {
  'files.flatList': 'files flat list',
  'files.extCounts': 'files extensions count',
  'files.emptyDirs': 'files empty-dirs list',
  'files.childCounts': 'files children count',
  'files.ancestors': 'files ancestors list',
  'files.lookup': 'files lookup',
  'files.identify': 'files identify',
  'files.strings': 'files strings list',
  'files.mactimeExport': 'files timeline export',
} as const;

export async function runBrowseTools(
  send: (command: string, args: Record<string, unknown>, timeout?: number) => Promise<unknown>,
  req: BrowseToolsRequest,
) {
  const { operation, evidenceId: _, ...args } = req;
  const command = browseCommands[operation];
  switch (req.operation) {
    case 'files.flatList': {
      const { filter, evidenceId: _, operation: __, ...page } = req;
      const { sizeGe, sizeLe, sizeMod, ...rest } = filter ?? {};
      return checkedNativeReply(
        flatPage,
        await send(
          command,
          {
            ...page,
            ...(filter
              ? {
                  filter: {
                    ...rest,
                    ...(sizeGe === undefined ? {} : { sizeGe: BigInt(sizeGe) }),
                    ...(sizeLe === undefined ? {} : { sizeLe: BigInt(sizeLe) }),
                    ...(sizeMod
                      ? {
                          sizeMod: {
                            divisor: BigInt(sizeMod.divisor),
                            remainder: BigInt(sizeMod.remainder),
                          },
                        }
                      : {}),
                  },
                }
              : {}),
          },
          180_000,
        ),
      ) satisfies Reply<typeof req.operation>;
    }
    case 'files.extCounts':
      return checkedNativeReply(
        extensionCounts,
        await send(command, args, 180_000),
      ) satisfies Reply<typeof req.operation>;
    case 'files.emptyDirs':
      return checkedNativeReply(
        z.record(z.string(), z.boolean()),
        await send(command, args),
      ) satisfies Reply<typeof req.operation>;
    case 'files.childCounts':
      return checkedNativeReply(
        z.record(z.string(), nativeUnsigned),
        await send(command, args),
      ) satisfies Reply<typeof req.operation>;
    case 'files.ancestors':
      return checkedNativeReply(
        locateResult,
        await send(command, { nodeId: req.nodeId }),
      ) satisfies Reply<typeof req.operation>;
    case 'files.lookup':
      return checkedNativeReply(locateResult, await send(command, args)) satisfies Reply<
        typeof req.operation
      >;
    case 'files.identify':
      return checkedNativeReply(identification, await send(command, args, 120_000)) satisfies Reply<
        typeof req.operation
      >;
    case 'files.strings':
      return checkedNativeReply(
        extractedStrings,
        await send(
          command,
          {
            ...args,
            offset: BigInt(req.offset),
            length: BigInt(req.length),
          },
          120_000,
        ),
      ) satisfies Reply<typeof req.operation>;
    case 'files.mactimeExport': {
      const summary = checkedNativeReply(mactimeSummary, await send(command, args, 30 * 60_000));
      invariant(!summary.cancelled, 'TASK_CANCELLED', '原生 mactime 导出已取消');
      return summary satisfies Reply<typeof req.operation>;
    }
  }
}
