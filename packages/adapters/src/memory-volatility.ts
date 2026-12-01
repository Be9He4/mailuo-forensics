import { spawn } from 'node:child_process';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { parseLosslessJson } from '@domain/json';
import { AppError, errorMessage, invariant, MemoryEngineError } from '@domain/errors';
import {
  memoryMaxRows,
  sourceU64,
  volatilityPlugins,
  type MemoryEngineDescriptor,
  type MemoryImageSummary,
} from '@contracts';
import type { MemoryRowInput } from '@domain/ports';
import { workerReadFlags } from './wininspect-worker-artifacts';

type Plugin = (typeof volatilityPlugins)[number];
type Command = { exe: string; prefix: string[]; python?: string };
const maxOutput = 16 * 1024 * 1024;
const offline = ['--offline', '--parallelism', 'off'];
const cliPython = 'from volatility3.cli import main; main()';
const symbolsHelp =
  '请核对镜像格式和系统版本，并在本机 Volatility 3 符号目录安装与镜像匹配的符号表；本工具不联网下载。';
const frameworks = (text: string) => /Volatility 3 Framework\s+([\d.]+[\w.+-]*)/i.exec(text)?.[1];
type PluginMap = Partial<Record<Plugin, string>>;
const names = (text: string): PluginMap => {
  const out: PluginMap = {};
  for (const plugin of volatilityPlugins) {
    const patterns = [
      ...text.matchAll(
        new RegExp(`\\b(windows\\.(?:[a-z0-9_]+\\.)*${plugin}\\.${plugin})(?![a-z0-9_.])`, 'gi'),
      ),
    ].map((m) => m[1]);
    if (patterns.length)
      out[plugin] = patterns.sort((a, b) => {
        // Prefer the current non-deprecated class path when two aliases are listed.
        const deprecated = (s: string) => Number(/^windows\.malfind\./i.test(s));
        return deprecated(a) - deprecated(b) || a.length - b.length;
      })[0];
  }
  return out;
};

function commandList(config?: string): Command[] {
  const python = (exe: string): Command[] => [
    { exe, prefix: ['-m', 'volatility3'], python: exe },
    { exe, prefix: ['-c', cliPython], python: exe },
  ];
  if (!config) return [{ exe: 'vol', prefix: [] }, ...python('python3')];
  if (config === 'python3' || config === 'python3 -m volatility3') return python('python3');
  if (
    isAbsolute(config) &&
    /^python(?:\d+(?:\.\d+)?)?(?:\.exe)?$/i.test(config.split(/[\\/]/).at(-1)!)
  )
    return python(config);
  invariant(
    config === 'vol' || isAbsolute(config),
    'MEMORY_ENGINE_UNAVAILABLE',
    'MAILUO_VOL3_CMD 请填写 vol、python3 -m volatility3 或可执行文件的绝对路径（不带任意参数）。',
  );
  invariant(
    !config.includes('\0') && !/\.(?:bat|cmd|ps1)$/i.test(config),
    'MEMORY_ENGINE_UNAVAILABLE',
    '请选择可直接运行的 Volatility 程序，不能使用批处理脚本。',
  );
  return [{ exe: config, prefix: [] }];
}

async function metadataInterpreter(command: Command) {
  if (command.python || process.platform === 'win32') return command.python;
  const candidates = isAbsolute(command.exe)
    ? [command.exe]
    : (process.env.PATH ?? '')
        .split(delimiter)
        .filter(isAbsolute)
        .map((dir) => join(dir, command.exe));
  // Recognize the standard Python console-script launcher; do not guess for opaque wrappers.
  for (const candidate of candidates) {
    const file = await open(candidate, workerReadFlags).catch(() => undefined);
    if (!file) continue;
    try {
      if (!(await file.stat()).isFile()) return;
      const head = Buffer.alloc(512);
      const { bytesRead } = await file.read(head, 0, head.length, 0);
      const text = head.subarray(0, bytesRead).toString('utf8');
      const shebang = /^#!(\/[^\r\n]+\/python(?:\d+(?:\.\d+)?)?)\r?\n/.exec(text)?.[1];
      if (shebang && /^from volatility3\.cli import main\r?$/m.test(text)) return shebang;
      return;
    } finally {
      await file.close();
    }
  }
}

