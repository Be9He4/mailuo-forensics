import { acquisitionModeRejection } from '@modules/acquisition/src/live-inspect';
import { NativeSqliteError } from '@adapters/native-sqlite-error';
import {
  caseFactsWrites,
  nativeCaseSystemWrites,
  requestSchema,
  pluginCaseWrites,
  type AppResponse,
} from '@contracts';
import { AppError, errorMessage } from '@domain/errors';
import { composeApplication, type ApplicationOptions } from './composition';
import { handleNativeStorage, isNativeStorageRequest } from './handlers/native-storage';
import { handlePreview, isPreviewRequest } from './handlers/preview';
import { handleSynthesis, isSynthesisRequest } from './handlers/synthesis';
import { handleWechat, isWechatRequest } from './handlers/wechat';
import { handleWorkflow, isWorkflowRequest } from './handlers/workflow';
import { handleMemory, isMemoryRequest } from './handlers/memory';
import { handleInvestigation, isInvestigationRequest } from './handlers/investigation';
import { handleCases, isCasesRequest } from './handlers/cases';
import { handleDelivery, isDeliveryRequest } from './handlers/delivery';
import { handleEncryption, isEncryptionRequest } from './handlers/encryption';
import { handleSearch, isSearchRequest } from './handlers/search';
import { handleWorkspace, isWorkspaceRequest } from './handlers/workspace';
import { handleNativeTools, isNativeToolsRequest } from './handlers/native-tools';
import { handleDerived, isDerivedRequest } from './handlers/derived';
import { handleNativeFiles, isNativeFilesRequest } from './handlers/native-files';
import { handleFileOperations, isFileOperationsRequest } from './handlers/file-operations';
import { handleAcquisition, isAcquisitionRequest } from './handlers/acquisition';
const savedReads = new Set([
  'bookmarks.list',
  'assistant.get',
  'assistant.cancel',
  'investigation.get',
  'memory.engines',
  'memory.list',
  'memory.page',
  'memory.cancel',
  'workflow.list',
  'workflow.start',
  'workspace.get',
  'workspace.bootstrap',
  'workspace.cases',
  'workspace.caseData',
  'tasks.list',
  'files.operationSummaries',
  'evidence.operationSummaries',
  'files.operationDetail',
  'evidence.operationDetail',
  'exports.items',
  'cases.create',
  'cases.runtime',
  'cases.open',
  'cases.close',
  'cases.archive',
  'cases.restore',
  'engines.probe',
  'engines.modules',
  'tasks.get',
  'tasks.cancel',
  'delivery.page',
  'files.richRelease',
  'files.nativeMediaRelease',
  'evidence.operations',
  'files.operations',
  'searches.history',
  'searches.historyPage',
  'acquisition.collection',
  'acquisition.collections',
  'acquisition.collectionLogs',
  'acquisition.bundles',
  'acquisition.bundle',
  'acquisition.attachments',
  'acquisition.summary',
  'acquisition.page',
  'acquisition.row',
  'acquisition.raw',
  'acquisition.get',
]);
const exclusiveCaseOperations = new Set([
  'synthesis.capture',
  'wechat.scan',
  'wechat.prepare',
  'wechat.attachment',
  'cases.nativeOpen',
  'cases.nativeLock',
  'timezones.set',
  ...pluginCaseWrites,
  ...caseFactsWrites,
  ...nativeCaseSystemWrites,
  'searches.export',
  'searches.delete',
  'recovery.delete',
  'evidence.exportRaw',
  'files.mactimeExport',
  'evidence.multiHash',
  'indexes.delete',
  'evidence.driveLetters',
  'ios.audit',
  'encryptedVolumes.unlock',
  'filevault.inspect',
  'shadowCopies.list',
  'shadowCopies.open',
  'bitlocker.scanVmks',
  'bitlocker.unlockVmk',
  'bitlocker.exportDecrypted',
  'raid.detect',
  'raid.assemble',
  'evidence.selectDerivedView',
  'evidence.dockerBuild',
]);
const batchBlockedOperations = new Set([
  'files.hash',
  'files.multiHash',
  'files.export',
  'searches.start',
  'ios.unlock',
  'ios.view',
  'bitlocker.unlock',
  'bitlocker.select',
]);

const runtimeChanges = new Set<string>([
  'cases.create',
  'cases.rename',
  'evidence.addDirectory',
  'cases.open',
  'cases.close',
  'cases.archive',
  'cases.restore',
  'cases.nativeOpen',
  'cases.nativeLock',
  'cases.nativeRemove',
  'cases.nativeEvidenceRemove',
  'cases.nativeRename',
  'evidence.addNative',
  'evidence.detach',
  'evidence.closeNative',
]);

