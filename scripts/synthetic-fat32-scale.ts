import assert from 'node:assert/strict';
import { open } from 'node:fs/promises';

export const filesPerDirectory = 1000;
export const scaleName = (ordinal: number) => `S${String(ordinal).padStart(7, '0')}.DAT`;
export const scaleDirectory = (ordinal: number) => `D${String(ordinal).padStart(7, '0')}`;

/** Deterministic MBR/FAT32 image with empty short-name files and one cluster per sector. */
export async function makeScaleFat32(path: string, directories: number) {
  assert(Number.isInteger(directories) && directories >= 1 && directories <= 1000);
  const sectorSize = 512;
  const start = 2048;
  const sectors = 262144;
  const reserved = 32;
  const fatSectors = 2048;
  const dataStart = start + reserved + 2 * fatSectors;
  const fat = Buffer.alloc(fatSectors * sectorSize);
  fat.writeUInt32LE(0x0ffffff8, 0);
  fat.writeUInt32LE(0x0fffffff, 4);
  let nextCluster = 2;
  const chain = (entries: number) => {
    const count = Math.ceil(((entries + 1) * 32) / sectorSize);
    const first = nextCluster;
    for (let index = 0; index < count; index++) {
      fat.writeUInt32LE(index === count - 1 ? 0x0fffffff : nextCluster + 1, nextCluster * 4);
      nextCluster++;
    }
    return { first, bytes: Buffer.alloc(count * sectorSize) };
  };
  const entry = (
    data: Buffer,
    index: number,
    name: string,
    extension: string,
    attr: number,
    cluster: number,
  ) => {
    const offset = index * 32;
    data.write(name.padEnd(8) + extension.padEnd(3), offset, 11, 'ascii');
    data[offset + 11] = attr;
    for (const field of [16, 18, 24]) data.writeUInt16LE(0x5821, offset + field);
    data.writeUInt16LE(cluster >>> 16, offset + 20);
    data.writeUInt16LE(cluster & 0xffff, offset + 26);
  };
  const disk = await open(path, 'wx');
  const write = async (bytes: Buffer, sector: number) => {
    const result = await disk.write(bytes, 0, bytes.length, sector * sectorSize);
    assert.equal(result.bytesWritten, bytes.length);
  };
  try {
    await disk.truncate((start + sectors) * sectorSize);
    const mbr = Buffer.alloc(sectorSize);
    mbr[450] = 0x0c;
    mbr.writeUInt32LE(start, 454);
    mbr.writeUInt32LE(sectors, 458);
    mbr.writeUInt16LE(0xaa55, 510);
    await write(mbr, 0);
    const boot = Buffer.alloc(sectorSize);
    boot.set([0xeb, 0x58, 0x90]);
    boot.write('MAILUO  ', 3);
    boot.writeUInt16LE(sectorSize, 11);
    boot[13] = 1;
    boot.writeUInt16LE(reserved, 14);
    boot[16] = 2;
    boot[21] = 0xf8;
    boot.writeUInt16LE(63, 24);
    boot.writeUInt16LE(255, 26);
    boot.writeUInt32LE(start, 28);
    boot.writeUInt32LE(sectors, 32);
    boot.writeUInt32LE(fatSectors, 36);
    boot.writeUInt32LE(2, 44);
    boot.writeUInt16LE(1, 48);
    boot.writeUInt16LE(6, 50);
    boot[64] = 0x80;
    boot[66] = 0x29;
    boot.writeUInt32LE(0x4d53434c, 67);
    boot.write('MAILUOSCALE', 71);
    boot.write('FAT32   ', 82);
    boot.writeUInt16LE(0xaa55, 510);
    const fsinfo = Buffer.alloc(sectorSize);
    fsinfo.writeUInt32LE(0x41615252, 0);
    fsinfo.writeUInt32LE(0x61417272, 484);
    fsinfo.writeUInt32LE(0xffffffff, 488);
    fsinfo.writeUInt32LE(0xffffffff, 492);
    fsinfo.writeUInt32LE(0xaa550000, 508);
    for (const offset of [0, 6]) {
      await write(boot, start + offset);
      await write(fsinfo, start + offset + 1);
    }
    const root = chain(directories);
    for (let folder = 0; folder < directories; folder++) {
      const dir = chain(filesPerDirectory + 2);
      entry(root.bytes, folder, scaleDirectory(folder), '', 0x10, dir.first);
      entry(dir.bytes, 0, '.', '', 0x10, dir.first);
      entry(dir.bytes, 1, '..', '', 0x10, 0);
      for (let item = 0; item < filesPerDirectory; item++) {
        const name = scaleName(folder * filesPerDirectory + item).slice(0, 8);
        entry(dir.bytes, item + 2, name, 'DAT', 0x20, 0);
      }
      await write(dir.bytes, dataStart + dir.first - 2);
    }
    assert(nextCluster - 2 < sectors - reserved - 2 * fatSectors);
    await write(root.bytes, dataStart + root.first - 2);
    await write(fat, start + reserved);
    await write(fat, start + reserved + fatSectors);
    await disk.sync();
  } finally {
    await disk.close();
  }
}