async function execute(
  command: Command,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  timeout: number,
) {
  signal.throwIfAborted();
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const grouped = process.platform !== 'win32';
    const child = spawn(command.exe, [...command.prefix, ...args], {
      cwd,
      shell: false,
      windowsHide: true,
      detached: grouped,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const kill = () => {
      if (!child.pid) return;
      try {
        if (grouped) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') failure ??= error;
      }
    };
    let failure: unknown;
    const stdout: Buffer[] = [],
      stderr: Buffer[] = [];
    let bytes = 0;
    const collect = (buffer: Buffer, pipe: Buffer[]) => {
      bytes += buffer.length;
      if (bytes > maxOutput) {
        failure ??= new AppError(
          'MEMORY_ENGINE_OUTPUT_LIMIT',
          'Volatility 输出超过 16 MiB；未发布截断 JSON。',
        );
        kill();
      } else pipe.push(buffer);
    };
    child.stdout.on('data', (b: Buffer) => collect(b, stdout));
    child.stderr.on('data', (b: Buffer) => collect(b, stderr));
    child.once('error', (e) => {
      failure ??= e;
    });
    const abort = () => {
      failure ??= signal.reason;
      kill();
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const timer = setTimeout(() => {
      failure ??= new AppError('MEMORY_ENGINE_TIMEOUT', 'Volatility 执行超时，已终止。');
      kill();
    }, timeout);
    child.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (failure) reject(failure);
      else {
        try {
          const decoder = new TextDecoder('utf-8', { fatal: true });
          resolve({
            code,
            stdout: decoder.decode(Buffer.concat(stdout)),
            stderr: decoder.decode(Buffer.concat(stderr)),
          });
        } catch {
          reject(new AppError('MEMORY_ENGINE_PROTOCOL', 'Volatility 输出不是 UTF-8。'));
        }
      }
    });
  });
}

const address = (value: unknown) => {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value !== 'string' || !/^(?:[0-9]{1,20}|0x[a-f0-9]{1,16})$/i.test(value)) return;
  const normalized = String(BigInt(value));
  if (sourceU64.safeParse(normalized).success) return normalized;
};

function translate(image: MemoryImageSummary, physicalAddress: string | undefined) {
  if (!physicalAddress) return {};
  const pos = BigInt(physicalAddress);
  const segments = image.segments.filter(
    (s) =>
      s.physicalAddress !== undefined &&
      pos >= BigInt(s.physicalAddress) &&
      pos - BigInt(s.physicalAddress) < BigInt(s.fileSize),
  );
  if (segments.length !== 1) return {};
  // The plugin gives a start address, not the extent of the decoded structure.
  const segment = segments[0];
  return {
    fileOffset: String(BigInt(segment.fileOffset) + pos - BigInt(segment.physicalAddress!)),
    byteLength: '1',
  };
}
function parseRows(stdout: string, image: MemoryImageSummary, plugin: Plugin) {
  let parsed: unknown;
  try {
    parsed = parseLosslessJson(stdout);
  } catch {
    throw new AppError('MEMORY_ENGINE_PROTOCOL', 'Volatility 未返回有效 JSON。');
  }
  invariant(Array.isArray(parsed), 'MEMORY_ENGINE_PROTOCOL', 'Volatility JSON 根节点应为数组。');
  const rows: MemoryRowInput[] = [];
  let limited = false;
  function visit(items: unknown[], parent: number[]) {
    invariant(parent.length <= 255, 'MEMORY_ENGINE_PROTOCOL', 'Volatility 结果树层级超过限制。');
    for (const [i, value] of items.entries()) {
      if (rows.length === memoryMaxRows) {
        limited = true;
        return;
      }
      invariant(
        value && typeof value === 'object' && !Array.isArray(value),
        'MEMORY_ENGINE_PROTOCOL',
        'Volatility JSON 行不是结构化记录。',
      );
      const { __children: children, ...fields } = value as MemoryRowInput['fields'];
      invariant(
        children === undefined || Array.isArray(children),
        'MEMORY_ENGINE_PROTOCOL',
        'Volatility 子节点结构无效。',
      );
      const virtualAddress = address(
        fields['Offset(V)'] ??
          fields['Offset (V)'] ??
          (plugin === 'malfind'
            ? fields['Start VPN']
            : plugin === 'dlllist'
              ? (fields.Base ?? fields['Base Address'])
              : undefined),
      );
      const physicalAddress = address(fields['Offset(P)'] ?? fields['Offset (P)']);
      const engineOffset = address(fields.Offset);
      const rawTreePath = [...parent, i];
      const title = [
        fields.ImageFileName,
        fields.Process,
        fields.Owner,
        fields.Name,
        fields.FileFullPath,
        fields.Args,
        fields['ForeignAddr'],
      ].find((v) => typeof v === 'string' && v.trim()) as string | undefined;
      rows.push({
        title: title?.slice(0, 1024) ?? `记录 #${rows.length + 1}`,
        fields,
        rawTreePath,
        virtualAddress,
        physicalAddress,
        engineOffset,
        ...translate(image, physicalAddress),
        limitation: physicalAddress
          ? 'Volatility 物理内存地址；文件范围如有，仅指已知起点，不代表结构长度。'
          : 'Volatility 逻辑行；虚拟地址不可视为镜像文件偏移。',
      });
      if (children?.length) visit(children, rawTreePath);
    }
  }
  visit(parsed, []);
  return { rows, limited };
}

const missingSymbols =
  /symbol table requirement|unsatisfied requirement[^\r\n]*symbol|missing symbols?|unable to (?:find|load)[^\r\n]*symbol/i;
export class MemoryVolatility {
  constructor(
    private readonly root: string,
    private readonly config = process.env.MAILUO_VOL3_CMD,
  ) {}

