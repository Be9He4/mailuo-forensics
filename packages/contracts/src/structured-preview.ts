import { z } from 'zod';
import type { NativeSource } from './index';
import { sourceU64, type SourceRef } from './source-ref';

export const zipMemberReadLimit = 1024 * 1024;
export const zipMemberMaxBytesSchema = z.number().int().min(1).max(zipMemberReadLimit);
export const zipMemberPathSchema = z
  .string()
  .min(1)
  .refine(
    (path) =>
      !path.startsWith('/') &&
      !path.endsWith('/') &&
      !path.includes('\\') &&
      !path.includes('\0') &&
      !path.split('/').includes('..'),
    '请选择归档列表所示的成员路径',
  );

const target = { evidenceId: z.string().uuid(), path: z.string().min(1).max(4096) };
export const structuredPreviewRequests = [
  z.object({ operation: z.literal('files.binary'), ...target }),
  z.object({ operation: z.literal('files.gguf'), ...target }),
  z.object({ operation: z.literal('files.zip'), ...target }),
  z.object({ operation: z.literal('files.vimSwap'), ...target }),
  z.object({
    operation: z.literal('files.zipMember'),
    ...target,
    memberPath: zipMemberPathSchema,
    maxBytes: zipMemberMaxBytesSchema.default(zipMemberReadLimit),
  }),
] as const;

type StructuredRequest = z.infer<(typeof structuredPreviewRequests)[number]>;
type WithoutTarget<T> = T extends StructuredRequest ? Omit<T, 'evidenceId' | 'path'> : never;
export type StructuredPreviewRequest = WithoutTarget<StructuredRequest>;
export type StructuredFormat = Exclude<StructuredRequest['operation'], 'files.zipMember'>;

// JSONL's lossless parser has already preserved oversized integer tokens as strings.
// Fixed native hex address fields also become decimal; textual metadata is untouched.
const u32 = z.number().int().min(0).max(0xffffffff);
const u64 = z.union([z.number().int().nonnegative(), sourceU64]).transform(String);
const hexU64 = z
  .string()
  .regex(/^0x[\da-f]{1,16}(?![\s\S])/i)
  .transform((v) => BigInt(v).toString());
const text = z.string();
const texts = z.array(text);
const flag = z.boolean();
const record = <T extends z.ZodRawShape>(shape: T) => z.object(shape).passthrough();
const section = { name: text, offset: u64, size: u64, entropy: z.number().nullable() };
const binary = { format: text, fileSize: u64, truncated: flag, parseWarnings: texts };

export const binaryPreviewSchema = z.discriminatedUnion('kind', [
  record({
    ...binary,
    kind: z.literal('elf'),
    endianness: text,
    machine: u32,
    machineLabel: text,
    osAbi: u32,
    osAbiLabel: text,
    elfType: text,
    isPie: flag,
    entry: hexU64,
    interpreter: text.nullable(),
    soname: text.nullable(),
    needed: texts,
    rpaths: texts,
    runpaths: texts,
    buildId: text.nullable(),
    securityFlags: texts,
    programHeaders: z.array(
      record({ ptype: text, perms: text, offset: u64, vaddr: hexU64, filesz: u64, memsz: u64 }),
    ),
    sections: z.array(record({ ...section, shType: text, flags: text, addr: hexU64 })),
    symbolSummary: record({
      dynsymCount: u64,
      symtabCount: u64,
      stripped: flag,
      exported: texts,
      imported: texts,
      exportedTruncated: flag,
      importedTruncated: flag,
    }),
  }),
  record({
    ...binary,
    kind: z.literal('macho'),
    isFat: flag,
    arches: z.array(record({ cpuLabel: text, offset: u64, size: u64 })),
    cpu: u32,
    cpuLabel: text,
    filetype: u32,
    filetypeLabel: text,
    flags: texts,
    entry: hexU64,
    uuid: text.nullable(),
    minOs: text.nullable(),
    libs: texts,
    loadCommands: z.array(record({ name: text, count: u64 })),
    segments: z.array(
      record({
        name: text,
        vmaddr: hexU64,
        vmsize: u64,
        fileoff: u64,
        filesize: u64,
        initprot: text,
        maxprot: text,
        nsects: u32,
        sections: z.array(record({ ...section, segname: text, addr: hexU64 })),
      }),
    ),
    symbolSummary: record({
      total: u64,
      defined: u64,
      undefined: u64,
      stripped: flag,
      truncated: flag,
    }),
    codeSignature: flag,
    encrypted: flag,
  }),
  record({
    ...binary,
    kind: z.literal('pe'),
    machine: u32,
    machineLabel: text,
    timestamp: u32,
    timestampUtc: text.nullable(),
    characteristics: u32,
    characteristicFlags: texts,
    subsystem: u32,
    subsystemLabel: text,
    dllCharacteristics: u32,
    dllCharacteristicFlags: texts,
    entryPoint: u64,
    entrySection: text.nullable(),
    imageBase: hexU64,
    sizeOfImage: u64,
    sizeOfHeaders: u64,
    checksum: u32,
    linkerVersion: text,
    osVersion: text,
    subsystemVersion: text,
    isDll: flag,
    isDotnet: flag,
    isSigned: flag,
    dataDirectories: z.array(record({ name: text, rva: u64, size: u64 })),
    sections: z.array(
      record({
        name: text,
        virtualAddress: u64,
        virtualSize: u64,
        rawOffset: u64,
        rawSize: u64,
        characteristics: u32,
        perms: text,
        isCode: flag,
        entropy: z.number().nullable(),
      }),
    ),
    imports: z.array(record({ dll: text, delayed: flag, functions: texts, total: u64 })),
    exports: record({
      dllName: text.nullable(),
      total: u64,
      entries: z.array(
        record({
          ordinal: u32,
          name: text.nullable(),
          rva: u64,
          forwarder: text.nullable(),
        }),
      ),
    }).nullable(),
    debug: z.array(
      record({
        kind: text,
        timestampUtc: text.nullable(),
        pdbPath: text.nullable(),
        guid: text.nullable(),
        age: u32.nullable(),
      }),
    ),
    versionInfo: record({
      fileVersion: text.nullable(),
      productVersion: text.nullable(),
      strings: z.array(record({ key: text, value: text })),
      translations: texts,
    }).nullable(),
    overlay: record({ offset: u64, size: u64 }).nullable(),
  }),
  record({
    ...binary,
    kind: z.literal('archive'),
    memberCount: u64,
    totalSymbols: u64,
    members: z.array(
      record({ name: text, size: u64, dataOffset: hexU64, symbolCount: u64, memberFormat: text }),
    ),
  }),
]);

