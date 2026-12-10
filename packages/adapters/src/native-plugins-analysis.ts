import type { NativeReply as Reply } from '@domain/native-result';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative } from 'node:path';
import { z } from 'zod';
import {
  analysisAuditSchema,
  analysisDetailSchema,
  analysisPageSchema,
  analysisTreeSchema,
  detectedOsSchema,
  detectedPlatformSchema,
  nativePluginTaskSchema,
  pluginFunctionsSchema,
  pluginInstallSchema,
  pluginListSchema,
  pluginSystemsSchema,
  pluginTaskCreateSchema,
  pluginTaskSchema,
  type PluginAnalysisRequest,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { LovelyCarveSession } from './lovelycarve';

export const pluginDataHome = (dataRoot: string) => join(dataRoot, 'native-plugins');
const pluginInstallRoot = (dataRoot: string) =>
  join(pluginDataHome(dataRoot), 'app.lovelycarve', 'plugins');

export function pluginSessionEnv(dataRoot: string): NodeJS.ProcessEnv {
  const home = pluginDataHome(dataRoot);
  // Windows Known Folders ignore XDG_DATA_HOME; the patched standalone CLI
  // accepts an explicit data home for both the case registry and plugins.
  return {
    ...process.env,
    XDG_DATA_HOME: home,
    ...(process.platform === 'win32' ? { LOVELYCARVE_CLI_DATA_HOME: home } : {}),
  };
}

export const needsPluginCase = (operation: PluginAnalysisRequest['operation']) =>
  operation.startsWith('analysis.') ||
  operation.startsWith('plugins.task') ||
  operation === 'plugins.setPostActions';

const taskCommands = {
  'plugins.taskStart': 'plugins tasks start',
  'plugins.taskCancel': 'plugins tasks cancel',
  'plugins.taskRestart': 'plugins tasks restart',
  'plugins.taskDelete': 'plugins tasks delete',
} as const;

type Request = (
  command: string,
  args?: Record<string, unknown>,
  includeImage?: boolean,
  context?: Pick<NonNullable<Parameters<LovelyCarveSession['request']>[3]>, 'force'>,
) => Promise<unknown>;

function checked<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new AppError('ENGINE_SCHEMA', `原生插件响应不符合固定版本契约：${parsed.error.message}`);
  return parsed.data;
}

