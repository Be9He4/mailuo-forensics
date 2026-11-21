/** Invented 1.44 MiB FAT12 volumes in an MBR; never reads a physical device. */
export function syntheticFat12(contents: Buffer[]): Buffer {
  const starts = contents.map((_, i) => 2048 + i * 4096);
  const disk = Buffer.alloc((starts.at(-1)! + 2880) * 512);
  disk.set([0x55, 0xaa], 510);
  contents.forEach((known, i) => {
    const volume = Buffer.alloc(2880 * 512);
    volume.set([0xeb, 0x3c, 0x90]);
    volume.write('MAILUO  ', 3);
    volume.writeUInt16LE(512, 11);
    volume[13] = 1;
    volume.writeUInt16LE(1, 14);
    volume[16] = 2;
    volume.writeUInt16LE(224, 17);
    volume.writeUInt16LE(2880, 19);
    volume[21] = 0xf0;
    volume.writeUInt16LE(9, 22);
    volume.writeUInt16LE(18, 24);
    volume.writeUInt16LE(2, 26);
    volume.writeUInt32LE(starts[i], 28);
    volume[38] = 0x29;
    volume.writeUInt32LE(0x03000000 + i, 39);
    volume.write('MAILUO TEST', 43);
    volume.write('FAT12   ', 54);
    volume.set([0x55, 0xaa], 510);
    for (const sector of [1, 10]) volume.set([0xf0, 0xff, 0xff, 0xff, 0x0f], sector * 512);
    const entry = 19 * 512;
    volume.write('KNOWN   TXT', entry);
    volume[entry + 11] = 0x20;
    volume.writeUInt16LE(2, entry + 26);
    volume.writeUInt32LE(known.length, entry + 28);
    known.copy(volume, 33 * 512);
    const p = 446 + i * 16;
    disk[p + 4] = 1;
    disk.writeUInt32LE(starts[i], p + 8);
    disk.writeUInt32LE(2880, p + 12);
    volume.copy(disk, starts[i] * 512);
  });
  return disk;
}
