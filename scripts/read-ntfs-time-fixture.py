"""Read the checked-in NTFS test fixture's MFT and directory index independently."""
from datetime import datetime, timezone
import json
import struct
import sys

import pytsk3


def timestamp(ticks):
    seconds, fraction = divmod(ticks, 10_000_000)
    utc = datetime.fromtimestamp(seconds - 11_644_473_600, timezone.utc)
    return f'{utc:%Y-%m-%dT%H:%M:%S}.{fraction * 100:09d}+00:00'


fs = pytsk3.FS_Info(pytsk3.Img_Info(sys.argv[1]))
file = fs.open(path='/1000-bytes-file')
result = {}
for attr in file:
    if attr.info.type not in (0x10, 0x30):
        continue
    data = file.read_random(0, attr.info.size, attr.info.type, attr.info.id)
    standard = attr.info.type == 0x10
    result['standardInformation' if standard else 'mftFileName'] = timestamp(
        struct.unpack_from('<Q', data, 8 if standard else 16)[0]
    )
root = fs.open(path='/')
allocation, = [a for a in root if a.info.type == 0xa0 and a.info.name == b'$I30']
index = bytearray(root.read_random(0, allocation.info.size, 0xa0, allocation.info.id))
# This fixture uses a single 4096-byte index block and 512-byte sectors.
assert len(index) == 4096 and index[:4] == b'INDX'
usa, count = struct.unpack_from('<HH', index, 4)
assert count == len(index) // 512 + 1
for i in range(1, count):
    end = i * 512
    assert index[end - 2:end] == index[usa:usa + 2]
    index[end - 2:end] = index[usa + i * 2:usa + i * 2 + 2]
start, used = struct.unpack_from('<II', index, 24)
pos = 24 + start
while pos < 24 + used:
    ref, size, key_size, flags = struct.unpack_from('<QHHH', index, pos)
    if flags & 2:
        break
    assert size >= 16 + key_size and pos + size <= 24 + used
    key = index[pos + 16:pos + 16 + key_size]
    if ref & ((1 << 48) - 1) == file.info.meta.addr:
        name = key[66:66 + key[64] * 2].decode('utf-16le')
        if name == '1000-bytes-file':
            result['directoryIndex'] = timestamp(struct.unpack_from('<Q', key, 16)[0])
            break
    pos += size
assert result['directoryIndex'] != result['mftFileName']
print(json.dumps(result))
