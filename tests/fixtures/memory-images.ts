export const memoryPeerPath = 'tests/fixtures/memory-volatility-peer.mjs';
export const highAddress = '18446744073709551000';
export const ex05Time = '2026-01-01T03:05:06.123456789+03:00';
export const ex05Sha = 'c'.repeat(64);

export function lime(payload: Buffer, physical = BigInt(highAddress)) {
  const head = Buffer.alloc(32);
  head.writeUInt32LE(0x4c694d45);
  head.writeUInt32LE(1, 4);
  head.writeBigUInt64LE(physical, 8);
  head.writeBigUInt64LE(physical + BigInt(payload.length) - 1n, 16);
  return Buffer.concat([head, payload]);
}

export function elfCore(payload: Buffer, littleEndian = true, address = highAddress) {
  const head = Buffer.alloc(120);
  head.set([0x7f, 0x45, 0x4c, 0x46, 2, littleEndian ? 1 : 2, 1]);
  const u16 = (v: number, offset: number) =>
    littleEndian ? head.writeUInt16LE(v, offset) : head.writeUInt16BE(v, offset);
  const u64 = (v: bigint, offset: number) =>
    littleEndian ? head.writeBigUInt64LE(v, offset) : head.writeBigUInt64BE(v, offset);
  u16(4, 16);
  u16(0x3e, 18);
  u64(64n, 32);
  u16(64, 52);
  u16(56, 54);
  u16(1, 56);
  if (littleEndian) head.writeUInt32LE(1, 64);
  else head.writeUInt32BE(1, 64);
  u64(120n, 72);
  u64(BigInt(address), 80);
  u64(BigInt(payload.length), 96);
  u64(BigInt(payload.length + 16), 104);
  return Buffer.concat([head, payload]);
}

export function crashDump(wide = true) {
  const headerBytes = wide ? 8192 : 4096;
  const head = Buffer.alloc(headerBytes + 4096);
  head.write(wide ? 'PAGEDU64' : 'PAGEDUMP');
  head.writeUInt32LE(15, 8);
  if (wide) head.writeBigUInt64LE(BigInt(highAddress), 16);
  else head.writeUInt32LE(0x1000, 16);
  head.writeUInt32LE(wide ? 0x8664 : 0x14c, wide ? 48 : 32);
  head.writeUInt32LE(1, wide ? 3992 : 3976);
  head.writeUInt32LE(1, wide ? 136 : 100);
  if (wide) {
    head.writeBigUInt64LE(1n, 144);
    head.writeBigUInt64LE(32n, 152);
    head.writeBigUInt64LE(1n, 160);
  } else {
    head.writeUInt32LE(1, 104);
    head.writeUInt32LE(32, 108);
    head.writeUInt32LE(1, 112);
  }
  head.write('SYNTHETIC-CRASH.EXAMPLE', headerBytes);
  return head;
}
