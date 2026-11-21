"""Full independent 4Kn NTFS + Python XTS128, GPT RAW and fixed VHDX.

Formatter/populator: isolated NTFS-3G, not the production Rust parser.
Plaintext/files: independently checked with pytsk3; decryption with libbde.
"""
from pathlib import Path
import binascii
import hashlib
import importlib.util
import json
import struct
import subprocess
import sys
import uuid
import argparse
import shutil

ROOT = Path(__file__).resolve().parents[1]
SECTOR = 4096
TOKEN = b'MAILUO_4KN_SEARCH'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def gpt(volume):
    size = 64 * 1024 * 1024
    sectors = size // SECTOR
    disk = bytearray(size)
    disk[510:512] = b'\x55\xaa'
    disk[450] = 0xee
    struct.pack_into('<II', disk, 454, 1, sectors - 1)
    entries = bytearray(128 * 128)
    entries[:16] = uuid.UUID('ebd0a0a2-b9e5-4433-87c0-68b6b72699c7').bytes_le
    entries[16:32] = uuid.UUID('7da71934-e403-497c-b78e-01fdd8cc8986').bytes_le
    first = 256
    struct.pack_into('<QQQ', entries, 32, first, first + len(volume) // SECTOR - 1, 0)
    name = 'Mailuo4Kn'.encode('utf-16le')
    entries[56:56 + len(name)] = name
    for current, backup, table in [(1, sectors - 1, 2), (sectors - 1, 1, sectors - 5)]:
        header = bytearray(struct.pack('<8sIIIIQQQQ16sQIII', b'EFI PART', 0x10000, 92, 0, 0,
            current, backup, 6, sectors - 6, uuid.UUID('962403d9-194c-41c5-a74a-ef413b158c91').bytes_le,
            table, 128, 128, binascii.crc32(entries)))
        struct.pack_into('<I', header, 16, binascii.crc32(header))
        disk[current * SECTOR:current * SECTOR + len(header)] = header
        disk[table * SECTOR:table * SECTOR + len(entries)] = entries
    disk[first * SECTOR:first * SECTOR + len(volume)] = volume
    return disk


def fixed_vhdx(raw, dynamic=False):
    template = ROOT / 'third-party/LovelyCarve/src-tauri/vendor/vhdx/tests/data/qemu_fixed.vhdx'
    original = template.read_bytes()
    assert sha(original) == '918b40b57e9b2302e6c178fa6141cd6da369231d8e3a42a955f4840d27acee71'
    data = bytearray(original)
    regions = {}
    table = 192 * 1024
    for n in range(struct.unpack_from('<I', data, table + 8)[0]):
        pos = table + 16 + n * 32
        regions[bytes(data[pos:pos + 16]).hex()] = struct.unpack_from('<QI', data, pos + 16)
    bat, bat_len = regions['6677c22d23f600429d64115e9bfd4a08']
    meta, _ = regions['06a27c8b90479a4bb8fe575f050f886e']
    items = {}
    for n in range(struct.unpack_from('<H', data, meta + 10)[0]):
        pos = meta + 32 + n * 32
        items[bytes(data[pos:pos + 16]).hex()] = meta + struct.unpack_from('<I', data, pos + 16)[0]
    struct.pack_into('<II', data, items['3767a1ca36fa434db3b633f0aa44e76b'], 1 << 20, 0 if dynamic else 1)
    size_item = items.get('2442a52f1bcd7648b2115be07a6ce32c', items.get('2442a52f1bcd7648b2115dbed83bf4b8'))
    struct.pack_into('<Q', data, size_item, len(raw))
    for guid in ['1dbf41816fa90947ba47f233a8faab5f', 'c748a3cd5d4471449cc9e9885251c556']:
        struct.pack_into('<I', data, items[guid], SECTOR)
    payload = 8 * 1024 * 1024
    data = data[:payload]
    data[bat:bat + bat_len] = bytes(bat_len)
    for n in range(len(raw) // (1 << 20)):
        block = raw[n * (1 << 20):(n + 1) * (1 << 20)]
        if dynamic and not any(block):
            struct.pack_into('<Q', data, bat + n * 8, 0 if n % 2 else 2)
        else:
            struct.pack_into('<Q', data, bat + n * 8, len(data) | 6)
            data.extend(block)
    return data


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('output')
    parser.add_argument('--container', choices=['fixed', 'dynamic'], default='fixed')
    parser.add_argument('--algorithm', choices=['cbc128', 'xts128', 'xts256'], default='xts128')
    parser.add_argument('--plain-oracle')
    args = parser.parse_args()
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=False)
    tools = ROOT / '.tools/ntfs3g/build'
    plain_path = output / 'plain-ntfs.img'
    if args.plain_oracle:
        reference = json.loads(Path(args.plain_oracle).read_text(encoding='utf-8'))
        assert sha(Path(reference['ntfs']['path']).read_bytes()) == reference['ntfs']['sha256']
        shutil.copyfile(reference['ntfs']['path'], plain_path)
    else:
        with plain_path.open('xb') as f:
            f.truncate(32 * 1024 * 1024)
        for name, tool_args in [('mkntfs', ['-F', '-Q', '-s', '4096', '-c', '4096', str(plain_path)]), ('populate', [str(plain_path)])]:
            result = subprocess.run([str(tools / (name + '.exe')), *tool_args], capture_output=True)
            (output / (name + '.log')).write_bytes(result.stdout + result.stderr)
            result.check_returncode()
    import pytsk3
    plain = bytearray(plain_path.read_bytes())
    assert struct.unpack_from('<H', plain, 11)[0] == SECTOR and plain[13] == 1
    fs = pytsk3.FS_Info(pytsk3.Img_Info(str(plain_path)))
    assert fs.info.block_size == SECTOR
    deleted_inode = fs.open('/deleted.txt').info.meta.addr
    record_code = struct.unpack_from('<b', plain, 64)[0]
    record_size = record_code * SECTOR if record_code > 0 else 1 << -record_code
    mft = fs.open_meta(inode=0)
    data_attr = next(a for a in mft if a.info.type == pytsk3.TSK_FS_ATTR_TYPE_NTFS_DATA)
    logical = deleted_inode * record_size
    run = next(run for run in data_attr if run.offset * SECTOR <= logical < (run.offset + run.len) * SECTOR)
    physical = run.addr * SECTOR + logical - run.offset * SECTOR
    assert plain[physical:physical + 4] == b'FILE'
    flags = struct.unpack_from('<H', plain, physical + 22)[0]
    if not args.plain_oracle:
        assert flags & 1
        struct.pack_into('<H', plain, physical + 22, flags & ~1)
        plain_path.write_bytes(plain)
    else:
        assert not flags & 1
    fs = pytsk3.FS_Info(pytsk3.Img_Info(str(plain_path)))
    files = []
    def add(path, file, deleted=False):
        contents = file.read_random(0, file.info.meta.size) if file.info.meta.size else b''
        assert len(contents) == file.info.meta.size
        files.append({'path': path, 'inode': str(file.info.meta.addr), 'size': str(len(contents)),
            'sha256': sha(contents), 'deleted': deleted,
            'preview': {'offset': '0', 'length': min(257, len(contents)), 'hex': contents[:257].hex()}})
    def walk(path):
        for entry in fs.open_dir(path):
            name = entry.info.name.name.decode('utf-8')
            if name.startswith(('$', '.')) or name == 'deleted.txt':
                continue
            child = (path.rstrip('/') + '/' + name)
            if entry.info.meta.type == pytsk3.TSK_FS_META_TYPE_DIR:
                walk(child)
            else:
                add(child, fs.open(child))
    walk('/')
    deleted = fs.open_meta(inode=deleted_inode)
    assert deleted.info.meta.flags & pytsk3.TSK_FS_META_FLAG_UNALLOC
    add('/deleted.txt', deleted, True)
    assert len(files) == 132
    assert fs.open('/large.bin').read_random(4090, len(TOKEN)) == TOKEN
    spec = importlib.util.spec_from_file_location('crypto', ROOT / 'scripts/synthetic-bitlocker.py')
    crypto = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(crypto)
    method = {'cbc128': 0x8002, 'xts128': 0x8004, 'xts256': 0x8005}[args.algorithm]
    volume = crypto.encrypted_ntfs(plain, 1, method, SECTOR, metadata_copies=3)
    raw = gpt(volume)
    raw_path = output / 'encrypted.img'
    raw_path.write_bytes(raw)
    vhdx_path = output / 'encrypted.vhdx'
    vhdx = fixed_vhdx(raw, args.container == 'dynamic')
    vhdx_path.write_bytes(vhdx)
    sys.path.insert(0, str(ROOT / '.tools/bitlocker-oracle'))
    import pyvhdi, pybde
    reader = pyvhdi.file()
    reader.open(str(vhdx_path))
    assert reader.get_media_size() == len(raw)
    assert reader.read_buffer(len(raw)) == raw
    reader.close()
    # libbde sees an independent partition file, not the application reader.
    encrypted_partition = output / 'encrypted-partition.img'
    encrypted_partition.write_bytes(volume)
    bde = pybde.volume()
    bde.set_recovery_password('-'.join(['111111'] * 8))
    bde.open(str(encrypted_partition))
    assert not bde.is_locked()
    bde.seek_offset(0)
    decoded = bde.read_buffer(len(plain))
    assert decoded == plain, 'complete independent libbde plaintext'
    ranges = []
    for offset, length in [(0, 4096), (509, 1031), (4093, 8205), ((1 << 20) - 517, 8205), (len(plain) - 8192, 8192)]:
        start = offset // SECTOR * SECTOR
        end = (offset + length + SECTOR - 1) // SECTOR * SECTOR
        data = bde.read_buffer_at_offset(end - start, start)[offset - start:offset - start + length]
        assert data == plain[offset:offset + length]
        ranges.append({'offset': str(offset), 'length': length, 'sha256': sha(data)})
    bde.close()
    oracle = {'sampleId': 'mailuo-synthetic-4kn',
        'raw': {'path': str(raw_path), 'bytes': str(len(raw)), 'sha256': sha(raw)},
        'ntfs': {'path': str(plain_path), 'bytes': str(len(plain)), 'sha256': sha(plain)},
        'vhdx': {'path': str(vhdx_path), 'bytes': str(len(vhdx)), 'sha256': sha(vhdx), 'kind': args.container},
        'partition': {'offset': str(1 << 20), 'bytes': str(len(volume)), 'sectorSize': str(SECTOR),
                      'encryptionMethod': method, 'identifier': '01010101-0101-0101-0101-010101010101'},
        'ranges': ranges, 'files': files,
        'deletedRecords': [{'path': '/deleted.txt', 'inode': str(deleted_inode), 'size': files[-1]['size'], 'deleted': True}],
        'search': {'name': 'large.bin', 'path': '/large.bin', 'query': TOKEN.decode(), 'offset': '4090'},
        'fixture': {'logicalSectorBytes': 4096, 'clusterBytes': 4096, 'recordBytes': record_size,
                    'deletedRecordOffset': str(physical), 'rootEntries': len(list(fs.open_dir('/'))),
                    'deletion': 'controlled FILE in-use flag only; historical deletion not simulated',
                    'formatter': json.loads((tools / 'provenance.json').read_text()),
                    'containerKind': args.container, 'algorithm': args.algorithm}}
    (output / 'oracle.json').write_text(json.dumps(oracle, indent=2), encoding='utf-8')
    print(output / 'oracle.json')


if __name__ == '__main__':
    main()