export async function createApplication(options: ApplicationOptions) {
  const ctx = await composeApplication(options);
  const {
    native,
    cases,
    repository,
    requireActiveCase,
    richPreview,
    acquisition,
    assistant,
    lifecycle,
    synthesis,
    memory,
    evidence,
    response,
    tasks,
  } = ctx;
  async function invoke(raw: unknown): Promise<AppResponse> {
    let leave: (() => void) | undefined;
    let sqliteRead = false;
    try {
      if (ctx.isClosed()) throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
      const denied = response.rejection(raw) ?? acquisitionModeRejection(raw, response.mode);
      if (denied) return denied;
      if (response.handles(raw)) return { ok: true, data: await response.invoke(raw) };
      const parsed = requestSchema.safeParse(raw);
      if (!parsed.success)
        throw new AppError(
          'INVALID_REQUEST',
          parsed.error.issues
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join('; '),
        );
      const request = parsed.data;
      sqliteRead = request.operation.startsWith('files.sqlite');
      if (!savedReads.has(request.operation)) {
        const owner =
          'caseId' in request
            ? request.caseId
            : 'evidenceId' in request
              ? evidence.require(request.evidenceId).caseId
              : 'searchId' in request
                ? repository.getSearch(request.searchId)?.caseId
                : undefined;
        if (
          owner &&
          !(request.operation === 'delivery.prepare' && cases.require(owner).archivedAt)
        ) {
          requireActiveCase(owner);
          const evidenceId =
            'evidenceId' in request
              ? request.evidenceId
              : 'searchId' in request
                ? repository.getSearch(request.searchId)?.evidenceId
                : undefined;
          const bookmarkSource =
            request.operation === 'bookmarks.save' || request.operation === 'bookmarks.locate';
          if (bookmarkSource && evidence.require(request.evidenceId).caseId !== owner)
            throw new AppError('CASE_EVIDENCE', '书签检材不属于此案件');
          if (
            evidenceId &&
            request.operation !== 'evidence.detach' &&
            evidence.require(evidenceId).detachedAt
          )
            throw new AppError('EVIDENCE_DETACHED', '检材已移除登记，请先恢复原登记');
          const detach = request.operation === 'evidence.detach';
          leave = lifecycle.enter(
            owner,
            detach ? undefined : evidenceId,
            detach || bookmarkSource || exclusiveCaseOperations.has(request.operation),
          );
        }
      }
      if (
        'evidenceId' in request &&
        request.evidenceId &&
        batchBlockedOperations.has(request.operation)
      )
        tasks.assertNoBatch(request.evidenceId);
      const takeLease = () => {
        const release = leave;
        leave = undefined;
        return release;
      };
      let data;
      if (isNativeStorageRequest(request)) data = await handleNativeStorage(ctx, request);
      else if (isPreviewRequest(request)) data = await handlePreview(ctx, request);
      else if (isSynthesisRequest(request)) data = await handleSynthesis(ctx, request);
      else if (isWechatRequest(request)) data = await handleWechat(ctx, request);
      else if (isWorkflowRequest(request)) data = await handleWorkflow(ctx, request);
      else if (isMemoryRequest(request)) data = await handleMemory(ctx, request);
      else if (isInvestigationRequest(request)) data = await handleInvestigation(ctx, request);
      else if (isCasesRequest(request)) data = await handleCases(ctx, request);
      else if (isDeliveryRequest(request)) data = await handleDelivery(ctx, request);
      else if (isEncryptionRequest(request)) data = await handleEncryption(ctx, request);
      else if (isSearchRequest(request)) data = await handleSearch(ctx, request, takeLease);
      else if (isWorkspaceRequest(request)) data = await handleWorkspace(ctx, request);
      else if (isNativeToolsRequest(request)) data = await handleNativeTools(ctx, request);
      else if (isDerivedRequest(request)) data = await handleDerived(ctx, request, takeLease);
      else if (isNativeFilesRequest(request))
        data = await handleNativeFiles(ctx, request, takeLease);
      else if (isFileOperationsRequest(request)) data = await handleFileOperations(ctx, request);
      else if (isAcquisitionRequest(request)) data = await handleAcquisition(ctx, request);
      else request satisfies never;
      if (runtimeChanges.has(request.operation)) options.onEvent?.('case.runtimeChanged');
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: {
          code: error instanceof AppError ? error.code : 'IO_ERROR',
          message: errorMessage(error),
          ...(sqliteRead && {
            sqliteFailure: error instanceof NativeSqliteError ? error.sqliteFailure : 'read-failed',
          }),
        },
      };
    } finally {
      leave?.();
    }
  }
  return {
    invoke,
    responseBoundary: (raw: unknown) => response.rejection(raw),
    acquisitionBoundary: (raw: unknown) => acquisitionModeRejection(raw, response.mode),
    richAsset: (id: string, range: string | null, method: string) =>
      richPreview.asset(id, range, method),
    async close() {
      if (ctx.isClosed()) return;
      ctx.markClosed();
      synthesis.clear();
      acquisition.reader.clear();
      try {
        await assistant.close();
        await response.close();
        await memory.close();
        await tasks.close();
        await richPreview.close();
      } finally {
        try {
          await native.close();
        } finally {
          repository.close();
        }
      }
    },
  };
}
export type Application = Awaited<ReturnType<typeof createApplication>>;
