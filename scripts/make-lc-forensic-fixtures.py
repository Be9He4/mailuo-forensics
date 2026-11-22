"""Build bounded, invented parser and NTFS journal fixtures in a fresh work directory."""
import binascii
import hashlib
import json
import struct
import sys
import zipfile
import zlib
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
NTFS = ROOT / 'third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1'
RECORD_SIZE = 1024
SECTOR_SIZE = 512
MASK48 = (1 << 48) - 1


def unpack(fmt, data, offset):
    return struct.unpack_from('<' + fmt, data, offset)[0]


def align(value):
    return (value + 7) & ~7


def attr(kind, number, content, name=''):
    name_bytes = name.encode('utf-16-le')
    content_offset = align(24 + len(name_bytes))
    attr_len = align(content_offset + len(content))
    header = struct.pack('<IIBBHHHIHBB', kind, attr_len, 0, len(name_bytes) // 2,
                         24 if name else 0, 0, number, len(content), content_offset, 0, 0)
    return (header + name_bytes).ljust(content_offset, b'\0') + content.ljust(attr_len - content_offset, b'\0')


def content(attribute):
    offset = unpack('H', attribute, 20)
    return attribute[offset:offset + unpack('I', attribute, 16)]


def get_record(disk, mft, number):
    offset = mft + RECORD_SIZE * number
    record = bytearray(disk[offset:offset + RECORD_SIZE])
    assert record[:4] == b'FILE' and unpack('I', record, 44) == number
    usa = unpack('H', record, 4)
    assert unpack('H', record, 6) == 3
    for sector in (1, 2):
        tail = sector * SECTOR_SIZE - 2
        assert record[tail:tail + 2] == record[usa:usa + 2]
        record[tail:tail + 2] = record[usa + sector * 2:usa + sector * 2 + 2]
    return record


def attributes(record):
    offset = unpack('H', record, 20)
    while (kind := unpack('I', record, offset)) != 0xffffffff:
        size = unpack('I', record, offset + 4)
        assert size >= 24
        yield kind, bytes(record[offset:offset + size])
        offset += size


def put_record(disk, mft, number, record, attrs):
    start = unpack('H', record, 20)
    body = b''.join(attrs) + b'\xff\xff\xff\xff\0\0\0\0'
    end = start + len(body)
    assert end <= len(record)
    record[start:] = body.ljust(len(record) - start, b'\0')
    struct.pack_into('<I', record, 24, end)
    struct.pack_into('<H', record, 40, max(unpack('H', record, 40), 1 + max(unpack('H', entry, 14) for entry in attrs)))
    usa = unpack('H', record, 4)
    for sector in (1, 2):
        tail = sector * SECTOR_SIZE - 2
        record[usa + sector * 2:usa + sector * 2 + 2] = record[tail:tail + 2]
        record[tail:tail + 2] = record[usa:usa + 2]
    offset = mft + RECORD_SIZE * number
    disk[offset:offset + RECORD_SIZE] = record


def rename_key(key, name):
    assert key[66:].decode('utf-16-le') == '$Quota'
    return key[:64] + bytes((len(name), key[65])) + name.encode('utf-16-le')


def replace_quota_index(index):
    assert unpack('I', index, 0) == 0x30 and index[28] == 0
    start = 16 + unpack('I', index, 16)
    end = 16 + unpack('I', index, 20)
    offset = start
    entries = []
    journal_entry = None
    while offset < end:
        ref, size, key_size, flags = struct.unpack_from('<QHHI', index, offset)
        entry = index[offset:offset + size]
        if ref & MASK48 == 24:
            key = rename_key(entry[16:16 + key_size], '$UsnJrnl')
            length = align(16 + len(key))
            journal_entry = (struct.pack('<QHHI', ref, length, len(key), flags) + key).ljust(length, b'\0')
        elif flags == 2:
            assert journal_entry and offset + size == end
            entries.extend((journal_entry, entry))
        else:
            entries.append(entry)
        offset += size
    result = bytearray(index[:start] + b''.join(entries))
    struct.pack_into('<II', result, 20, len(result) - 16, len(result) - 16)
    return result


def usn_v2(name, usn, reason, seconds):
    utf16 = name.encode('utf-16-le')
    size = align(60 + len(utf16))
    file_ref, parent_ref = (3 << 48) | 65, (1 << 48) | 5
    timestamp = (11_644_473_600 + seconds) * 10_000_000 + 1_234_567
    head = struct.pack('<IHHQQQQIIIIHH', size, 2, 0, file_ref, parent_ref, usn, timestamp,
                       reason, 0, 0, 32, len(utf16), 60)
    return (head + utf16).ljust(size, b'\0')


