"""Prepare official external BitLocker evidence and independent oracle data.

Original downloads and extracted containers are retained unchanged. All output
paths belong to the explicitly selected test workspace; nothing is mounted.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
URL = 'https://dl.ctf.do/BelkaCTF_6_CASE240405_FILE2.zip'
RECOVERY = '590238-514580-359986-088242-029766-319495-410509-636911'
BLOCK = 4 * 1024 * 1024


def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        while b := f.read(BLOCK):
            h.update(b)
    return h.hexdigest()


def save(path, data):
    with Path(path).open('x', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def download(work, resume=False):
    target = work / 'BelkaCTF_6_CASE240405_FILE2.outer.zip'
    with urllib.request.urlopen(urllib.request.Request(URL, method='HEAD'), timeout=30) as r:
        expected = int(r.headers['Content-Length'])
    done = target.stat().st_size if resume else 0
    assert done <= expected
    h = hashlib.sha256()
    if resume:
        with target.open('rb') as existing:
            while b := existing.read(BLOCK):
                h.update(b)
    # Bounded parallel ranges avoid the origin's long-connection cutoff.
    # Retained original prefix is appended only after every new part is complete.
    from concurrent.futures import ThreadPoolExecutor
    spans = [(start, min(start + 512 * 1024 * 1024, expected) - 1)
             for start in range(done, expected, 512 * 1024 * 1024)]
    def part(span):
        start, end = span
        path = work / f'download-{start}-{end}.part'
        request = urllib.request.Request(URL, headers={'Range': f'bytes={start}-{end}'})
        received, tick = 0, time.monotonic()
        with urllib.request.urlopen(request, timeout=120) as r, path.open('xb') as f:
            assert r.status == 206 and r.headers['Content-Range'].startswith(f'bytes {start}-{end}/')
            while b := r.read(BLOCK):
                f.write(b)
                received += len(b)
                if time.monotonic() - tick >= 15:
                    print(json.dumps({'rangeStart': start, 'receivedBytes': received}), flush=True)
                    tick = time.monotonic()
        assert received == end - start + 1, f'incomplete part {path}; not appended'
        print(json.dumps({'rangeComplete': start, 'bytes': received}), flush=True)
        return path
    with ThreadPoolExecutor(max_workers=4) as pool:
        parts = list(pool.map(part, spans))
    with target.open('ab' if resume else 'xb') as f:
        for path in parts:
            with path.open('rb') as source:
                while b := source.read(BLOCK):
                    f.write(b)
                    h.update(b)
                    done += len(b)
    assert done == expected
    save(work / 'download.json', {'url': URL, 'acquiredUtc': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'path': str(target), 'bytes': str(done), 'sha256': h.hexdigest(),
        'hashOrigin': 'calculated on acquisition; not an organizer-published digest',
        'sourcePage': 'https://belkasoft.com/belkactf6/info',
        'credentialSource': 'https://belkasoft.com/belkactf6-writeup'})
    print(json.dumps({'downloadComplete': True, 'bytes': done, 'sha256': h.hexdigest()}), flush=True)


def dependencies(work):
    sys.path.insert(0, str(ROOT / '.tools/bitlocker-oracle'))
    import pybde, pyvhdi, pyewf, pytsk3
    wheels = ROOT / '.tools/bitlocker-oracle-wheels'
    save(work / 'tools.json', {'python': sys.version, 'pythonExecutable': sys.executable,
        'pybde': pybde.get_version(), 'pyvhdi': pyvhdi.get_version(), 'pyewf': pyewf.get_version(),
        'pytsk3': getattr(pytsk3, 'TSK_VERSION_STR', str(pytsk3.__file__)),
        'wheels': {p.name: sha(p) for p in wheels.glob('*.whl')}})
    print('Independent oracle dependencies loaded', flush=True)


def extract(work, source):
    """Extract the exact named NTFS data stream with independent TSK/container readers."""
    sys.path.insert(0, str(ROOT / '.tools/bitlocker-oracle'))
    import pytsk3, pyewf, pyvhdi
    assert source and source.is_file(), '--input must name the unpacked Windows image'
    with source.open('rb') as original:
        signature = original.read(8)
    container = None
    segments = [str(source)]
    if signature[:3] == b'EVF':
        container = pyewf.handle()
        segments = pyewf.glob(str(source))
        container.open(segments)
        class EwfImage(pytsk3.Img_Info):
            def __init__(self):
                super().__init__(url='', type=pytsk3.TSK_IMG_TYPE_EXTERNAL)
            def read(self, offset, size):
                container.seek(offset)
                return container.read(size)
            def get_size(self):
                return container.get_media_size()
        image = EwfImage()
    elif signature == b'vhdxfile':
        container = pyvhdi.file()
        container.open(str(source))
        class VhdImage(pytsk3.Img_Info):
            def __init__(self):
                super().__init__(url='', type=pytsk3.TSK_IMG_TYPE_EXTERNAL)
            def read(self, offset, size):
                return container.read_buffer_at_offset(size, offset)
            def get_size(self):
                return container.get_media_size()
        image = VhdImage()
    else:
        image = pytsk3.Img_Info(str(source))
    target = '/Users/phorger/Documents/desktop.ini'
    found = None
    volumes = pytsk3.Volume_Info(image)
    for p in volumes:
        if not p.flags & pytsk3.TSK_VS_PART_FLAG_ALLOC or p.flags & pytsk3.TSK_VS_PART_FLAG_META:
            continue
        base = p.start * volumes.info.block_size
        try:
            fs = pytsk3.FS_Info(image, offset=base)
            file = fs.open(target)
        except OSError:
            continue
        streams = [a for a in file if a.info.type == pytsk3.TSK_FS_ATTR_TYPE_NTFS_DATA and a.info.name == b'vault.vhdx']
        if not streams:
            continue
        assert len(streams) == 1
        a = streams[0]
        output = work / 'vault.vhdx'
        h = hashlib.sha256()
        with output.open('xb') as f:
            for offset in range(0, a.info.size, BLOCK):
                b = file.read_random(offset, min(BLOCK, a.info.size-offset), a.info.type, a.info.id)
                assert len(b) == min(BLOCK, a.info.size-offset)
                h.update(b)
                f.write(b)
        assert output.stat().st_size == a.info.size
        parents = [{'path': str(p), 'bytes': str(Path(p).stat().st_size), 'sha256': sha(p)} for p in segments]
        found = {'parent': str(source), 'parentSegments': parents, 'partitionOffset': str(base),
            'path': target, 'inode': str(file.info.meta.addr), 'stream': 'vault.vhdx', 'attributeId': a.info.id,
            'pathExtracted': str(output), 'bytes': str(a.info.size), 'sha256': h.hexdigest(),
            'reader': 'pytsk3 with independent container reader'}
        break
    if container:
        container.close()
    assert found, 'official named vault.vhdx data stream not found'
    save(work / 'extract.json', found)
    print(json.dumps(found), flush=True)


class VolumeWindow:
    def __init__(self, path, base, size):
        self.file = Path(path).open('rb')
        self.base, self.size, self.offset = base, size, 0
    def seek(self, offset, whence=0):
        self.offset = offset if whence == 0 else self.offset + offset if whence == 1 else self.size + offset
        return self.offset
    def tell(self):
        return self.offset
    def read(self, size=-1):
        if size < 0:
            size = self.size - self.offset
        size = min(size, max(0, self.size - self.offset))
        self.file.seek(self.base + self.offset)
        b = self.file.read(size)
        self.offset += len(b)
        return b
    def close(self):
        self.file.close()


def deleted_references(fs, files):
    """Independent MFT allocation/name flags; only the resident lock file is content-checked."""
    import pytsk3
    records = []
    for inode in range(fs.info.first_inum, fs.info.last_inum + 1):
        try:
            file = fs.open_meta(inode=inode)
        except OSError:
            continue
        meta = file.info.meta
        if not meta or meta.type != pytsk3.TSK_FS_META_TYPE_REG or not meta.flags & pytsk3.TSK_FS_META_FLAG_UNALLOC:
            continue
        for attr in file:
            if attr.info.type != pytsk3.TSK_FS_ATTR_TYPE_NTFS_FNAME:
                continue
            value = file.read_random(0, attr.info.size, attr.info.type, attr.info.id)
            parent = int.from_bytes(value[:8], 'little') & ((1 << 48) - 1)
            if parent != fs.info.root_inum:
                continue
            name = value[66:66 + 2 * value[64]].decode('utf-16le')
            records.append({'path': '/' + name, 'inode': str(inode), 'size': str(meta.size), 'deleted': True, 'metadataFlags': meta.flags})
            if name == '.~lock.Spending.xlsx#':
                data = file.read_random(0, meta.size)
                assert len(data) == meta.size
                files.append({'path': '/' + name, 'inode': str(inode), 'size': str(meta.size), 'deleted': True,
                    'sha256': hashlib.sha256(data).hexdigest(), 'preview': {'offset': '0', 'length': len(data), 'hex': data.hex()}})
    return records


def oracle(work, vhdx):
    sys.path.insert(0, str(ROOT / '.tools/bitlocker-oracle'))
    import pyvhdi, pybde, pytsk3
    assert vhdx and vhdx.is_file(), '--input must name the extracted original VHDX'
    raw_path, plain_path = work / 'vault.raw', work / 'oracle-ntfs.img'
    image = pyvhdi.file()
    image.open(str(vhdx))
    vhd_info = {'path': str(vhdx), 'sha256': sha(vhdx), 'bytes': str(vhdx.stat().st_size),
        'formatVersion': image.get_format_version(), 'logicalSectorSize': str(image.get_bytes_per_sector())}
    with raw_path.open('xb') as f:
        while b := image.read(BLOCK):
            f.write(b)
    assert raw_path.stat().st_size == image.get_media_size()
    image.close()
    print('VHDX independently converted to RAW', flush=True)
    raw_img = pytsk3.Img_Info(str(raw_path))
    partitions = pytsk3.Volume_Info(raw_img)
    rows = []
    bde = None
    window = None
    for p in partitions:
        if not p.flags & pytsk3.TSK_VS_PART_FLAG_ALLOC or p.flags & pytsk3.TSK_VS_PART_FLAG_META:
            continue
        base, size = p.start * partitions.info.block_size, p.len * partitions.info.block_size
        rows.append({'offset': str(base), 'bytes': str(size), 'description': p.desc.decode('utf-8', 'replace')})
        candidate = VolumeWindow(raw_path, base, size)
        volume = pybde.volume()
        volume.set_recovery_password(RECOVERY)
        try:
            volume.open_file_object(candidate)
            assert not volume.is_locked()
            boot = volume.read_buffer_at_offset(512, 0)
            assert boot[3:11] == b'NTFS    '
        except (OSError, AssertionError):
            try:
                volume.close()
            except OSError:
                pass
            candidate.close()
            continue
        bde, window = volume, candidate
        break
    assert bde, 'independent libbde could not unlock an NTFS partition'
    boot = bde.read_buffer_at_offset(512, 0)
    import struct
    sector_size = struct.unpack_from('<H', boot, 11)[0]
    partition = {'offset': str(window.base), 'bytes': str(window.size), 'sectorSize': str(sector_size),
        'encryptionMethod': bde.get_encryption_method(), 'identifier': str(bde.get_volume_identifier())}
    ranges = []
    for offset, length in [(0, 4096), (509, 1031), (4093, 8205), (16*1024*1024, 4096), (128*1024*1024, 4096)]:
        start = offset // sector_size * sector_size
        end = (offset + length + sector_size - 1) // sector_size * sector_size
        b = bde.read_buffer_at_offset(end-start, start)[offset-start:offset-start+length]
        assert len(b) == length
        ranges.append({'offset': str(offset), 'length': length, 'sha256': hashlib.sha256(b).hexdigest()})
    bde.seek_offset(0)
    total = bde.get_size()
    with plain_path.open('xb') as f:
        while b := bde.read_buffer(BLOCK):
            f.write(b)
    assert plain_path.stat().st_size == total
    bde.close()
    window.close()
    with plain_path.open('rb') as sequential:
        for r in ranges:
            sequential.seek(int(r['offset']))
            assert hashlib.sha256(sequential.read(r['length'])).hexdigest() == r['sha256']
    print('Full independent libbde plaintext and aligned range cross-check prepared', flush=True)
    plain_image = pytsk3.Img_Info(str(plain_path))
    fs = pytsk3.FS_Info(plain_image)
    files, deleted, visited = [], [], set()
    export_dir = work / 'oracle-files'
    export_dir.mkdir()
    def walk(path):
        for entry in fs.open_dir(path=path):
            if not entry.info.name or not entry.info.meta:
                continue
            name = entry.info.name.name.decode('utf-8', 'strict')
            if name in ('.', '..', 'System Volume Information') or name.startswith('$'):
                continue
            full = path.rstrip('/') + '/' + name
            meta = entry.info.meta
            allocated = bool(meta.flags & pytsk3.TSK_FS_META_FLAG_ALLOC) and bool(entry.info.name.flags & pytsk3.TSK_FS_NAME_FLAG_ALLOC)
            if not allocated:
                deleted.append({'path': full, 'inode': str(meta.addr), 'metadataFlags': meta.flags, 'nameFlags': entry.info.name.flags})
                continue
            if meta.type == pytsk3.TSK_FS_META_TYPE_DIR:
                if meta.addr not in visited:
                    visited.add(meta.addr)
                    walk(full)
            elif meta.type == pytsk3.TSK_FS_META_TYPE_REG:
                h = hashlib.sha256()
                out = export_dir / (str(meta.addr) + '.bin')
                with out.open('xb') as target:
                    for offset in range(0, meta.size, BLOCK):
                        b = entry.read_random(offset, min(BLOCK, meta.size-offset))
                        assert len(b) == min(BLOCK, meta.size-offset)
                        h.update(b)
                        target.write(b)
                preview_offset = 509 if meta.size > 1540 else 0
                preview = entry.read_random(preview_offset, min(1031, meta.size-preview_offset)) if meta.size else b''
                files.append({'path': full, 'inode': str(meta.addr), 'size': str(meta.size), 'sha256': h.hexdigest(),
                    'deleted': False, 'preview': {'offset': str(preview_offset), 'length': max(1, len(preview)), 'hex': preview.hex()}})
    walk('/')
    deleted_records = deleted_references(fs, files)
    files.sort(key=lambda f: f['path'])
    spending = next(f for f in files if f['path'].endswith('/Spending.xlsx'))
    b = (export_dir / (spending['inode'] + '.bin')).read_bytes()
    query = '[Content_Types].xml'
    assert b.find(query.encode()) >= 0
    report = {'sampleId': 'BelkaCTF6-vault', 'provenance': {'archive': json.loads((work/'download.json').read_text(encoding='utf-8')), 'extraction': json.loads((work/'extract.json').read_text(encoding='utf-8')), 'vhdx': vhd_info},
        'raw': {'path': str(raw_path), 'bytes': str(raw_path.stat().st_size), 'sha256': sha(raw_path)},
        'partition': partition, 'partitionTable': rows, 'ranges': ranges, 'files': files,
        'deletedDirectoryEntries': deleted, 'deletedRecords': deleted_records,
        'search': {'name': 'Spending.xlsx', 'path': spending['path'], 'query': query, 'offset': str(b.find(query.encode()))},
        'plaintext': {'path': str(plain_path), 'bytes': str(total), 'sha256': sha(plain_path)},
        'oracle': {'decryption': 'pybde/libbde', 'rangeReadPolicy': 'aligned API reads sliced and cross-checked against sequential plaintext', 'container': 'pyvhdi', 'filesystem': 'pytsk3', 'tools': json.loads((work/'tools.json').read_text(encoding='utf-8'))},
        'scope': 'One published recovery-password external RAW/NTFS sample. No encrypted VHDX app entry or full 4KiB acceptance.'}
    save(work / 'oracle.json', report)
    print(json.dumps({'oracleComplete': True, 'partition': partition, 'fileCount': len(files), 'files': [{'path': f['path'], 'size': f['size'], 'sha256': f['sha256']} for f in files]}), flush=True)

if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('action', choices=['download', 'dependencies', 'extract', 'oracle'])
    p.add_argument('--work', required=True, type=Path)
    p.add_argument('--input', type=Path)
    p.add_argument('--resume', action='store_true', help='explicitly resume a retained incomplete download prefix')
    a = p.parse_args()
    work = a.work.resolve()
    if not work.is_dir():
        p.error('--work must be an existing owned test directory')
    if a.action == 'extract':
        extract(work, a.input.resolve() if a.input else None)
    elif a.action == 'oracle':
        oracle(work, a.input.resolve() if a.input else None)
    elif a.action == 'download':
        download(work, a.resume)
    else:
        dependencies(work)
