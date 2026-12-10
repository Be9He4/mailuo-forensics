import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { queryEngineModules } from '@adapters/native-inspect-tools';
import { pluginSessionEnv } from '@adapters/native-plugins-analysis';

export const isNativeToolsRequest = operationGroup(
  'files.binary',
  'files.gguf',
  'files.zip',
  'files.zipMember',
  'files.vimSwap',
  'evidence.detectOs',
  'evidence.detectPlatform',
  'plugins.list',
  'plugins.install',
  'plugins.uninstall',
  'plugins.restart',
  'plugins.functions',
  'plugins.systems',
  'plugins.tasksList',
  'plugins.taskGet',
  'plugins.taskCreate',
  'plugins.taskStart',
  'plugins.taskCancel',
  'plugins.taskRestart',
  'plugins.taskDelete',
  'plugins.setPostActions',
  'analysis.tree',
  'analysis.records',
  'analysis.recordDetail',
  'analysis.runAudit',
  'files.flatList',
  'files.extCounts',
  'files.emptyDirs',
  'files.childCounts',
  'files.ancestors',
  'files.lookup',
  'files.identify',
  'files.strings',
  'engines.modules',
);

export async function handleNativeTools(
  ctx: OperationContext,
  request: GroupRequest<typeof isNativeToolsRequest>,
) {
  const { cliPath, dataRoot, engines, evidence, options } = ctx;
  let data;
  switch (request.operation) {
    case 'files.binary':
    case 'files.gguf':
    case 'files.zip':
    case 'files.zipMember':
    case 'files.vimSwap':
      data = (await evidence.structuredPreview(
        request.evidenceId,
        request.path,
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'evidence.detectOs':
    case 'evidence.detectPlatform':
    case 'plugins.list':
    case 'plugins.install':
    case 'plugins.uninstall':
    case 'plugins.restart':
    case 'plugins.functions':
    case 'plugins.systems':
    case 'plugins.tasksList':
    case 'plugins.taskGet':
    case 'plugins.taskCreate':
    case 'plugins.taskStart':
    case 'plugins.taskCancel':
    case 'plugins.taskRestart':
    case 'plugins.taskDelete':
    case 'plugins.setPostActions':
    case 'analysis.tree':
    case 'analysis.records':
    case 'analysis.recordDetail':
    case 'analysis.runAudit':
      data = (await evidence.pluginAnalysis(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.flatList':
    case 'files.extCounts':
    case 'files.emptyDirs':
    case 'files.childCounts':
    case 'files.ancestors':
    case 'files.lookup':
    case 'files.identify':
    case 'files.strings':
      data = (await evidence.browseTools(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'engines.modules': {
      const { descriptor, modules } = await queryEngineModules(cliPath, options.repoRoot, {
        cwd: dataRoot,
        env: pluginSessionEnv(dataRoot),
      });
      engines[1] = {
        id: 'lovelycarve',
        name: 'LovelyCarve CLI',
        state: 'available',
        detail: '固定协议握手及模块清单查询通过',
        descriptor,
      };
      data = modules satisfies OperationResultMap[typeof request.operation];
      break;
    }
    default:
      request satisfies never;
  }
  return data;
}
