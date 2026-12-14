import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import { basename, isAbsolute, normalize, parse, relative, sep } from 'node:path';
import { memoryMaxRows, sourceU64, type MemoryImageSummary, type MemoryRunInput } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { MemoryRowInput } from '@domain/ports';
import { sameWorkerFile, workerReadFlags } from './wininspect-worker-artifacts';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';

const chunkSize = 64 * 1024;
const contains = (root: string, path: string) => {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
};
export const memoryPathOverlap = (a: string, b: string) => contains(a, b) || contains(b, a);
const unchanged = (a: BigIntStats, b: BigIntStats) =>
  sameWorkerFile(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const identity = (s: BigIntStats): MemoryImageSummary['source'] => ({
  access: 'read-only',
  device: String(s.dev),
  inode: String(s.ino),
  mtimeNs: String(s.mtimeNs),
  ctimeNs: String(s.ctimeNs),
});

async function ordinary(path: string) {
  const root = parse(path).root;
  const normalized = normalize(path);
  invariant(
    isAbsolute(path) &&
      !path.includes('\0') &&
      !/^\/(?:dev|proc|sys)(?:\/|$)/.test(normalized) &&
      (process.platform !== 'win32' ||
        (!/^\\\\[.?]\\/.test(path) && !path.slice(root.length).includes(':'))),
    'MEMORY_SOURCE_PATH',
    '请选择离线镜像普通文件；不接受设备、虚拟系统文件或备用数据流',
  );
  const s = await lstat(path, { bigint: true });
  invariant(
    s.isFile() && s.nlink === 1n && !relative(path, await realpath(path)),
    'MEMORY_SOURCE_PATH',
    '镜像必须是单链接普通文件，且路径不经过链接',
  );
  if (process.platform === 'win32')
    await checkWin32ReparsePoints(root, path.slice(root.length).split(sep));
  return s;
}

export async function withMemoryFile<T>(
  path: string,
  protectedPaths: readonly string[],
  expected: MemoryImageSummary | undefined,
  signal: AbortSignal,
  work: (file: FileHandle, size: bigint, enginePath: string) => Promise<T>,
) {
  signal.throwIfAborted();
  const before = await ordinary(path);
  // Compare canonical roots as well as the supplied roots (including absent output paths).
  const roots = await Promise.all(
    protectedPaths.map(async (root) => await realpath(root).catch(() => root)),
  );
  invariant(
    ![...protectedPaths, ...roots].some((root) => memoryPathOverlap(root, path)),
    'MEMORY_SOURCE_PATH',
    '镜像不得与工作区、程序或受保护的输出目录重叠',
  );
  const file = await open(path, workerReadFlags);
  try {
    const opened = await file.stat({ bigint: true });
    invariant(
      opened.isFile() &&
        opened.nlink === 1n &&
        unchanged(before, opened) &&
        (!expected ||
          (expected.size === String(opened.size) &&
            Object.entries(identity(opened)).every(
              ([key, value]) =>
                expected.source[key as keyof MemoryImageSummary['source']] === value,
            ))),
      'MEMORY_SOURCE_CHANGED',
      '镜像已被替换或修改；请恢复原镜像或另行登记',
    );
    // A path-only offline engine reads the held file rather than an attacker-swapped path on Linux.
    const enginePath = process.platform === 'linux' ? `/proc/${process.pid}/fd/${file.fd}` : path;
    const value = await work(file, opened.size, enginePath);
    signal.throwIfAborted();
    invariant(
      unchanged(opened, await file.stat({ bigint: true })) &&
        unchanged(opened, await ordinary(path)),
      'MEMORY_SOURCE_CHANGED',
      '分析期间镜像身份或内容发生变化，结果未发布',
    );
    return value;
  } finally {
    await file.close();
  }
}

async function exact(file: FileHandle, length: number, position: bigint) {
  const buffer = Buffer.alloc(length);
  for (let n = 0; n < length; ) {
    const { bytesRead } = await file.read(buffer, n, length - n, position + BigInt(n));
    if (!bytesRead) throw new AppError('MEMORY_SOURCE_CHANGED', '镜像读取提前结束');
    n += bytesRead;
  }
  return buffer;
}

async function probe(file: FileHandle, size: bigint, raw: boolean, signal: AbortSignal) {
  let format: MemoryImageSummary['format'] = 'unknown';
  let header: MemoryImageSummary['header'] = {};
  const segments: MemoryImageSummary['segments'] = [];
  const warnings: string[] = [];
  const bytes = await exact(file, Number(size < 8192n ? size : 8192n), 0n);
  const signature = bytes.subarray(0, 8).toString('latin1');
  invariant(
    !signature.startsWith('MDMP'),
    'MEMORY_SOURCE_NOT_IMAGE',
    '进程小型转储不是此工作台接受的离线内存镜像',
  );

  const segment = (
    offset: bigint,
    stored: bigint,
    mapped: bigint,
    address: {
      physicalAddress?: string;
      virtualAddress?: string;
    },
  ) => {
    if (
      offset > size ||
      stored > size - offset ||
      !sourceU64.safeParse(String(mapped)).success ||
      Object.values(address).some(
        (a) => a && mapped && !sourceU64.safeParse(String(BigInt(a) + mapped - 1n)).success,
      )
    ) {
      if (!warnings.includes('头部存在越界或截断地址段；未推定其文件位置。'))
        warnings.push('头部存在越界或截断地址段；未推定其文件位置。');
      return false;
    }
    segments.push({
      ...address,
      fileOffset: String(offset),
      fileSize: String(stored),
      memorySize: String(mapped),
    });
    return true;
  };
  if (bytes.length >= 4 && [bytes.readUInt32LE(0), bytes.readUInt32BE(0)].includes(0x4c694d45)) {
    format = 'lime';
    const le = bytes.readUInt32LE(0) === 0x4c694d45;
    const version = bytes.length >= 8 ? (le ? bytes.readUInt32LE(4) : bytes.readUInt32BE(4)) : null;
    header = { version, byteOrder: le ? 'little-endian' : 'big-endian' };
    let offset = 0n;
    while (offset < size && segments.length < 4096) {
      signal.throwIfAborted();
      if (size - offset < 32n || version !== 1) break;
      const h = offset === 0n ? bytes : await exact(file, 32, offset);
      const u32 = (p: number) => (le ? h.readUInt32LE(p) : h.readUInt32BE(p));
      const u64 = (p: number) => (le ? h.readBigUInt64LE(p) : h.readBigUInt64BE(p));
      if (u32(0) !== 0x4c694d45 || u32(4) !== 1) break;
      const start = u64(8),
        end = u64(16);
      if (
        end < start ||
        !segment(offset + 32n, end - start + 1n, end - start + 1n, {
          physicalAddress: String(start),
        })
      )
        break;
      offset += 32n + end - start + 1n;
    }
    if (offset !== size) warnings.push('LiME 地址段表不完整、版本不受支持或超过 4096 段。');
  } else if (signature.startsWith('\x7fELF')) {
    const le = bytes[5] === 1;
    if (
      bytes.length >= 18 &&
      [1, 2].includes(bytes[5]) &&
      (le ? bytes.readUInt16LE(16) : bytes.readUInt16BE(16)) === 4
    ) {
      format = 'elf-core';
      header = {
        bits: bytes[4] === 2 ? 64 : bytes[4] === 1 ? 32 : null,
        byteOrder: le ? 'little-endian' : 'big-endian',
      };
      if (bytes[4] !== 2 || bytes.length < 64) warnings.push('仅解析完整 ELF64 Core 头部。');
      else {
        const u16 = (p: number) => (le ? bytes.readUInt16LE(p) : bytes.readUInt16BE(p));
        const offset = le ? bytes.readBigUInt64LE(32) : bytes.readBigUInt64BE(32);
        const entry = u16(54),
          count = u16(56);
        Object.assign(header, {
          machine: u16(18),
          programHeaderOffset: String(offset),
          programHeaderCount: count,
        });
        if (
          count &&
          (entry < 56 || offset < 64n || count === 65535 || offset + BigInt(entry * count) > size)
        )
          warnings.push('ELF 程序头表无效或不支持其扩展计数。');
        else {
          if (count > 4096) warnings.push('只读取前 4096 个 ELF 程序头。');
          for (let i = 0; i < Math.min(count, 4096); i++) {
            signal.throwIfAborted();
            const h = await exact(file, 56, offset + BigInt(entry * i));
            if ((le ? h.readUInt32LE(0) : h.readUInt32BE(0)) !== 1) continue;
            const u64 = (p: number) => (le ? h.readBigUInt64LE(p) : h.readBigUInt64BE(p));
            if (u64(32) > u64(40)) {
              if (!warnings.includes('ELF 文件段大于映射段。'))
                warnings.push('ELF 文件段大于映射段。');
              continue;
            }
            // ELF Core p_paddr need not be meaningful; do not infer a physical address.
            segment(u64(8), u64(32), u64(40), { virtualAddress: String(u64(16)) });
          }
        }
      }
    } else warnings.push('检测到 ELF 签名，但未确认是 Core 镜像。');
  } else if (signature === 'PAGEDU64' || signature === 'PAGEDUMP') {
    format = 'windows-dmp';
    const wide = signature === 'PAGEDU64';
    const headSize = wide ? 8192 : 4096;
    header = { signature, bits: wide ? 64 : 32, headerBytes: String(headSize) };
    if (bytes.length < headSize) warnings.push('Windows 崩溃转储头部截断。');
    else {
      const type = bytes.readUInt32LE(wide ? 3992 : 3976);
      const base = wide ? 136 : 100;
      const count = bytes.readUInt32LE(base);
      Object.assign(header, {
        majorVersion: bytes.readUInt32LE(8),
        minorVersion: bytes.readUInt32LE(12),
        directoryTableBase: wide
          ? String(bytes.readBigUInt64LE(16))
          : String(bytes.readUInt32LE(16)),
        machine: bytes.readUInt32LE(wide ? 48 : 32),
        processorCount: bytes.readUInt32LE(wide ? 52 : 36),
        bugCheckCode: bytes.readUInt32LE(wide ? 56 : 40),
        dumpType: type,
        systemTimeFiletime: String(bytes.readBigUInt64LE(wide ? 4008 : 4032)),
      });
      if (type !== 1) warnings.push('仅映射完整转储的物理段；其他转储类型只显示头部。');
      else {
        const step = wide ? 16 : 8;
        const first = base + step;
        const end = wide ? 840 : 800;
        let offset = BigInt(headSize);
        if (!count || first + count * step > end) warnings.push('Windows 物理段表计数无效。');
        else
          for (let p = first; p < first + count * step; p += step) {
            const page = wide ? bytes.readBigUInt64LE(p) : BigInt(bytes.readUInt32LE(p));
            const pages = wide ? bytes.readBigUInt64LE(p + 8) : BigInt(bytes.readUInt32LE(p + 4));
            if (!pages) {
              warnings.push('Windows 物理段表含空段，后续位置未推定。');
              break;
            }
            if (
              !sourceU64.safeParse(String(page * 4096n)).success ||
              !segment(offset, pages * 4096n, pages * 4096n, {
                physicalAddress: String(page * 4096n),
              })
            ) {
              if (!warnings.length) warnings.push('Windows 物理页地址超出 u64 范围。');
              break;
            }
            offset += pages * 4096n;
          }
      }
    }
  } else if (/^(?:hibr|wake)/i.test(signature)) {
    format = 'hiberfil';
    header = { signature: signature.slice(0, 4) };
    warnings.push('仅识别休眠签名；不解压、不推断其内存地址。');
  } else if (raw) {
    format = 'raw';
    warnings.push('RAW 无可验证文件签名；格式由操作者声明，不推定物理基址。');
  } else warnings.push('未识别镜像头部；可做有界文件字节检查。');
  return { format, header, segments, warnings };
}

// Recognize process inventories as text (including truncated reports), not fragments in RAM.
// Reuse the hash pass: report keys can be reordered or far beyond the header.
function processInventory() {
  let decoder: TextDecoder | undefined;
  let possible = true,
    started = false,
    tail = '',
    marker = false;
  return {
    observe(chunk: Buffer) {
      if (!possible) return;
      try {
        if (!decoder) {
          const bom = chunk.length >= 2 ? chunk.readUInt16BE(0) : 0;
          decoder = new TextDecoder(
            bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf-8',
            { fatal: true },
          );
        }
        const text = decoder.decode(chunk, { stream: true });
        // Unescaped control bytes cannot occur anywhere in a JSON document.
        // oxlint-disable-next-line no-control-regex -- Match the exact forbidden control-byte range.
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) {
          possible = false;
          return;
        }
        const content = text.trim();
        if (!content) return;
        if (!started) {
          started = content[0] === '{' || content[0] === '[';
          if (!started) {
            possible = false;
            return;
          }
        }
        if (!marker) {
          const window = tail + text;
          marker = /LovelyWinInspect|"(?:processes|pid|process_id)"/i.test(window);
          tail = window.slice(-16);
        }
      } catch {
        possible = false;
      }
    },
    isDocument() {
      if (!possible || !marker || !decoder) return false;
      try {
        decoder.decode();
        return true;
      } catch {
        return false;
      }
    },
  };
}

