"""Independent Python encryption of the pinned, synthetic full NTFS fixture.

Outputs only into an explicitly requested, newly created test directory. The
invented recovery secrets are deterministic fixture inputs, not user keys.
The original testfs1 and vendor vectors are never modified.
"""
from pathlib import Path
import hashlib
import json
import struct
import sys
from Crypto.Cipher import AES


def entry(kind, value, data):
    return struct.pack('<4H', len(data) + 8, kind, value, 1) + data


def wrap(key, nonce, data):
    cipher = AES.new(key, AES.MODE_CCM, nonce=nonce, mac_len=16)
    encrypted = cipher.encrypt(data)
    return nonce + cipher.digest() + encrypted


def encrypted_ntfs(plain, number, method=0x8002, sector_size=512, metadata_copies=1, extra_protectors=0):
    assert len(plain) % sector_size == 0
    salt, vmk, fvek = bytes([0x37 + number]) * 16, bytes([0x46 + number]) * 32, bytes([0x13 + number]) * 16
    if method in (0x8004, 0x8005):
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
        key_size = 32 if method == 0x8004 else 64
        fvek = hashlib.sha512(b'mailuo-independent-xts-' + bytes([number])).digest()[:key_size]
    metadata = len(plain)
    relocated = metadata + 65536 * metadata_copies
    length = relocated + sector_size
    vmk_data = entry(0, 1, struct.pack('<I', 0x2000) + vmk) if metadata_copies > 1 else bytes(12) + vmk

    def recovery_protector(group, identifier, key_salt, nonce):
        initial = hashlib.sha256(struct.pack('<8H', *([group // 11] * 8))).digest()
        last = bytes(32)
        for counter in range(0x100000):
            last = hashlib.sha256(last + initial + key_salt + struct.pack('<Q', counter)).digest()
        protector = bytes([identifier]) * 16 + bytes(10) + struct.pack('<H', 0x0800)
        protector += entry(0, 3, (struct.pack('<I', 0x1000) if metadata_copies > 1 else bytes(4)) + key_salt)
        protector += entry(0, 5, wrap(last, bytes([nonce]) * 12, vmk_data))
        return entry(2, 8, protector)

    entries = entry(15, 15, struct.pack('<QQ', relocated, sector_size))
    # Alternate valid protectors precede the tested password so the actual
    # native KDF remains in flight long enough to exercise the cancel button.
    for i in range(extra_protectors):
        entries += recovery_protector(444444, 0x70 + i, bytes([0x80 + i]) * 16, 0x90 + i)
    entries += recovery_protector(111111 * number, number, salt, 0x57 + number)
    key_data = bytes(12) + fvek + bytes(16) if method == 0x8002 else entry(0, 1, struct.pack('<I', method) + fvek)
    if metadata_copies > 1:
        key_data = entry(0, 1, struct.pack('<I', method) + fvek)
    entries += entry(3, 5, wrap(vmk, bytes([0x68 + number]) * 12, key_data))
    volume = bytearray(length)
    aes = AES.new(fvek, AES.MODE_ECB) if method == 0x8002 else None
    for offset in range(0, len(plain), sector_size):
        physical = relocated if offset == 0 else offset
        sector = plain[offset:offset + sector_size]
        if method == 0x8002:
            iv = aes.encrypt(struct.pack('<Q', physical) + bytes(8))
            ciphertext = AES.new(fvek, AES.MODE_CBC, iv=iv).encrypt(sector)
        else:
            encryptor = Cipher(algorithms.AES(fvek), modes.XTS(struct.pack('<Q', physical // sector_size) + bytes(8))).encryptor()
            ciphertext = encryptor.update(sector) + encryptor.finalize()
        volume[physical:physical + sector_size] = ciphertext
    volume[:3], volume[3:11] = b'\xeb\x58\x90', b'MSWIN4.1'
    struct.pack_into('<H', volume, 11, sector_size)
    volume[424:440] = bytes.fromhex('3bd66749292ed84a8399f6a339e3d001')
    struct.pack_into('<Q', volume, 440, metadata)
    volume[510:512] = b'\x55\xaa'
    volume[metadata:metadata + 8] = b'-FVE-FS-'
    struct.pack_into('<H', volume, metadata + 10, 2)
    struct.pack_into('<Q', volume, metadata + 16, length)
    struct.pack_into('<I', volume, metadata + 28, 1)
    struct.pack_into('<Q', volume, metadata + 32, metadata)
    struct.pack_into('<Q', volume, metadata + 56, relocated)
    struct.pack_into('<I', volume, metadata + 64, 48 + len(entries))
    volume[metadata + 80:metadata + 96] = bytes([number]) * 16
    struct.pack_into('<H', volume, metadata + 100, method)
    volume[metadata + 112:metadata + 112 + len(entries)] = entries
    if metadata_copies > 1:
        dataset_size = 48 + len(entries)
        struct.pack_into('<III', volume, metadata + 68, 1, 48, dataset_size)
        struct.pack_into('<H', volume, metadata + 8, (64 + dataset_size + 15) // 16)
        struct.pack_into('<HH', volume, metadata + 12, 4, 4)
        for n in range(3):
            offset = metadata + 65536 * n
            struct.pack_into('<Q', volume, 440 + 8 * n, offset)
            struct.pack_into('<Q', volume, metadata + 32 + 8 * n, offset)
        block = bytes(volume[metadata:metadata + 65536])
        for n in range(1, metadata_copies):
            volume[metadata + n * 65536:metadata + (n + 1) * 65536] = block
    return volume


def mbr(volumes):
    starts, cursor = [], 2048
    for volume in volumes:
        starts.append(cursor)
        cursor += len(volume) // 512 + 2048
    disk = bytearray((cursor - 2048) * 512)
    disk[510:512] = b'\x55\xaa'
    for index, volume in enumerate(volumes):
        p = 446 + 16 * index
        disk[p + 4] = 7
        struct.pack_into('<II', disk, p + 8, starts[index], len(volume) // 512)
        disk[starts[index] * 512:starts[index] * 512 + len(volume)] = volume
    return disk


def deleted_empty_file(plain):
    """Change only the in-use flag of the trusted testfs1 empty-file record."""
    result = bytearray(plain)
    # The pinned fixture has one resident FILE_NAME for empty-file at this record.
    offset = 81920
    record = plain[offset:offset + 1024]
    assert record[:4] == b'FILE' and 'empty-file'.encode('utf-16le') in record
    before = struct.unpack_from('<H', record, 22)[0]
    assert before == 1
    struct.pack_into('<H', result, offset + 22, before & ~1)
    return result, {'name': 'empty-file', 'recordOffset': str(offset), 'flagsBefore': before, 'flagsAfter': 0}


def main():
    output = Path(sys.argv[1]).resolve()
    output.mkdir(parents=True, exist_ok=False)
    source = Path(__file__).resolve().parents[1] / 'third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1'
    plain = source.read_bytes()
    assert plain[3:11] == b'NTFS    ' and len(plain) % 512 == 0
    if '--matrix' in sys.argv[2:]:
        base_hash = hashlib.sha256(plain).hexdigest()
        plain, deleted = deleted_empty_file(plain)
        methods = [(0x8002, 'AES-128-CBC'), (0x8004, 'AES-XTS-128'), (0x8005, 'AES-XTS-256')]
        volumes = [encrypted_ntfs(plain, index + 1, code) for index, (code, _) in enumerate(methods)]
        disk = mbr(volumes)
        (output / 'three-bitlocker.img').write_bytes(disk)
        (output / 'plain-ntfs.img').write_bytes(plain)
        manifest = {
            'kind': 'invented-complete-NTFS-512-method-matrix',
            'plaintextBytes': len(plain), 'plaintextSha256': hashlib.sha256(plain).hexdigest(),
            'basePlaintextSha256': base_hash, 'deletedFixture': deleted,
            'imageSha256': hashlib.sha256(disk).hexdigest(),
            'partitions': [{'methodCode': code, 'algorithm': label, 'seed': index + 1,
                            'ciphertextSha256': hashlib.sha256(volumes[index]).hexdigest()}
                           for index, (code, label) in enumerate(methods)],
            'fileSha256': {'file-with-12345': hashlib.sha256(b'12345').hexdigest(),
                           '1000-bytes-file': hashlib.sha256(b'12345' * 200).hexdigest(),
                           'empty-file': hashlib.sha256(b'').hexdigest()},
            'scope': 'Synthetic crypto interoperability, not Windows issuance or complete 4KiB filesystem acceptance',
        }
        (output / 'matrix.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
        print(output / 'three-bitlocker.img')
        return
    extra_protectors = 4 if '--extra-recovery-protectors' in sys.argv[2:] else 0
    volumes = [encrypted_ntfs(plain, 1, extra_protectors=extra_protectors), encrypted_ntfs(plain, 2)]
    # Plain FAT12 comes from the existing first-party builder at verification time.
    disk = mbr(volumes)
    (output / 'two-bitlocker.img').write_bytes(disk)
    damaged_plain = bytearray(plain)
    cluster_size = struct.unpack_from('<H', plain, 11)[0] * plain[13]
    mft = struct.unpack_from('<Q', plain, 48)[0] * cluster_size
    damaged_plain[mft:mft + 4] = b'FAIL'
    damaged_plain[:512] = bytes(512)
    damaged = encrypted_ntfs(damaged_plain, 1)
    damaged_disk = bytearray(2048 * 512 + len(damaged))
    damaged_disk[510:512] = b'\x55\xaa'
    damaged_disk[450] = 7
    struct.pack_into('<II', damaged_disk, 454, 2048, len(damaged) // 512)
    damaged_disk[2048 * 512:] = damaged
    (output / 'damaged-ntfs.img').write_bytes(damaged_disk)

    (output / 'oracle.json').write_text(json.dumps({'kind': 'invented-AES128-CBC-NTFS-512',
        'plaintextSha256': hashlib.sha256(plain).hexdigest(), 'imageSha256': hashlib.sha256(disk).hexdigest(),
        'plaintextBytes': len(plain), 'fileOracle': {'file-with-12345': '3132333435', '1000-bytes-file': '3132333435' * 200}}, indent=2))
    print(output / 'two-bitlocker.img')


if __name__ == '__main__':
    main()