export const ggufPreviewSchema = record({
  version: u32,
  tensorCount: u64,
  metadataKvCount: u64,
  fileSize: u64,
  alignment: u64,
  tensorDataOffset: u64,
  totalParameters: u64,
  architecture: text.nullable(),
  name: text.nullable(),
  fileType: u32.nullable(),
  quantization: text.nullable(),
  tensorsTruncated: flag,
  parseWarnings: texts,
  tensorTypes: z.array(record({ typeName: text, count: u64, parameters: u64 })),
  metadata: z.array(
    record({
      key: text,
      typeName: text,
      value: text,
      arrayLen: u64.nullable(),
      arrayPreview: texts.nullable(),
    }),
  ),
  tensors: z.array(
    record({ name: text, typeName: text, dimensions: z.array(u64), parameters: u64, offset: u64 }),
  ),
});

const zipEntrySchema = record({
  path: zipMemberPathSchema,
  name: text,
  kind: z.enum(['file', 'dir', 'symlink', 'other']),
  size: u64,
  compressedSize: u64,
  method: text,
  encrypted: flag,
  crc32: text.nullable(),
  modified: text.nullable(),
  linkTarget: text.nullable(),
});
export const zipPreviewSchema = record({
  entries: z.array(zipEntrySchema),
  entryCount: u64,
  fileCount: u64,
  dirCount: u64,
  totalUncompressed: u64,
  totalCompressed: u64,
  encryptedCount: u64,
  comment: text.nullable(),
  entriesTruncated: flag,
  truncatedBytes: flag,
  warnings: texts,
});

export const zipMemberWireSchema = record({
  encoding: z.literal('hex'),
  data: text.max(zipMemberReadLimit * 2).regex(/^(?:[0-9a-fA-F]{2})*(?![\s\S])/),
});

export const vimSwapPreviewSchema = record({
  meta: record({
    version: text,
    pageSize: u64,
    mtime: u32,
    mtimeIso: text.nullable(),
    inode: u32,
    pid: u32,
    user: text,
    host: text,
    fname: text,
  }),
  lines: texts,
  bytesRead: u64,
  truncated: flag,
  dataBlockCount: u64,
  pointerBlockCount: u64,
  unknownBlockCount: u64,
  encrypted: flag,
  notes: texts,
});

export type BinaryPreview = z.infer<typeof binaryPreviewSchema>;
export type GgufPreview = z.infer<typeof ggufPreviewSchema>;
export type ZipPreview = z.infer<typeof zipPreviewSchema>;
export type ZipPreviewEntry = z.infer<typeof zipEntrySchema>;
export type VimSwapPreview = z.infer<typeof vimSwapPreviewSchema>;
export type ZipMemberPreview = z.infer<typeof zipMemberWireSchema> & {
  text: string;
  utf8Replaced: boolean;
  bytesRead: number;
  maxBytes: number;
  reachedLimit: boolean;
};

type Report<Operation, Data> = {
  operation: Operation;
  data: Data;
  source: NativeSource;
  sourceRef: SourceRef;
};
export type StructuredPreviewResult =
  | Report<'files.binary', BinaryPreview>
  | Report<'files.gguf', GgufPreview>
  | Report<'files.zip', ZipPreview>
  | Report<'files.zipMember', ZipMemberPreview>
  | Report<'files.vimSwap', VimSwapPreview>;
export type ZipMemberResult = Extract<StructuredPreviewResult, { operation: 'files.zipMember' }>;