export async function inspectMemory(
  path: string,
  raw: boolean,
  roots: string[],
  signal: AbortSignal,
) {
  invariant(
    !normalize(path)
      .split(sep)
      .some((component) => /^mailuo-memory-[a-f0-9-]{36}$/i.test(component)),
    'MEMORY_SOURCE_PATH',
    '内存分析导出目录不能作为原始镜像来源',
  );
  return withMemoryFile(path, roots, undefined, signal, async (file, size) => {
    invariant(size > 0n, 'MEMORY_SOURCE_EMPTY', '内存镜像为空');
    const source = identity(await file.stat({ bigint: true }));
    const head = await probe(file, size, raw, signal);
    const hash = createHash('sha256');
    const document = head.format === 'raw' || head.format === 'unknown' ? processInventory() : null;
    for (let position = 0n; position < size; ) {
      signal.throwIfAborted();
      const chunk = await exact(
        file,
        Number(size - position < BigInt(chunkSize) ? size - position : BigInt(chunkSize)),
        position,
      );
      hash.update(chunk);
      document?.observe(chunk);
      position += BigInt(chunk.length);
    }
    invariant(
      !document?.isDocument(),
      'MEMORY_SOURCE_NOT_IMAGE',
      '检测到报告或进程清单文本，不能登记为内存镜像。WI 报告请从采集报告入口导入。',
    );
    return {
      ...head,
      source,
      size: String(size),
      sha256: hash.digest('hex'),
      name: basename(path),
      path,
    };
  });
}

