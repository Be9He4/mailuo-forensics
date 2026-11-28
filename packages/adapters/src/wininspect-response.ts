import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  sourceU64,
  wiResponseActionReceiptSchema,
  wiResponseConfirmedActionSchema,
  wiResponseHostSchema,
  wiResponsePreflightSchema,
  wiResponseTargetSchema,
  wiResponseTargetsSchema,
  wiResponseBlockedIpsSchema,
  wiResponseQuarantineListSchema,
  wiResponseQuarantineCopyNameSchema,
  type WiResponseHost,
  type WiResponsePreflight,
  type WiResponseRequest,
  wiWorkerRelativePathSchema,
  wiWorkerSha256Schema,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { ResponseWorkbenchPort } from '@modules/response/src/approval';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';
import {
  verifyWinInspectWorkerArtifact,
  type WinInspectWorkerArtifact,
} from './wininspect-worker-probe';
import type { CheckReparsePoints } from './wininspect-worker-artifacts';
import { WinInspectResponseChannel } from './wininspect-response-channel';

const readActions = [
  'targets',
  'blocked-ips',
  'blockable-ip',
  'sha256',
  'quarantine-list',
] as const;
const descriptor = z.strictObject({
  protocol: z.literal('wininspect-response-json'),
  protocolVersion: z.literal('1.0.0'),
  upstreamCommit: z.literal('525087c48a96967705936ed2de3c736385e69931'),
  subsystem: z.literal('console'),
  platform: z.literal('win32'),
  confirmedActions: z
    .array(wiResponseConfirmedActionSchema)
    .refine(
      (actions) =>
        new Set(actions).size === wiResponseConfirmedActionSchema.options.length &&
        actions.length === wiResponseConfirmedActionSchema.options.length,
    ),
  readActions: z
    .array(z.enum(readActions))
    .refine(
      (actions) =>
        new Set(actions).size === readActions.length && actions.length === readActions.length,
    ),
});
const processExec = promisify(execFile);
type ResponseCommand =
  | ['--describe']
  | ['inspect']
  | ['sha256', string]
  | ['blockable-ip', string]
  | ['blocked-ips']
  | ['blocked-ips', string]
  | ['quarantine-list', string];

const pathText = z.string().min(1).max(32766);
const warningsSchema = z.array(z.string().min(1).max(4096)).max(128);
const nativeTarget = z.strictObject({
  targetRef: z.uuid(),
  label: z.string().min(1).max(4096),
  actions: z.array(wiResponseConfirmedActionSchema).min(1).max(15),
  filePath: pathText.nullable(),
  copyPath: pathText.nullable(),
});
const nativeCatalogue = z.strictObject({
  targets: z.array(nativeTarget).max(4096),
  warnings: warningsSchema,
});
const fileActions = new Set([
  'clear_hidden',
  'quarantine_file',
  'restore_quarantine',
  'reveal_in_explorer',
]);

type NativeTarget = z.infer<typeof nativeTarget>;
type PreflightRequest = Extract<WiResponseRequest, { operation: 'response.preflight' }>;

function localPath(file: string) {
  invariant(/^[a-z]:\\/i.test(file), 'WI_RESPONSE_PATH', '必须使用盘符绝对路径。');
  const root = win32.parse(file).root;
  const parts = file.slice(root.length).split('\\');
  invariant(
    parts.every(
      (part) => !part.includes('/') && wiWorkerRelativePathSchema.safeParse(part).success,
    ),
    'WI_RESPONSE_PATH',
    '目标包含不安全的路径组件。',
  );
  return { root, parts };
}

export class WinInspectResponseAdapter implements ResponseWorkbenchPort {
  private channel?: WinInspectResponseChannel;
  private host?: WiResponseHost;
  private readonly items = new Map<string, NativeTarget>();
  private warnings: string[] = [];
  constructor(
    private readonly artifact: WinInspectWorkerArtifact,
    private readonly protectedRoots: () => readonly string[],
    private readonly checkPath: CheckReparsePoints = checkWin32ReparsePoints,
    private readonly stateRoot?: string,
  ) {}

  private async verifyArtifact() {
    const { root, parts } = localPath(this.artifact.path);
    await this.checkPath(root, parts);
    await verifyWinInspectWorkerArtifact(this.artifact);
  }

