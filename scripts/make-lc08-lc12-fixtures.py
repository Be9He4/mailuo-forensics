"""Build synthetic disks with real NTFS attributes and ext4 jbd2 blocks."""
import hashlib
import importlib.util
import json
import os
import re
import struct
import subprocess
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
root = Path(sys.argv[1]).resolve(strict=True)
assert root.parent == (here.parent / '.work').resolve() and root.name.startswith('lc08-lc12-')
source = root / 'sources'
source.mkdir()
oracle = root / 'oracle'
oracle.mkdir()


def ntfs_fixture():
    spec = importlib.util.spec_from_file_location('existing_fixtures', here / 'make-lc-forensic-fixtures.py')
    ntfs = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ntfs)
    disk = bytearray(ntfs.NTFS.read_bytes())
    assert disk[3:11] == b'NTFS    ' and ntfs.unpack('H', disk, 11) == 512 and disk[13] == 1
    mft = ntfs.unpack('Q', disk, 48) * 512
    record = ntfs.get_record(disk, mft, 65)
    attrs = [a for _, a in ntfs.attributes(record)]
    text = '合成 ADS · 字面量 �\n'.encode('utf-8')
    binary = b'B\0\xff\x80END'
    # Allocate a real nonresident run from the fixture's existing $Bitmap.
    bitmap = next(a for kind, a in ntfs.attributes(ntfs.get_record(disk, mft, 6)) if kind == 0x80)
    runlist = bitmap[ntfs.unpack('H', bitmap, 32):]
    nw, ow = runlist[0] & 15, runlist[0] >> 4
    assert nw and ow and runlist[1 + nw + ow] == 0
    bitmap_pos = int.from_bytes(runlist[1 + nw:1 + nw + ow], 'little', signed=True) * 512
    count = ntfs.unpack('Q', disk, 40)
    prefix = bytes(range(256)) * 2
    large = prefix.ljust(1_048_593, b'\0')
    clusters = (len(large) + 511) // 512
    start = next(c for c in range(1, count) if not (disk[bitmap_pos + c // 8] & (1 << (c % 8))))
    disk[bitmap_pos + start // 8] |= 1 << (start % 8)
    disk[start * 512:(start + 1) * 512] = prefix
    name = 'large'.encode('utf-16-le')
    # One allocated cluster, followed by a genuine sparse run.
    runs = b'\x21\x01' + struct.pack('<h', start) + b'\x02' + struct.pack('<H', clusters - 1) + b'\0'
    run_offset = ntfs.align(72 + len(name))
    length = ntfs.align(run_offset + len(runs))
    header = struct.pack('<IIBBHHHQQHHIQQQQ', 0x80, length, 1, len(name) // 2, 72, 0x8000, 6,
                         0, clusters - 1, run_offset, 0, 0, clusters * 512, len(large), len(large), 512)
    nonresident = (header + name).ljust(run_offset, b'\0') + runs.ljust(length - run_offset, b'\0')
    ntfs.put_record(disk, mft, 65, record, attrs + [
        ntfs.attr(0x80, 4, text, 'note'), ntfs.attr(0x80, 5, binary, 'binary'), nonresident])
    (source / 'ads.img').write_bytes(disk)
    for key, data in [('note', text), ('binary', binary), ('large', large)]:
        (oracle / key).write_bytes(data)


def ext4_tree():
    tree = oracle / 'tree'
    (tree / 'sample/inner/deeper').mkdir(parents=True)
    (tree / 'sample/other').mkdir()
    (tree / 'sample/a.txt').write_bytes(b'hello world')
    (tree / 'sample/inner/b.txt').write_bytes(b'abc')
    (tree / 'sample/inner/deeper/c.bin').write_bytes(b'\x00\x01\xff')
    (tree / 'sample/other/noext').write_bytes(b'1111111')
    # A known 20,001-file directory exercises the real 20,000-entry traversal cap.
    many = tree / 'many'
    many.mkdir()
    for i in range(20_001):
        (many / f'{i:05}.txt').touch()
    return tree


def ext4_fixture():
    tree = ext4_tree()
    image = source / 'journal.img'
    no_journal = source / 'no-journal.img'
    for path, extra in [(image, ['-d', str(tree), '-N', '24000']), (no_journal, ['-O', '^has_journal'])]:
        with path.open('wb') as disk:
            disk.truncate(40 * 1024 * 1024)
        subprocess.run(['mkfs.ext4.exe' if sys.platform == 'win32' else '/usr/sbin/mkfs.ext4', '-q', '-F', '-b', '1024', '-E', 'lazy_itable_init=0,lazy_journal_init=0', *extra, str(path)], check=True)

    def physical(logical):
        value = subprocess.check_output(['debugfs.exe' if sys.platform == 'win32' else '/usr/sbin/debugfs', '-R', f'bmap <8> {logical}', str(image)], text=True, stderr=subprocess.DEVNULL)
        assert re.fullmatch(r'[1-9][0-9]*\n', value)
        return int(value)

    bs = 1024
    magic = 0xc03b3998
    with image.open('r+b') as disk:
        disk.seek(physical(0) * bs)
        superblock = disk.read(bs)
        assert struct.unpack_from('>II', superblock) == (magic, 4)
        assert struct.unpack_from('>I', superblock, 12)[0] == bs
        assert struct.unpack_from('>I', superblock, 0x28)[0] == 0  # classic 32-bit tags, no checksum
        assert struct.unpack_from('>II', superblock, 20)[0] == 1
        uuid = superblock[48:64]
        logical = 1
        expected = []
        def put(data):
            nonlocal logical
            disk.seek(physical(logical) * bs)
            disk.write(data.ljust(bs, b'\0'))
            logical += 1
        # Keep the clean journal header (s_start=0); these are older committed revisions.
        for sequence in (101, 102, 103):
            targets = range(400 + (sequence - 101) * 16, 412 + (sequence - 101) * 16)
            descriptor = struct.pack('>III', magic, 1, sequence)
            for index, target in enumerate(targets):
                flags = (2 if index else 0) | (8 if index == 11 else 0)
                descriptor += struct.pack('>IHH', target, 0, flags) + (uuid if index == 0 else b'')
            put(descriptor)
            for target in targets:
                expected.append({'sequence': str(sequence), 'fsBlock': str(target), 'journalOffset': str(logical * bs)})
                put(struct.pack('>I', target))
            put(struct.pack('>III', magic, 2, sequence))
    (oracle / 'journal.json').write_text(json.dumps(expected))


def copy_prebuilt(directory):
    if not directory:
        raise ValueError('MAILUO_PREBUILT_EXT4_DIR must name the directory containing manifest.json')
    bundle = Path(directory)
    manifest_path = bundle / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    files = manifest.get('files') if isinstance(manifest, dict) else None
    if not isinstance(files, dict) or manifest.get('version') != 1:
        raise ValueError(f'Invalid fixture manifest: {manifest_path}')
    for destination in (source / 'journal.img', source / 'no-journal.img', oracle / 'journal.json'):
        relative = f'lc08-lc12/{destination.name}'
        entry = files.get(relative)
        if (not isinstance(entry, dict) or entry.get('path') != relative
                or type(entry.get('bytes')) is not int or entry['bytes'] < 1
                or not isinstance(entry.get('sha256'), str)
                or not re.fullmatch(r'[a-f0-9]{64}', entry['sha256'])):
            raise ValueError(f'Invalid or missing fixture entry: {relative} in {manifest_path}')
        digest = hashlib.sha256()
        size = 0
        with (bundle / relative).open('rb') as incoming:
            copied = destination.open('xb')
            try:
                with copied:
                    for chunk in iter(lambda: incoming.read(1024 * 1024), b''):
                        digest.update(chunk)
                        size += len(chunk)
                        copied.write(chunk)
                if size != entry['bytes'] or digest.hexdigest() != entry['sha256']:
                    raise ValueError(f'Prebuilt fixture size/SHA-256 mismatch: {relative}')
            except Exception:
                destination.unlink()
                raise


if sys.argv[2:] == ['--ext4-only']:
    ext4_fixture()  # Exporter: leave the independent NTFS fixture and ADS oracles out.
elif 'MAILUO_PREBUILT_EXT4_DIR' in os.environ:
    copy_prebuilt(os.environ['MAILUO_PREBUILT_EXT4_DIR'])
    ntfs_fixture()
    ext4_tree()  # Native differential also uses the independent directory oracle.
else:
    ntfs_fixture()
    ext4_fixture()
