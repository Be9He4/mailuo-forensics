import type { NativeReply as Reply } from '@domain/native-result';
import {
  caseFactsWriteAck,
  fileMultiDigest,
  nativeFileTags,
  nativeOptions,
  nativeOptionsWriteAck,
  storedDigests,
  storedFileTypes,
  type CaseFactsRequest,
} from '@contracts';
import { invariant } from '@domain/errors';
import { checkedNativeReply as checked } from './native-reply';

export const caseFactsCommands = {
  'files.multiHash': 'files hash',
  'evidence.digestsList': 'images digests list',
  'evidence.digestsGet': 'images digests get',
  'evidence.digestsSave': 'images digests edit',
  'evidence.fileTypesList': 'images file-types list',
  'evidence.fileTypesGet': 'images file-types get',
  'evidence.fileTypesSave': 'images file-types edit',
  'evidence.tagsList': 'images tags list',
  'evidence.tagsGet': 'images tags get',
  'evidence.tagsEdit': 'images tags edit',
  'evidence.tagsReplace': 'images tags update',
  'cases.nativeOptionsList': 'cases options list',
  'cases.nativeOptionsSave': 'cases options edit',
} as const;

export async function runCaseFacts(
  send: (
    command: string,
    args: Record<string, unknown>,
    options?: {
      includeImage?: false;
      force?: true;
      timeout?: number;
    },
  ) => Promise<unknown>,
  request: CaseFactsRequest,
) {
  const command = caseFactsCommands[request.operation];
  const { operation: _, evidenceId: __, ...args } = request;
  switch (request.operation) {
    case 'files.multiHash': {
      const result = checked(fileMultiDigest, await send(command, args, { timeout: 30 * 60_000 }));
      for (const algo of request.algos)
        invariant(result[algo] !== null, 'ENGINE_SCHEMA', `原生回执缺少已选算法 ${algo}`);
      return result satisfies Reply<typeof request.operation>;
    }
    case 'evidence.digestsList':
    case 'evidence.digestsGet':
      return checked(storedDigests, await send(command, args)) satisfies Reply<
        typeof request.operation
      >;
    case 'evidence.fileTypesList':
    case 'evidence.fileTypesGet':
      return checked(storedFileTypes, await send(command, args)) satisfies Reply<
        typeof request.operation
      >;
    case 'evidence.tagsList':
    case 'evidence.tagsGet':
      return checked(nativeFileTags, await send(command, args)) satisfies Reply<
        typeof request.operation
      >;
    case 'cases.nativeOptionsList':
      return checked(
        nativeOptions,
        await send(command, args, { includeImage: false }),
      ) satisfies Reply<typeof request.operation>;
    case 'cases.nativeOptionsSave':
      return checked(
        nativeOptionsWriteAck,
        await send(command, args, { includeImage: false }),
      ) satisfies Reply<typeof request.operation>;
    case 'evidence.digestsSave':
    case 'evidence.fileTypesSave':
    case 'evidence.tagsEdit':
    case 'evidence.tagsReplace': {
      const result =
        request.operation === 'evidence.fileTypesSave'
          ? await send(command, {
              entries: Object.fromEntries(
                Object.entries(request.entries).map(([id, report]) => {
                  // Nested JSON arguments are handed verbatim to Serde; only
                  // reply struct fields are converted to camelCase by the CLI.
                  const { mimeType, isText, fileLen, ...rest } = report;
                  return [
                    id,
                    { ...rest, mime_type: mimeType, is_text: isText, file_len: BigInt(fileLen) },
                  ];
                }),
              ),
            })
          : request.operation === 'evidence.tagsReplace'
            ? await send(command, { entries: request.entries }, { force: true })
            : await send(command, args);
      invariant(result !== false, 'CASE_FACTS_NOT_SAVED', '原生案件没有保存这批变更');
      return checked(caseFactsWriteAck, result) satisfies Reply<typeof request.operation>;
    }
  }
}