def make_ntfs(source):
    import pytsk3
    base = NTFS.read_bytes()
    disk = bytearray(base)
    assert disk[3:11] == b'NTFS    ' and unpack('H', disk, 11) == 512 and disk[13] == 1
    assert disk[64] == 2
    mft = unpack('Q', disk, 48) * 512
    mft_data = next(entry for kind, entry in attributes(get_record(disk, mft, 0)) if kind == 0x80)
    runlist = mft_data[unpack('H', mft_data, 32):]
    assert runlist[:4] == b'\x12\xff\x01\x20' and mft == 32 * 512
    assert 66 * RECORD_SIZE <= 511 * SECTOR_SIZE

    extend = get_record(disk, mft, 11)
    put_record(disk, mft, 11, extend, [attr(0x90, 2, replace_quota_index(content(entry)), '$I30')
                                     if kind == 0x90 else entry for kind, entry in attributes(extend)])
    old_quota = get_record(disk, mft, 24)
    quota_attrs = [attr(0x30, 1, rename_key(content(entry), '$UsnJrnl')) if kind == 0x30 else entry
                   for kind, entry in attributes(old_quota) if kind in (0x10, 0x30)]
    put_record(disk, mft, 24, old_quota, quota_attrs)
    (source / 'no-j-stream.img').write_bytes(disk)

    change_stream = b''.join((usn_v2('已知.txt', 4096, 0x100, 1_700_000_000),
                              usn_v2('renamed.txt', 8192, 0x2000, 1_700_000_001),
                              usn_v2('renamed.txt', 12288, 0x80000001, 1_700_000_002)))
    journal = get_record(disk, mft, 24)
    put_record(disk, mft, 24, journal, quota_attrs + [attr(0x80, 4, change_stream, '$J')])
    file_record = get_record(disk, mft, 65)
    note = b'Independent ADS\0bytes\r\n'
    put_record(disk, mft, 65, file_record, [entry for _, entry in attributes(file_record)] + [attr(0x80, 4, note, 'note')])
    image = source / 'populated.img'
    image.write_bytes(disk)
    filesystem = pytsk3.FS_Info(pytsk3.Img_Info(str(image)))
    for path, stream, expected in (('/$Extend/$UsnJrnl', b'$J', change_stream),
                                   ('/file-with-12345', b'note', note)):
        file = filesystem.open(path=path)
        stream_info = next(attribute.info for attribute in file if attribute.info.name == stream)
        assert stream_info.size == len(expected)
        assert file.read_random(0, len(expected), stream_info.type, stream_info.id) == expected
    assert NTFS.read_bytes() == base
    return {'adsHex': note.hex(), 'journalHex': change_stream.hex(),
            'vendorFixtureSha256': hashlib.sha256(base).hexdigest()}


def main():
    if not __debug__:
        raise SystemExit('Fixture generation requires Python assertions')
    work = Path(sys.argv[1]).resolve(strict=True)
    assert work.parent == (ROOT / '.work').resolve() and work.name.startswith('lc-forensic-')
    source = work / 'source'
    source.mkdir()
    fixture = make_ntfs(source)

    archive_data = 'Known ZIP member\n原始字节'.encode()
    with zipfile.ZipFile(source / 'archive.zip', 'x') as archive:
        archive.writestr(zipfile.ZipInfo('nested/'), b'')
        archive.writestr(zipfile.ZipInfo('nested/证据.txt'), archive_data, zipfile.ZIP_DEFLATED)
        archive.writestr(zipfile.ZipInfo('empty.bin'), b'')
    (source / 'broken.zip').write_bytes((source / 'archive.zip').read_bytes()[:-22])
    fixture['zip'] = dict(hex=archive_data.hex(), crc32=f'{binascii.crc32(archive_data):08x}')

    key, value = b'general.architecture', b'fixture'
    gguf = struct.pack('<4sIQQQ', b'GGUF', 3, 0, 1, len(key)) + key + struct.pack('<IQ', 8, len(value)) + value
    (source / 'model.gguf').write_bytes(gguf.ljust((len(gguf) + 31) & ~31, b'\0'))
    (source / 'broken.gguf').write_bytes(gguf[:34])

    def png_chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', binascii.crc32(kind + data))

    # RGB PNGs of equal geometry with distinct payloads for range carving and byte comparisons.
    for name, pixel in (('red', b'\xff\0\0'), ('blue', b'\0\0\xff')):
        header = struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0)
        scanlines = (b'\0' + pixel * 8) * 8
        png = (b'\x89PNG\r\n\x1a\n' + png_chunk(b'IHDR', header)
               + png_chunk(b'IDAT', zlib.compress(scanlines)) + png_chunk(b'IEND', b''))
        (source / f'{name}.png').write_bytes(png)
    (work / 'expected.json').write_text(json.dumps(fixture, sort_keys=True), encoding='utf-8')


if __name__ == '__main__':
    main()
