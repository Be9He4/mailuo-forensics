"""Synthesize a deleted resident NTFS record and a signature-only PNG."""
from pathlib import Path
import runpy
import struct
import sys
import zlib

root = Path(sys.argv[1]).resolve(strict=True)
h = runpy.run_path(str(Path(__file__).with_name('make-lc-forensic-fixtures.py')))
disk = bytearray(h['NTFS'].read_bytes())
mft = h['unpack']('Q', disk, 48) * 512
record = h['get_record'](disk, mft, 65)
payload = b'Mailuo deleted NTFS fixture\x00\xff\r\n'
attrs = []
for kind, entry in h['attributes'](record):
    if kind == 0x30:
        old = h['content'](entry)
        name = 'deleted-fixture.bin'
        entry = h['attr'](kind, h['unpack']('H', entry, 14),
                          old[:64] + bytes((len(name), old[65])) + name.encode('utf-16-le'))
    if kind == 0x80:
        entry = h['attr'](kind, h['unpack']('H', entry, 14), payload)
    attrs.append(entry)
struct.pack_into('<H', record, 22, h['unpack']('H', record, 22) & ~1)
h['put_record'](disk, mft, 65, record, attrs)
(root / 'deleted.img').write_bytes(disk)
(root / 'expected.bin').write_bytes(payload)


def chunk(kind, payload):
    return (struct.pack('>I', len(payload)) + kind + payload +
            struct.pack('>I', zlib.crc32(kind + payload)))


png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0))
       + chunk(b'IDAT', zlib.compress((b'\0' + b'\xff\0\0' * 8) * 8)) + chunk(b'IEND', b''))
(root / 'expected.png').write_bytes(png)
offset = 3500 * 512
disk[offset:offset + len(png)] = png
unaligned = 3700 * 512 + 1
disk[unaligned:unaligned + len(png)] = png
(root / 'carve.img').write_bytes(disk)