  private async invoke<T>(args: ResponseCommand, schema: z.ZodType<T>): Promise<T> {
    await this.verifyArtifact();
    const { stdout } = await processExec(this.artifact.path, args, {
      encoding: 'buffer',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 90_000,
      windowsHide: true,
      shell: false,
    });
    const line = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(stdout)
      .replace(/\r?\n$/, '');
    invariant(
      line.length && !/[\r\n]/.test(line),
      'WI_RESPONSE_PROTOCOL',
      '处置程序应返回单行 JSON。',
    );
    return schema.parse(JSON.parse(line));
  }

  describe() {
    return this.invoke(['--describe'], descriptor);
  }

  async inspect() {
    const host = await this.invoke(['inspect'], wiResponseHostSchema);
    invariant(
      host.executableSha256 === this.artifact.sha256,
      'WI_RESPONSE_ARTIFACT',
      '运行中的处置程序摘要与锁定产物不一致。',
    );
    return host;
  }

  blockableIp(ip: string) {
    invariant(ip.length <= 128 && !ip.includes('\0'), 'INVALID_REQUEST', '无效的 IP 文本。');
    return this.invoke(
      ['blockable-ip', ip],
      z.strictObject({
        blockable: z.boolean(),
        normalizedIp: z.ipv4().or(z.ipv6()).nullable(),
      }),
    );
  }

  blockedIps() {
    return this.invoke(
      this.stateRoot ? ['blocked-ips', this.stateRoot] : ['blocked-ips'],
      wiResponseBlockedIpsSchema,
    );
  }

  quarantineList() {
    return this.invoke(
      ['quarantine-list', win32.join(this.requireStateRoot(), 'quarantine')],
      wiResponseQuarantineListSchema,
    );
  }

  reset() {
    this.channel?.stop();
    this.channel = undefined;
    this.host = undefined;
    this.items.clear();
    this.warnings = [];
  }

  targetWarnings() {
    return [...this.warnings];
  }

  async targets(host: WiResponseHost) {
    this.items.clear();
    this.warnings = [];
    if (!this.channel) {
      const stateRoot = this.requireStateRoot();
      await this.verifyArtifact();
      const channel = new WinInspectResponseChannel(this.artifact.path);
      this.channel = channel;
      try {
        const actual = this.unwrap(
          await channel.request({
            host,
            stateRoot,
            protectedRoots: this.protectedRoots(),
          }),
          wiResponseHostSchema,
        );
        invariant(
          JSON.stringify(actual) === JSON.stringify(host),
          'WI_RESPONSE_HOST_CHANGED',
          '原生处置通道主机信息不一致。',
        );
        this.host = host;
      } catch (error) {
        this.reset();
        throw error;
      }
    }
    invariant(
      JSON.stringify(this.host) === JSON.stringify(host),
      'WI_RESPONSE_HOST_CHANGED',
      '当前原生通道不属于此处置会话。',
    );
    const reply = await this.send({ operation: 'targets' }, nativeCatalogue);
    const targets = wiResponseTargetsSchema.parse(reply.targets.map((row) => this.saveTarget(row)));
    this.warnings = reply.warnings;
    return targets;
  }

  async pickFile(path: string, host: WiResponseHost) {
    invariant(
      JSON.stringify(this.host) === JSON.stringify(host),
      'WI_RESPONSE_HOST_CHANGED',
      '当前原生通道不属于此处置会话。',
    );
    const canonical = await this.verifyLocalFile(path, 'existing');
    const row = await this.send({ operation: 'pick_file', path: canonical }, nativeTarget);
    invariant(
      row.filePath && !win32.relative(canonical, row.filePath) && !row.copyPath,
      'WI_RESPONSE_PROTOCOL',
      '原生目标签发的路径与选择不一致。',
    );
    return this.saveTarget(row);
  }

  private saveTarget(row: NativeTarget) {
    invariant(
      !this.items.has(row.targetRef) &&
        new Set(row.actions).size === row.actions.length &&
        Boolean(row.filePath) === row.actions.some((action) => fileActions.has(action)) &&
        Boolean(row.copyPath) === row.actions.includes('restore_quarantine'),
      'WI_RESPONSE_PROTOCOL',
      '处置程序返回的目标绑定不一致。',
    );
    this.items.set(row.targetRef, row);
    return wiResponseTargetSchema.parse({
      targetRef: row.targetRef,
      label: row.label,
      actions: row.actions,
    });
  }

