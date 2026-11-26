import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { syntheticFat12 } from './synthetic-fat12';

export async function sha256(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 }))
    hash.update(chunk);
  return hash.digest('hex');
}

export async function writeMediaFixtures(source: string) {
  const image = join(source, 'sample.png');
  await writeFile(
    image,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAAAAADhZOFXAAAAIUlEQVQIHQXBAQEAAACCoPg/2sCSJEksSZLEkiRJLEmS5IEYIAWfzLNdAAAAAElFTkSuQmCC',
      'base64',
    ),
  );
  const media = join(source, 'tone.wav');
  const wav = Buffer.alloc(44 + 800);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM mono, 8 kHz, 8 bits.
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(800, 40);
  for (let i = 44; i < wav.length; i++)
    wav[i] = 128 + Math.round(48 * Math.sin((i * Math.PI) / 10));
  await writeFile(media, wav);
  return { image, media };
}

// EWF v1 sections use Adler-32 over headers and table entries. Only the selected
// data sector's zlib header changes; partition and filesystem metadata stay readable.
export function syntheticFaultEwf(payload: Buffer, bad: boolean): Buffer {
  function adler(bytes: Uint8Array) {
    let a = 1,
      b = 0;
    for (const byte of bytes) {
      a = (a + byte) % 65521;
      b = (b + a) % 65521;
    }
    return ((b << 16) | a) >>> 0;
  }
  const sectorSize = 512;
  const disk = syntheticFat12([payload]);
  const count = disk.length / sectorSize;
  const volume = Buffer.alloc(1052);
  volume[0] = 1;
  volume.writeUInt32LE(count, 4);
  volume.writeUInt32LE(1, 8);
  volume.writeUInt32LE(sectorSize, 12);
  volume.writeBigUInt64LE(BigInt(count), 16);
  volume[52] = 1;
  volume.writeUInt32LE(adler(volume.subarray(0, -4)), volume.length - 4);
  const header = Buffer.from([0x45, 0x56, 0x46, 0x09, 0x0d, 0x0a, 0xff, 0x00, 1, 1, 0, 0, 0]);
  const dataStart = header.length + 76 + volume.length + 76;
  const table = Buffer.alloc(24 + count * 4 + 4);
  table.writeUInt32LE(count, 0);
  table.writeBigUInt64LE(BigInt(dataStart), 8);
  table.writeUInt32LE(adler(table.subarray(0, 20)), 20);
  let nextChunk = 0;
  const chunks = Array.from({ length: count }, (_, i) => {
    const compressed = deflateSync(disk.subarray(i * sectorSize, (i + 1) * sectorSize));
    if (bad && i === 2048 + 33) compressed[0] = 0;
    table.writeUInt32LE(0x8000_0000 + nextChunk, 24 + i * 4);
    nextChunk += compressed.length;
    return compressed;
  });
  table.writeUInt32LE(adler(table.subarray(24, -4)), table.length - 4);
  const sections = [header];
  let offset = header.length;
  function append(kind: string, bytes = Buffer.alloc(0)) {
    const desc = Buffer.alloc(76);
    const length = desc.length + bytes.length;
    desc.write(kind, 0);
    desc.writeBigUInt64LE(BigInt(kind === 'done' ? offset : offset + length), 16);
    desc.writeBigUInt64LE(BigInt(length), 24);
    desc.writeUInt32LE(adler(desc.subarray(0, 72)), 72);
    sections.push(desc, bytes);
    offset += length;
  }
  append('volume', volume);
  append('sectors', Buffer.concat(chunks));
  append('table', table);
  append('table2', table);
  append('done');
  return Buffer.concat(sections);
}
