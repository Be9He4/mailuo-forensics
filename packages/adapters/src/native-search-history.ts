import type { NativeReply as Reply } from '@domain/native-result';
import { z } from 'zod';
import { nativeCsvResult, nativeSearchHistoryRow, type NativeExportRequest } from '@contracts';
import { invariant } from '@domain/errors';

type SearchAction = Extract<NativeExportRequest, { operation: `searches.${string}` }>;
type Send = (
  command: string,
  args?: Record<string, unknown>,
  timeout?: number,
  force?: true,
) => Promise<unknown>;

export async function runNativeSearchHistory(send: Send, request: SearchAction, imageId: string) {
  switch (request.operation) {
    case 'searches.nativeHistory': {
      const rows = z
        .array(nativeSearchHistoryRow)
        .parse(await send('searches list', { limit: request.limit }));
      invariant(
        rows.every((row) => row.imageId === imageId),
        'SEARCH_SOURCE',
        '搜索历史不属于当前检材',
      );
      return rows satisfies Reply<typeof request.operation>;
    }
    case 'searches.delete':
      invariant(request.confirmed === true, 'CONFIRM_REQUIRED', '请确认删除原生搜索历史');
      return z
        .boolean()
        .parse(
          await send('searches delete', { searchId: request.searchId }, undefined, true),
        ) satisfies Reply<typeof request.operation>;
    case 'searches.export': {
      const { searchId, destination, keyword, distinct } = request;
      const receipt = nativeCsvResult.parse(
        await send('searches export', { searchId, destination, keyword, distinct }, 30 * 60_000),
      );
      invariant(receipt.outputPath === destination, 'OUTPUT_VERIFICATION', '原生 CSV 输出路径不符');
      return receipt satisfies Reply<typeof request.operation>;
    }
  }
}