  async preflight(request: PreflightRequest, host: WiResponseHost) {
    invariant(
      JSON.stringify(this.host) === JSON.stringify(host),
      'WI_RESPONSE_HOST_CHANGED',
      '当前原生通道不属于此处置会话。',
    );
    await this.verifyTarget(request.targetRef, request.action);
    return this.send(
      { operation: 'preflight', targetRef: request.targetRef, action: request.action },
      wiResponsePreflightSchema,
    );
  }

  async execute(snapshot: WiResponsePreflight) {
    await this.verifyTarget(snapshot.targetRef, snapshot.action);
    return this.send(
      {
        operation: 'execute',
        snapshotId: snapshot.snapshotId,
        fingerprint: snapshot.fingerprint,
      },
      wiResponseActionReceiptSchema,
    );
  }

  async hashFile(file: string) {
    const target = await this.verifyLocalFile(file, 'existing');
    return this.invoke(
      ['sha256', target],
      z.strictObject({
        sha256: wiWorkerSha256Schema,
        sizeBytes: sourceU64,
        volumeSerial: sourceU64,
        fileId: sourceU64,
      }),
    );
  }

  private requireStateRoot() {
    invariant(this.stateRoot, 'WI_RESPONSE_PATH', '未配置处置工作目录。');
    return this.stateRoot;
  }

  private unwrap<T>(raw: unknown, schema: z.ZodType<T>): T {
    const output = z
      .discriminatedUnion('ok', [
        z.strictObject({ ok: z.literal(true), data: schema }),
        z.strictObject({ ok: z.literal(false), error: z.string().min(1).max(4096) }),
      ])
      .parse(raw);
    if (!output.ok) throw new AppError('WI_RESPONSE_NATIVE_REFUSED', output.error);
    return output.data;
  }

  private async send<T>(input: object, schema: z.ZodType<T>): Promise<T> {
    const channel = this.channel;
    invariant(channel, 'WI_RESPONSE_CHANNEL', '请先读取本机目标。');
    try {
      await this.verifyArtifact();
      return this.unwrap(await channel.request(input), schema);
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'WI_RESPONSE_NATIVE_REFUSED') this.reset();
      throw error;
    }
  }

  private async verifyTarget(targetRef: string, action: WiResponsePreflight['action']) {
    const row = this.items.get(targetRef);
    invariant(
      row && row.actions.includes(action),
      'WI_RESPONSE_TARGET',
      '当前库存没有此动作对应的目标。',
    );
    if (!row.filePath) return;
    await this.verifyLocalFile(row.filePath, row.copyPath ? 'new' : 'existing');
    if (row.copyPath) {
      const root = win32.join(this.requireStateRoot(), 'quarantine');
      invariant(
        !win32.relative(root, win32.dirname(row.copyPath)) &&
          wiResponseQuarantineCopyNameSchema.safeParse(win32.basename(row.copyPath)).success,
        'WI_RESPONSE_PATH',
        '隔离副本不是工作区隔离目录内的记录。',
      );
      await this.verifyLocalFile(row.copyPath, 'copy');
    }
  }

  private async verifyLocalFile(file: string, use: 'existing' | 'new' | 'copy') {
    const { root, parts } = localPath(file);
    await this.checkPath(root, use === 'new' ? parts.slice(0, -1) : parts);
    const existing = use === 'new' ? win32.dirname(file) : file;
    const canonical = await realpath(existing);
    invariant(!win32.relative(existing, canonical), 'WI_RESPONSE_PATH', '目标经过重解析。');
    const target = use === 'new' ? win32.join(canonical, win32.basename(file)) : canonical;
    if (use === 'new') {
      const stat = await lstat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      invariant(!stat, 'WI_RESPONSE_PATH', '还原目标已存在，拒绝覆盖。');
    } else {
      const stat = await lstat(target);
      invariant(
        stat.isFile() && stat.nlink === 1,
        'WI_RESPONSE_PATH',
        '目标必须是单链接普通文件。',
      );
    }
    for (const root of use === 'copy' ? [] : this.protectedRoots()) {
      const protectedRoot = await realpath(root).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return root;
        throw error;
      });
      const relative = win32.relative(protectedRoot, target);
      invariant(
        relative &&
          (win32.isAbsolute(relative) || relative === '..' || relative.startsWith('..\\')),
        'WI_RESPONSE_PATH',
        '目标位于证据、工作区、程序或桌面配置保护范围内。',
      );
    }
    return target;
  }
}