export async function runPluginAnalysis(
  send: Request,
  request: PluginAnalysisRequest,
  dataRoot: string,
  imageId: string,
) {
  const list = async () => checked(pluginListSchema, await send('plugins list', {}, false));
  async function checkInstallRoot() {
    const root = pluginInstallRoot(dataRoot);
    const { installDirectory } = await list();
    // The upstream Windows Known Folder lookup may ignore environment overrides.
    invariant(installDirectory === root, 'PLUGIN_INSTALL_ROOT', '此原生引擎没有使用工作区插件目录');
    // Refuse symlink redirects (including redirects on a missing leaf's parent).
    const home = await realpath(dataRoot);
    for (const path of [
      pluginDataHome(dataRoot),
      join(pluginDataHome(dataRoot), 'app.lovelycarve'),
      root,
    ]) {
      await mkdir(path, { recursive: true });
      invariant(
        (await realpath(path)) === join(home, relative(dataRoot, path)),
        'PLUGIN_INSTALL_ROOT',
        '工作区插件目录被重定向',
      );
    }
  }
  async function getTask(id: string) {
    const raw = await send('tasks get', { taskId: `plugin:${id}` }, false);
    const task = raw === null ? null : checked(nativePluginTaskSchema, raw);
    invariant(
      task?.imageId === imageId && task.job.id === id,
      'PLUGIN_TASK_NOT_FOUND',
      '此检材中没有该原生插件任务',
    );
    return task;
  }
  switch (request.operation) {
    case 'evidence.detectOs':
      return checked(detectedOsSchema, await send('images os detect')) satisfies Reply<
        typeof request.operation
      >;
    case 'evidence.detectPlatform':
      return checked(detectedPlatformSchema, await send('images platform detect')) satisfies Reply<
        typeof request.operation
      >;
    case 'plugins.list':
      return list() satisfies Reply<typeof request.operation>;
    case 'plugins.install': {
      invariant(
        isAbsolute(request.archive) && extname(request.archive).toLowerCase() === '.lcpkg',
        'PLUGIN_ARCHIVE',
        '请选择主机上的 .lcpkg 普通文件（绝对路径）',
      );
      const file = await lstat(request.archive).catch(() => null);
      invariant(file?.isFile(), 'PLUGIN_ARCHIVE', '插件包不存在或不是普通文件');
      await checkInstallRoot();
      return checked(
        pluginInstallSchema,
        await send('plugins create', { archive: request.archive }, false),
      ) satisfies Reply<typeof request.operation>;
    }
    case 'plugins.uninstall':
      invariant(request.confirmed, 'CONFIRM_REQUIRED', '请确认卸载插件');
      await checkInstallRoot();
      return checked(
        z.null(),
        await send('plugins delete', { pluginId: request.pluginId }, false, { force: true }),
      ) satisfies Reply<typeof request.operation>;
    case 'plugins.restart':
      return checked(
        z.null(),
        await send('plugins restart', { pluginId: request.pluginId }, false),
      ) satisfies Reply<typeof request.operation>;
    case 'plugins.functions':
      return checked(
        pluginFunctionsSchema,
        await send('plugins functions list', {}, false),
      ) satisfies Reply<typeof request.operation>;
    case 'plugins.systems':
      return checked(pluginSystemsSchema, await send('plugins systems list')) satisfies Reply<
        typeof request.operation
      >;
    case 'plugins.tasksList': {
      const rows = checked(
        z.array(
          z
            .object({ source: z.enum(['plugin', 'builtin']), imageId: z.string().nullable() })
            .passthrough(),
        ),
        await send('tasks list'),
      );
      return rows
        .filter((row) => row.source === 'plugin' && row.imageId === imageId)
        .map((row) => checked(nativePluginTaskSchema, row)) satisfies Reply<
        typeof request.operation
      >;
    }
    case 'plugins.taskGet':
      return getTask(request.taskId) satisfies Reply<typeof request.operation>;
    case 'plugins.taskCreate': {
      const { function: analyzer, nodeId, fileName, systemId, options } = request;
      return checked(
        pluginTaskCreateSchema,
        await send('plugins tasks create', {
          function: analyzer,
          nodeId,
          fileName,
          systemId,
          options,
        }),
      ) satisfies Reply<typeof request.operation>;
    }
    case 'plugins.taskStart':
    case 'plugins.taskCancel':
    case 'plugins.taskRestart':
    case 'plugins.taskDelete': {
      await getTask(request.taskId);
      const deleting = request.operation === 'plugins.taskDelete';
      if (deleting) invariant(request.confirmed, 'CONFIRM_REQUIRED', '请确认删除原生任务');
      return checked(
        pluginTaskSchema,
        await send(
          taskCommands[request.operation],
          { taskId: BigInt(request.taskId) },
          false,
          deleting ? { force: true } : undefined,
        ),
      ) satisfies Reply<typeof request.operation>;
    }
    case 'plugins.setPostActions':
      return checked(
        z.null(),
        await send('plugins post-actions update', { actionsJson: request.actionsJson }),
      ) satisfies Reply<typeof request.operation>;
    case 'analysis.tree':
      return checked(analysisTreeSchema, await send('analysis tree get', {}, false)).filter(
        (node) => node.imageId === imageId,
      ) satisfies Reply<typeof request.operation>;
    case 'analysis.records': {
      const { runId, recordType, legacy, keyword, sort, descending, skip, limit } = request;
      return checked(
        analysisPageSchema,
        await send('analysis records list', {
          runId,
          recordType,
          legacy,
          keyword,
          sort,
          descending,
          skip: BigInt(skip),
          limit: BigInt(limit),
        }),
      ) satisfies Reply<typeof request.operation>;
    }
    case 'analysis.recordDetail':
      return checked(
        analysisDetailSchema.nullable(),
        await send('analysis records get', { recordId: request.recordId }),
      ) satisfies Reply<typeof request.operation>;
    case 'analysis.runAudit':
      return checked(
        analysisAuditSchema.nullable(),
        await send('analysis runs get', { runId: request.runId }),
      ) satisfies Reply<typeof request.operation>;
  }
}
