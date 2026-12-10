import type { NativeReply as Reply } from '@domain/native-result';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open as openFile } from 'node:fs/promises';
import { win32 } from 'node:path';
import { z } from 'zod';
import {
  derivedImage,
  encryptedVolume,
  filevaultInventory,
  manualRaid,
  raidStack,
  shadowCopies,
  vmkScan,
  vmkUnlock,
  type EvidenceRecord,
  type RaidCryptoRequest,
  type SourceView,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { LovelyCarveSession } from './lovelycarve';
import { checkedNativeReply as checked } from './native-reply';

export const cryptoTimeout = 30 * 60_000;
type Image = z.output<typeof derivedImage>;
type View = {
  opened: Image;
  view: SourceView;
  selectedVolume?: string;
  bde?: Map<number, { locked: boolean; metadata: unknown }>;
};
export type DerivedSession = {
  session: LovelyCarveSession;
  sources: EvidenceRecord[];
  parent?: Image;
  views: View[];
};
export type DerivedKind = 'raid' | 'shadow-copy' | 'encrypted-unlocked' | 'bitlocker-unlocked';
type Run = Exclude<
  RaidCryptoRequest,
  {
    operation: 'evidence.derivedViews' | 'evidence.selectDerivedView' | 'bitlocker.exportDecrypted';
  }
>;

export function raidCryptoSourceIds(action: Run) {
  switch (action.operation) {
    case 'raid.detect':
      return action.memberEvidenceIds;
    case 'raid.assemble':
      return action.geometry.memberEvidenceIds.filter((id) => id !== null);
    case 'bitlocker.scanVmks':
      return [action.memoryEvidenceId];
    case 'encryptedVolumes.unlock':
    case 'filevault.inspect':
      return action.options.plistEvidenceId ? [action.options.plistEvidenceId] : [];
    default:
      return [];
  }
}

export function assertRaidCryptoFile(record: EvidenceRecord, caseId: string) {
  invariant(record.caseId === caseId, 'CASE_EVIDENCE', '来源检材不属于当前案件');
  invariant(!record.detachedAt, 'EVIDENCE_DETACHED', '来源检材已移除登记');
  invariant(
    record.kind === 'native' && record.sourceFingerprint?.kind === 'file',
    'NATIVE_FILE_REQUIRED',
    '请选择指纹已登记的原生普通文件',
  );
  invariant(
    !/^\/(?:dev|proc|sys)(?:\/|$)/.test(record.sourcePath) &&
      (process.platform !== 'win32' ||
        (!/^\\\\[.?]\\/.test(record.sourcePath) &&
          !record.sourcePath.slice(win32.parse(record.sourcePath).root.length).includes(':'))),
    'UNSAFE_PATH',
    '不接受设备、系统虚拟文件或备用数据流',
  );
}

async function withFileSource<T>(
  record: EvidenceRecord,
  use: (path: string) => Promise<T>,
): Promise<T> {
  if (process.platform !== 'linux') return use(record.sourcePath);
  // Bind the native path-only API to the already checked ordinary file,
  // rather than letting a concurrent rename or symlink replace the input.
  const handle = await openFile(
    record.sourcePath,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const actual = await handle.stat({ bigint: true });
    const fp = record.sourceFingerprint!;
    invariant(
      actual.isFile() &&
        actual.dev.toString() === fp.device &&
        actual.ino.toString() === fp.fileId &&
        actual.size.toString() === fp.size &&
        actual.mtimeNs.toString() === fp.mtimeNs,
      'SOURCE_CHANGED',
      '文件句柄与登记身份不符',
    );
    return await use(`/proc/${process.pid}/fd/${handle.fd}`);
  } finally {
    await handle.close();
  }
}

function withOptions<T>(
  options: { partitionId?: number; offset?: string; length?: string; plistEvidenceId?: string },
  sources: Map<string, EvidenceRecord>,
  use: (options: Record<string, unknown>) => Promise<T>,
): Promise<T> {
  const { offset, length, plistEvidenceId, ...rest } = options;
  const args = {
    ...rest,
    offset: offset === undefined ? undefined : BigInt(offset),
    length: length === undefined ? undefined : BigInt(length),
  };
  return plistEvidenceId
    ? withFileSource(sources.get(plistEvidenceId)!, (path) =>
        use({ ...args, encryptedRootPlistPath: path }),
      )
    : use(args);
}

/** Shared LC-107 wire validation; the EX05 caller uses an isolated read-only session. */
export async function scanNativeVmks(
  call: (args: { partitionId: number; memoryPath: string }) => Promise<unknown>,
  partitionId: number,
  memoryPath: string,
) {
  const found = checked(vmkScan, await call({ partitionId, memoryPath }));
  invariant(found.partitionId === partitionId, 'ENGINE_SCHEMA', 'VMK 扫描回执的分区不匹配');
  return found;
}

export async function runRaidCrypto(
  action: Run,
  context: {
    sources: Map<string, EvidenceRecord>;
    main: LovelyCarveSession;
    rootId: string;
    sessionFor: (kind: DerivedKind, reuse?: boolean) => Promise<DerivedSession>;
    activate: (kind: DerivedKind, bundle: DerivedSession, selected: View) => void;
    assertCurrent: () => void;
  },
): Promise<unknown> {
  const { rootId, sources, sessionFor, activate, assertCurrent } = context;
  const call = (session: LovelyCarveSession, cmd: string, args: Record<string, unknown>) =>
    session.request(cmd, args, cryptoTimeout, { assertCurrent });
  const rootCall = (cmd: string, args: Record<string, unknown>) =>
    call(context.main, cmd, { imageId: rootId, ...args });
  const part = (args: { partitionId: number }) => ({ partitionId: args.partitionId });
  const open = async (session: LovelyCarveSession, source: EvidenceRecord) =>
    checked(derivedImage, await call(session, 'images open', { path: source.sourcePath }));
  function view(
    kind: DerivedKind,
    opened: Image,
    label: string,
    extra: Partial<SourceView> = {},
  ): SourceView {
    return { kind, imageId: opened.id, id: randomUUID(), parentImageId: rootId, label, ...extra };
  }

  switch (action.operation) {
    case 'filevault.inspect':
      return checked(
        filevaultInventory,
        await withOptions(action.options, sources, (options) =>
          rootCall('filevault get', { options }),
        ),
      ) satisfies Reply<typeof action.operation>;
    case 'bitlocker.scanVmks': {
      return withFileSource(sources.get(action.memoryEvidenceId)!, (memoryPath) =>
        scanNativeVmks(
          (args) => rootCall('bitlocker vmks scan', args),
          action.partitionId,
          memoryPath,
        ),
      ) satisfies Reply<typeof action.operation>;
    }
    case 'encryptedVolumes.unlock': {
      const kind = 'encrypted-unlocked';
      const bundle = await sessionFor(kind);
      let result: z.output<typeof encryptedVolume>;
      try {
        result = checked(
          encryptedVolume,
          await withOptions(action.options, sources, (options) =>
            call(bundle.session, 'encrypted-volumes unlock', {
              imageId: bundle.parent!.id,
              options,
            }),
          ),
        );
      } catch (error) {
        throw sensitiveError(error, '容器解锁失败，请核对凭据、格式和源范围');
      }
      const { image, scheme, volumeKey, sourceOffset, sourceLength } = result;
      invariant(
        scheme === action.options.scheme &&
          (action.options.target === 'sourcePartition'
            ? image.id === bundle.parent!.id && !!volumeKey
            : image.id !== bundle.parent!.id && !volumeKey),
        'ENGINE_SCHEMA',
        '解锁回执与请求的视图模式不符',
      );
      activate(kind, bundle, {
        opened: image,
        selectedVolume: volumeKey,
        view: view(kind, image, scheme.toUpperCase(), {
          encrypted: { scheme, sourceOffset, sourceLength, volumeKey },
        }),
      });
      return result satisfies Reply<typeof action.operation>;
    }
    case 'shadowCopies.list': {
      const bundle = await sessionFor('shadow-copy', true);
      return checked(
        shadowCopies,
        await call(bundle.session, 'shadow-copies list', { imageId: bundle.parent!.id }),
      ) satisfies Reply<typeof action.operation>;
    }
    case 'shadowCopies.open': {
      const kind = 'shadow-copy';
      const bundle = await sessionFor(kind, true);
      const image = checked(
        derivedImage,
        await call(bundle.session, 'shadow-copies open', {
          imageId: bundle.parent!.id,
          ...part(action),
          index: action.index,
        }),
      );
      const origin = image.shadowCopy;
      invariant(
        origin?.parentImageId === bundle.parent!.id &&
          origin.partitionId === action.partitionId &&
          origin.index === action.index &&
          image.id !== bundle.parent!.id,
        'ENGINE_SCHEMA',
        '卷影副本回执与所选分区和序号不符',
      );
      const { parentImageId: _, ...shadowCopy } = origin;
      const selected = bundle.views.find((v) => v.opened.id === image.id) ?? {
        opened: image,
        view: view(kind, image, `卷影副本 ${origin.partitionId} / ${origin.index}`, { shadowCopy }),
      };
      activate(kind, bundle, selected);
      return image satisfies Reply<typeof action.operation>;
    }
    case 'bitlocker.unlockVmk': {
      const kind = 'bitlocker-unlocked';
      const bundle = await sessionFor(kind);
      const imageId = bundle.parent!.id;
      const metadata = await call(bundle.session, 'bitlocker metadata get', {
        imageId,
        ...part(action),
      });
      let result: z.output<typeof vmkUnlock>;
      try {
        result = checked(
          vmkUnlock,
          await call(bundle.session, 'bitlocker vmks unlock', {
            imageId,
            ...part(action),
            vmkHex: action.vmkHex,
          }),
        );
      } catch (error) {
        throw sensitiveError(error, 'VMK 解锁失败，请核对密钥与分区');
      }
      const bde = new Map([[action.partitionId, { locked: false, metadata }]]);
      activate(kind, bundle, {
        opened: bundle.parent!,
        bde,
        selectedVolume: `part:${action.partitionId}`,
        view: view(kind, bundle.parent!, `BitLocker 明文分区 ${action.partitionId}`),
      });
      return result satisfies Reply<typeof action.operation>;
    }
    case 'raid.detect':
    case 'raid.assemble': {
      const kind = 'raid';
      const bundle = await sessionFor(kind);
      const members = new Map<string, string>();
      for (const [evidenceId, record] of sources) {
        const image = await open(bundle.session, record);
        invariant(
          ![...members.values()].includes(image.id),
          'RAID_MEMBER',
          '成员不能重复指向同一原生镜像',
        );
        members.set(evidenceId, image.id);
      }
      const memberImageEvidenceIds = Object.fromEntries(
        [...members].map(([evidenceId, imageId]) => [imageId, evidenceId]),
      );
      const fetchView = async (
        imageId: string,
        label: string,
        raid: NonNullable<SourceView['raid']>,
      ): Promise<View> => {
        invariant(
          ![...members.values()].includes(imageId),
          'ENGINE_SCHEMA',
          '阵列回执错误地引用了成员原盘',
        );
        const opened = checked(derivedImage, await call(bundle.session, 'images get', { imageId }));
        invariant(opened.id === imageId, 'ENGINE_SCHEMA', '阵列镜像 ID 不符');
        return { opened, view: view(kind, opened, label, { raid }) };
      };
      if (action.operation === 'raid.assemble') {
        const geometry = action.geometry;
        const report = checked(
          manualRaid,
          await call(bundle.session, 'raid assemble', {
            params: {
              member_image_ids: geometry.memberEvidenceIds.map((id) =>
                id ? members.get(id)! : '',
              ),
              level: geometry.level,
              layout: geometry.layout,
              chunk_sectors: geometry.chunkSectors,
              data_offset_sectors: BigInt(geometry.dataOffsetSectors),
              missing_slots: geometry.missingSlots,
            },
          }),
        );
        const selected = await fetchView(report.imageId, `手工 RAID ${geometry.level}`, {
          memberEvidenceIds: geometry.memberEvidenceIds,
          memberImageEvidenceIds,
          geometry,
          basis: 'manual',
        });
        invariant(
          selected.opened.sizeBytes === report.sizeBytes,
          'ENGINE_SCHEMA',
          '阵列字节数不符',
        );
        activate(kind, bundle, selected);
        return report satisfies Reply<typeof action.operation>;
      }
      const report = checked(
        raidStack,
        await call(bundle.session, 'raid detect', { degradedSets: action.degradedSets }),
      );
      const memberEvidenceIds = [...members.keys()];
      for (const array of report.arrays) {
        if (array.assembledImageId)
          bundle.views.push(
            await fetchView(array.assembledImageId, array.setName || array.setUuid, {
              memberEvidenceIds,
              memberImageEvidenceIds,
              basis: array.heuristic ? 'heuristic' : 'metadata',
              geometry: array,
            }),
          );
      }
      for (const vg of report.volumeGroups) {
        for (const lv of vg.logicalVolumes) {
          if (lv.assembledImageId)
            bundle.views.push(
              await fetchView(lv.assembledImageId, lv.name, {
                memberEvidenceIds,
                memberImageEvidenceIds,
                basis: 'lvm',
                geometry: { vgUuid: vg.vgUuid, ...lv },
              }),
            );
        }
      }
      if (bundle.views.length) activate(kind, bundle, bundle.views[0]!);
      return report satisfies Reply<typeof action.operation>;
    }
  }
}

function sensitiveError(error: unknown, message: string) {
  const code = error instanceof AppError ? error.code : 'UNLOCK_FAILED';
  return new AppError(code, message);
}