  private async scratch<T>(work: (cwd: string) => Promise<T>) {
    const cwd = await mkdtemp(join(this.root, 'memory-vol3-'));
    try {
      return await work(cwd);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }

  private async discover(cwd: string, signal: AbortSignal) {
    let reason = '';
    for (const command of commandList(this.config)) {
      try {
        const result = await execute(
          command,
          [...offline, '-q', '-r', 'json', '-h'],
          cwd,
          signal,
          10_000,
        );
        const help = result.stdout + '\n' + result.stderr;
        const version = frameworks(help);
        const plugins = names(help);
        if (result.code === 0 && version && Object.keys(plugins).length)
          return { command, version, plugins };
        reason =
          result.stderr.trim().slice(0, 300) || '无法识别 CLI 版本或未发现支持的 Windows 插件。';
      } catch (error) {
        signal.throwIfAborted();
        reason = errorMessage(error).slice(0, 300);
      }
    }
    throw new AppError(
      'MEMORY_ENGINE_UNAVAILABLE',
      '未找到可用的 Volatility 3 CLI。请安装 vol 或配置 MAILUO_VOL3_CMD。' +
        (reason ? ' ' + reason : ''),
    );
  }

  async describe(): Promise<MemoryEngineDescriptor> {
    try {
      const { version, plugins } = await this.scratch((cwd) =>
        this.discover(cwd, new AbortController().signal),
      );
      return {
        id: 'volatility3',
        state: 'available',
        version,
        plugins: volatilityPlugins.filter((p) => plugins[p]),
        symbols: 'image-dependent',
        detail: 'CLI 探针已通过；各镜像的内核层和符号表在运行所选插件时核查。',
      };
    } catch (error) {
      return {
        id: 'volatility3',
        state: 'unavailable',
        version: null,
        plugins: [],
        symbols: 'unavailable',
        detail: errorMessage(error),
      };
    }
  }

  run(image: MemoryImageSummary, path: string, plugin: Plugin, signal: AbortSignal) {
    return this.scratch(async (cwd) => {
      const { command, version, plugins } = await this.discover(cwd, signal);
      const name = plugins[plugin];
      invariant(
        name,
        'MEMORY_ENGINE_UNAVAILABLE',
        `此 Volatility 安装未提供 windows.${plugin} 插件。`,
      );
      let pluginVersion: string | null = null;
      const python = await metadataInterpreter(command);
      if (python) {
        const code =
          'import importlib,sys; from volatility3.framework import constants; m,c=sys.argv[1].rsplit(".",1); print(constants.PACKAGE_VERSION, ".".join(map(str,getattr(importlib.import_module("volatility3.plugins."+m),c)._version)))';
        const meta = await execute(
          { exe: python, prefix: ['-c', code] },
          [name],
          cwd,
          signal,
          10_000,
        ).catch(() => null);
        signal.throwIfAborted();
        const [packageVersion, implementationVersion] = meta?.stdout.trim().split(' ') ?? [];
        if (
          meta?.code === 0 &&
          packageVersion === version &&
          /^\d+\.\d+\.\d+$/.test(implementationVersion)
        )
          pluginVersion = implementationVersion;
      }
      const provenance = { engineVersion: version, pluginName: name, pluginVersion };
      try {
        const reply = await execute(
          command,
          [...offline, '-q', '-r', 'json', '--cache-path', cwd, '-o', cwd, '-f', path, name],
          cwd,
          signal,
          30 * 60_000,
        );
        provenance.engineVersion = frameworks(reply.stderr) ?? version;
        if (provenance.engineVersion !== version) provenance.pluginVersion = null;
        const diagnostic = reply.stderr.replace(/^Volatility 3 Framework[^\r\n]*/im, '').trim();
        const plain = reply.stdout.trim();
        if (
          missingSymbols.test(diagnostic) ||
          (!plain.startsWith('[') && missingSymbols.test(plain))
        )
          throw new AppError(
            'MEMORY_SYMBOLS_UNAVAILABLE',
            `Volatility ${provenance.engineVersion} 未满足内核符号要求。 ` + symbolsHelp,
          );
        if (reply.code !== 0)
          throw new AppError(
            'MEMORY_ENGINE_EXIT',
            `Volatility 退出码 ${reply.code ?? '终止'}：` +
              (diagnostic || plain || '无诊断').slice(0, 3000),
          );
        const { rows, limited } = parseRows(reply.stdout, image, plugin);
        const warnings = [
          ...(diagnostic ? [diagnostic.slice(0, 3000)] : []),
          ...(limited ? [`仅保存前 ${memoryMaxRows} 条 Volatility 结果。`] : []),
          ...(!provenance.pluginVersion
            ? ['该 CLI 未报告插件类版本；保留框架版本与插件名称。']
            : []),
        ];
        return { ...provenance, rows, warnings, partial: limited || Boolean(diagnostic) };
      } catch (error) {
        signal.throwIfAborted();
        throw new MemoryEngineError(
          error instanceof AppError ? error.code : 'MEMORY_ENGINE_EXIT',
          errorMessage(error),
          provenance,
        );
      }
    });
  }
}
