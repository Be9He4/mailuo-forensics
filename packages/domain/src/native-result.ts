import type {
  OperationResultMap,
  ImageMultiDigest,
  RecoveryScan,
  RecoveryExport,
  mactimeSummary,
} from '@contracts';

// These adapter operations return a native receipt before the application wraps it in a task.
interface NativeReceipts {
  'evidence.multiHash': ImageMultiDigest;
  'files.streamExport': string;
  'files.mactimeExport': import('zod').output<typeof mactimeSummary>;
  'bitlocker.exportDecrypted': string | OperationResultMap['evidence.derivedViews'];
  'timeline.build': { status: 'success' | 'cancelled'; [key: string]: unknown };
  'timeline.export': { outputPath: string; recordCount: string };
  'recovery.scan': RecoveryScan;
  'recovery.export': RecoveryExport;
  'searches.export': import('zod').output<typeof import('@contracts').nativeCsvResult>;
  'evidence.exportRaw': import('zod').output<typeof import('@contracts').nativeRawResult>;
}
export type NativeOperationResult<K extends keyof OperationResultMap> =
  K extends keyof NativeReceipts ? NativeReceipts[K] : OperationResultMap[K];
export type NativeReply<K extends keyof OperationResultMap> =
  | NativeOperationResult<K>
  | Promise<NativeOperationResult<K>>;