const indicators =
  /\b(?:https?:\/\/[^\s<>"']{1,253}|(?:[\da-f]{64}|[\da-f]{40}|[\da-f]{32})|(?:\d{1,3}\.){3}\d{1,3}|(?:[\da-z-]+\.)+[a-z]{2,24})\b/gi;
const printable = (byte: number) => byte >= 32 && byte <= 126;
const utf16Printable = Uint8Array.from({ length: 0x10000 }, (_, code) =>
  Number(/^[ \p{L}\p{N}\p{M}\p{P}\p{S}]$/u.test(String.fromCharCode(code))),
);
// Suppress two common false views: pairs of ASCII bytes interpreted as CJK,
// and a one-byte-shifted view of NUL-interleaved ASCII.
function hasWideSignal(value: string) {
  let unicodeSignals = 0,
    asciiUnits = 0;
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    const low = unit & 255,
      high = unit >> 8;
    if (printable(unit)) asciiUnits++;
    else if (low !== 0 && !(printable(low) && printable(high))) unicodeSignals++;
    if (asciiUnits >= 2 || unicodeSignals >= 3) return true;
  }
  return false;
}

export async function scanMemory(
  file: FileHandle,
  size: bigint,
  options: Extract<MemoryRunInput, { plugin: 'ioc-scan' }>['scan'],
  signal: AbortSignal,
) {
  const rows: MemoryRowInput[] = [];
  const scanLength = Number(size < BigInt(options.maxBytes) ? size : BigInt(options.maxBytes));
  const make = (encoding: string, width: number) => {
    let base = 0,
      value = '',
      continued = false;
    const emit = (complete: boolean) => {
      if (value.length < 4 || (continued && value.length <= 256) || rows.length >= memoryMaxRows)
        return;
      const lower = value.toLowerCase();
      const words = options.terms.filter((term) => lower.includes(term.toLowerCase()));
      if (width === 2 && !words.length && !hasWideSignal(value)) return;
      const matches = [
        ...new Set(
          [...value.matchAll(indicators)]
            .map((m) => m[0])
            .filter(
              (candidate) =>
                !/^\d+(?:\.\d+){3}$/.test(candidate) ||
                candidate.split('.').every((n) => Number(n) <= 255),
            ),
        ),
      ];
      rows.push({
        title: (words.length || matches.length ? 'IOC · ' : '') + value.slice(0, 100),
        fileOffset: String(base),
        byteLength: String(width * value.length),
        fields: {
          encoding,
          text: value,
          iocs: matches,
          matchedTerms: words,
          complete: complete && !continued,
        },
      });
    };
    return (byte: number | undefined, at: number, boundary = false) => {
      if (byte !== undefined) {
        if (!value) base = at;
        value += String.fromCharCode(byte);
        if (value.length === 1024) {
          emit(false);
          value = value.slice(-256);
          base = at - width * 255;
          continued = true;
        }
      } else {
        emit(!boundary);
        value = '';
        continued = false;
      }
    };
  };
  const ascii = make('ascii', 1);
  const wide = [make('utf-16le', 2), make('utf-16le', 2)];
  let previous = -1,
    position = 0;
  while (position < scanLength && rows.length < memoryMaxRows) {
    signal.throwIfAborted();
    const bytes = await exact(file, Math.min(chunkSize, scanLength - position), BigInt(position));
    for (const byte of bytes) {
      if (rows.length >= memoryMaxRows) break;
      ascii(printable(byte) ? byte : undefined, position);
      if (position) {
        const code = previous | (byte << 8);
        wide[(position - 1) % 2](utf16Printable[code] ? code : undefined, position - 1);
      }
      previous = byte;
      position++;
    }
  }
  const limited = BigInt(position) < size;
  ascii(undefined, position, limited);
  wide.forEach((flush) => flush(undefined, position, limited));
  const warnings = [
    ...(limited ? [`仅检查镜像前 ${position} 字节（文件大小 ${size} 字节）。`] : []),
    ...(rows.length === memoryMaxRows ? [`字符串结果达到 ${memoryMaxRows} 条上限。`] : []),
  ];
  return { rows, warnings, partial: warnings.length > 0 };
}
