"""Owned fixed VHDX fixture; independent Python crypto and libvhdi round-trip.

Uses the pinned QEMU fixed template. Populates its reserved payload with
1 MiB blocks so the encrypted NTFS stream crosses actual BAT boundaries.
Never modifies the template or mounts an image.
"""
from pathlib import Path
import hashlib
import json
import struct
import sys
from importlib.util import spec_from_file_location, module_from_spec

ROOT = Path(__file__).resolve().parents[1]


def main():
    output = Path(sys.argv[1]).resolve()
    output.mkdir(parents=True, exist_ok=False)
    spec = spec_from_file_location('synthetic_bde', ROOT / 'scripts/synthetic-bitlocker.py')
    crypto = module_from_spec(spec)
    spec.loader.exec_module(crypto)
    plain = (ROOT / 'third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1').read_bytes()
    extra_protectors = 4 if '--extra-recovery-protectors' in sys.argv[2:] else 0
    raw = crypto.mbr([
        crypto.encrypted_ntfs(plain, n, 0x8004, extra_protectors=extra_protectors if n == 1 else 0)
        for n in (1, 2)
    ])
    template = ROOT / 'third-party/LovelyCarve/src-tauri/vendor/vhdx/tests/data/qemu_fixed.vhdx'
    original = template.read_bytes()
    assert hashlib.sha256(original).hexdigest() == '918b40b57e9b2302e6c178fa6141cd6da369231d8e3a42a955f4840d27acee71'
    container = bytearray(original)
    table = 192 * 1024
    regions = {}
    for n in range(struct.unpack_from('<I', container, table + 8)[0]):
        pos = table + 16 + n * 32
        regions[bytes(container[pos:pos + 16]).hex()] = struct.unpack_from('<QI', container, pos + 16)
    bat, bat_len = regions['6677c22d23f600429d64115e9bfd4a08']
    meta, _ = regions['06a27c8b90479a4bb8fe575f050f886e']
    items = {}
    for n in range(struct.unpack_from('<H', container, meta + 10)[0]):
        pos = meta + 32 + n * 32
        items[bytes(container[pos:pos + 16]).hex()] = meta + struct.unpack_from('<I', container, pos + 16)[0]
    params = items['3767a1ca36fa434db3b633f0aa44e76b']
    assert struct.unpack_from('<I', container, params + 4)[0] == 1, 'fixed, no parent'
    size = struct.unpack_from('<Q', container, items.get('2442a52f1bcd7648b2115be07a6ce32c', items.get('2442a52f1bcd7648b2115dbed83bf4b8')))[0]
    assert len(raw) <= size == 8 * 1024 * 1024
    raw += bytes(size - len(raw))
    first = struct.unpack_from('<Q', container, bat)[0]
    assert first & 7 in (2, 6)
    payload = (first & ~((1 << 20) - 1)) if first & 7 == 6 else len(container) - size
    assert payload >= meta + (1 << 20)
    block = 1 << 20
    assert payload + size <= len(container)
    struct.pack_into('<I', container, params, block)
    container[bat:bat + bat_len] = bytes(bat_len)
    for n in range(size // block):
        struct.pack_into('<Q', container, bat + n * 8, (payload + n * block) | 6)
        container[payload + n * block:payload + (n + 1) * block] = raw[n * block:(n + 1) * block]
    path = output / 'encrypted.vhdx'
    path.write_bytes(container)
    (output / 'encrypted.img').write_bytes(raw)
    (output / 'plain-ntfs.img').write_bytes(plain)
    sys.path.insert(0, str(ROOT / '.tools/bitlocker-oracle'))
    import pyvhdi
    v = pyvhdi.file()
    v.open(str(path))
    assert v.get_media_size() == size
    decoded = v.read_buffer(size)
    v.close()
    assert decoded == raw, 'independent complete libvhdi logical stream'
    result = {'kind': 'synthetic-fixed-VHDX-two-XTS128-NTFS-512',
              'sourceSha256': hashlib.sha256(container).hexdigest(),
              'templateSha256': hashlib.sha256(original).hexdigest(),
              'logicalSha256': hashlib.sha256(raw).hexdigest(),
              'plaintextSha256': hashlib.sha256(plain).hexdigest(),
              'physicalBytes': str(len(container)), 'virtualBytes': str(size),
              'blockBytes': str(block), 'independentFullRoundTrip': True}
    (output / 'vhdx.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(path)


if __name__ == '__main__':
    main()
