"""Three self-owned NTFS images sharing one deleted nonresident data run."""
import json
from pathlib import Path
import runpy
import struct
import sys
import pytsk3

h = runpy.run_path(str(Path(__file__).with_name('make-lc-forensic-fixtures.py')))
root = Path(sys.argv[1]).resolve(strict=True)
disk = bytearray(h['NTFS'].read_bytes())
sector, lcn, inode = 512, 4000, 65
start = sector * lcn
assert len(disk) == 2 * 1024 * 1024
assert h['unpack']('H', disk, 11) == sector and disk[13] == 1
mft = h['unpack']('Q', disk, 48) * sector


def set_data(image, number, cluster, data, *, deleted, name=None):
    count = (len(data) + sector - 1) // sector
    run = bytes((0x21, count)) + struct.pack('<h', cluster) + b'\0'
    record = h['get_record'](image, mft, number)
    attrs = []
    for kind, entry in h['attributes'](record):
        id_ = h['unpack']('H', entry, 14)
        if kind == 0x30:
            value = bytearray(h['content'](entry))
            struct.pack_into('<QQ', value, 40, count * sector, len(data))
            if name is not None:
                value = value[:64] + bytes((len(name), value[65])) + name.encode('utf-16-le')
            entry = h['attr'](kind, id_, value)
        if kind == 0x80:
            header = struct.pack('<IIBBHHHQQHHIQQQ', kind, 72, 1, 0, 0, 0, id_,
                                 0, count - 1, 64, 0, 0, count * sector, len(data), len(data))
            entry = (header + run).ljust(72, b'\0')
        attrs.append(entry)
    if deleted:
        struct.pack_into('<H', record, 22, h['unpack']('H', record, 22) & ~1)
    h['put_record'](image, mft, number, record, attrs)
    offset = cluster * sector
    image[offset:offset + len(data)] = data


def write(name, data):
    with (root / name).open('xb') as handle:
        handle.write(data)
    return root / name


def fs(path):
    return pytsk3.FS_Info(pytsk3.Img_Info(str(path)))


original = bytes((n * 37 + 11) % 256 for n in range(1000))
replacement = bytes((n * 13 + 97) % 256 for n in range(sector))
set_data(disk, inode, lcn, original, deleted=True, name='deleted-nonresident.bin')
complete = write('intact.img', disk)
# The two clusters were unallocated. In the overwritten variant, the live file
# at record 64 now owns the second cluster and the volume bitmap marks it used.
bitmap_record = h['get_record'](disk, mft, 6)
bitmap_attr = next(entry for kind, entry in h['attributes'](bitmap_record) if kind == 0x80)
run = bitmap_attr[h['unpack']('H', bitmap_attr, 32):]
count_bytes, offset_bytes = run[0] & 15, run[0] >> 4
assert count_bytes and offset_bytes
bitmap_lcn = int.from_bytes(run[1 + count_bytes:1 + count_bytes + offset_bytes], 'little', signed=True)
bitmap_byte = bitmap_lcn * sector + (lcn + 1) // 8
assert not disk[bitmap_byte] & ((1 << (lcn % 8)) | (1 << ((lcn + 1) % 8)))
overwritten = bytearray(disk)
set_data(overwritten, 64, lcn + 1, replacement, deleted=False)
overwritten[bitmap_byte] |= 1 << ((lcn + 1) % 8)
mixed = original[:sector] + replacement[:len(original) - sector]
modified = write('overwritten.img', overwritten)
# Physically remove the tail, starting 17 bytes into the second cluster.
available = sector + 17
short = write('short.img', disk[:start + available])
assert short.stat().st_size == start + available < start + len(original)
assert short.read_bytes()[start:] == original[:available]

for path, expected in [(complete, original), (modified, mixed)]:
    volume = fs(path)
    record = volume.open_meta(inode=inode)
    attrs = [a for a in record if a.info.type == pytsk3.TSK_FS_ATTR_TYPE_NTFS_DATA]
    assert len(attrs) == 1 and attrs[0].info.flags & pytsk3.TSK_FS_ATTR_NONRES
    assert record.info.meta.flags & pytsk3.TSK_FS_META_FLAG_UNALLOC
    assert record.info.meta.size == len(original)
    assert record.read_random(0, len(original)) == expected
    bitmap = volume.open_meta(inode=6).read_random(0, sector)
    assert not bitmap[lcn // 8] & (1 << (lcn % 8))
    assert bool(bitmap[(lcn + 1) // 8] & (1 << ((lcn + 1) % 8))) == (path == modified)
    if path == modified:
        live = volume.open_meta(inode=64)
        assert live.info.meta.flags & pytsk3.TSK_FS_META_FLAG_ALLOC
        assert live.read_random(0, sector) == replacement
# Invalid-for-audit bitmap length: restore the same data run but with no
# reliable bit for it. A successful byte export must not imply a clear audit.
bad_bitmap = bytearray(disk)
record = h['get_record'](bad_bitmap, mft, 6)
attrs = []
for kind, entry in h['attributes'](record):
    if kind == 0x80:
        assert entry[8] == 1
        updated = bytearray(entry)
        struct.pack_into('<QQ', updated, 48, 128, 128)
        entry = updated
    attrs.append(entry)
h['put_record'](bad_bitmap, mft, 6, record, attrs)
bitmap_short = write('bitmap-short.img', bad_bitmap)
bitmap_volume = fs(bitmap_short)
assert len(bitmap_volume.open_meta(inode=6).read_random(0, 128)) < lcn // 8
assert bitmap_volume.open_meta(inode=inode).read_random(0, len(original)) == original
write('fixture.json', json.dumps(dict(inode=inode, clusterBytes=sector, lcn=lcn,
     availableBytes=available, original=original.hex(), overwritten=mixed.hex())).encode())
