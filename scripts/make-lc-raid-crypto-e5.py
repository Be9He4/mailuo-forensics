"""Invented RAID/VSS/CoreStorage/BitLocker fixtures; writes only new test files.

VSS record layout follows LovelyCarve's vss_image_tests.rs; the CoreStorage
layout follows the vendored filevault core test_support.rs. The fixture
plaintext and complete expected outputs are built independently of the CLI.
"""
from base64 import b64encode
from hashlib import pbkdf2_hmac, sha256
from pathlib import Path
from shutil import copyfile
from struct import pack_into, unpack_from, iter_unpack
from uuid import UUID
import importlib.util
import sys

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.keywrap import aes_key_wrap

repo = Path(__file__).resolve().parents[1]
native = repo / 'third-party/LovelyCarve/src-tauri'
root = Path(sys.argv[1]).resolve()
source, oracle = root / 'sources', root / 'oracle'
source.mkdir()
oracle.mkdir()


def write(folder, name, data):
    (folder / name).write_bytes(data)


def put(buf, n, fmt, *vals):
    pack_into('<' + fmt, buf, n, *vals)


plain = (native / 'vendor/ntfs/testdata/testfs1').read_bytes()
assert plain[3:11] == b'NTFS    ' and len(plain) % 16384 == 0

# Two md 1.2 mirror members, 16-sector prefix followed by the same NTFS volume.
for slot in range(2):
    sb = bytearray(4096)
    put(sb, 0, 'II', 0xa92b4efc, 1)
    sb[16:32] = b'\xaa' * 16
    sb[32:40] = b'mailuo:0'
    sectors = len(plain) // 512
    put(sb, 72, 'iIQII', 1, 0, sectors, 8, 2)
    put(sb, 128, 'QQQ', 16, sectors, 8)
    put(sb, 160, 'I', slot)
    sb[168:184] = bytes([slot + 1]) * 16
    put(sb, 200, 'QQII', 2**53 + 7, 2**64 - 1, 0, 2)
    put(sb, 256, 'HH', 0, 1)
    checksum = sum(n for n, in iter_unpack('<I', sb[:260]))
    put(sb, 216, 'I', ((checksum & 0xffffffff) + (checksum >> 32)) & 0xffffffff)
    write(source, f'raid-{slot}.img', bytes(4096) + sb + plain)
write(oracle, 'raid.img', plain)

# Append synthetic VSS records beyond the NTFS filesystem, so its file contents
# and allocation metadata remain readable in both the live and snapshot views.
block = 16384
base = len(plain)
offset = lambda n: base + n * block
volume = bytearray(plain + bytes(9 * block))
before = bytes([0xaa]) * block
saved = bytes([0x55]) * block
volume[offset(6):offset(7)] = before
volume[offset(8):offset(9)] = saved
vss_id = UUID('3808876b-c176-4e48-b7ae-04046e6cc752').bytes_le
store = UUID('11223344-5566-7788-99aa-bbccddeeff00').bytes_le
put(volume, 0x1e00, '16sIIQ', vss_id, 1, 1, 0x1e00)
put(volume, 0x1e00 + 48, 'Q', offset(0))
put(volume, offset(0), '16sII', vss_id, 1, 2)
put(volume, offset(0) + 128, 'QQ16sQQQ', 2, len(volume), store, 1, 0, 132643644032230304)
put(volume, offset(0) + 256, 'QQ16sQQQ', 3, offset(2), store, offset(1), 0, offset(3))
for i, record_type in [(1, 4), (2, 3), (3, 6)]:
    put(volume, offset(i), '16sIIQQ', vss_id, 1, record_type, 0, offset(i))
put(volume, offset(2) + 128, 'QQQ', offset(6), 0, offset(8))
# A partition table makes the test cover the parent-relative mapping too.
disk = bytearray(2048 * 512)
disk[510:512] = b'\x55\xaa'
disk[450] = 7
put(disk, 454, 'II', 2048, len(volume) // 512)
write(source, 'shadow.img', disk + volume)
volume[offset(6):offset(7)] = saved
write(oracle, 'shadow.img', volume)

# CoreStorage with a checksum-valid password-independent inventory and one LV.
def checksum(data):
    crc = 0xffffffff
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0x82f63b78 if crc & 1 else 0)
    return crc


def seal(buf):
    put(buf, 4, 'IH', 0xffffffff, 1)
    put(buf, 0, 'I', checksum(buf[8:]))


def obj(kind, oid):
    out = bytearray(8192)
    put(out, 10, 'H', kind)
    put(out, 16, 'QQ', 1, oid)
    put(out, 48, 'I', len(out))
    return out


def set_plist(buf, field, content):
    data = content.encode()
    put(buf, field, 'IIII', len(data), len(data), 184, len(data))
    buf[184:184 + len(data)] = data


def xts(data, key, unit):
    result = bytearray()
    for n, start in enumerate(range(0, len(data), unit)):
        ctx = Cipher(algorithms.AES(key), modes.XTS(n.to_bytes(16, 'little'))).encryptor()
        result.extend(ctx.update(data[start:start + unit]) + ctx.finalize())
    return result


salt, kek, vmk = (bytes([i]) * 16 for i in (0xab, 0x10, 0x20))
family = bytes(range(1, 17))
pw = bytearray(284)
pw[8:24] = salt
pw[32:56] = aes_key_wrap(pbkdf2_hmac('sha256', b'synthetic-pass', salt, 1000, 16), kek)
put(pw, 168, 'I', 1000)
wrapped = bytearray(256)
wrapped[8:32] = aes_key_wrap(kek, vmk)
context = obj(0x19, 10)
set_plist(context, 104, f'<dict><key>CryptoUsers</key><array><dict>'
          f'<key>PassphraseWrappedKEKStruct</key><data>{b64encode(pw).decode()}</data>'
          f'<key>UserType</key><integer>0x10000001</integer>'
          f'<key>BlockAlgorithm</key><string>AES-XTS</string>'
          f'<key>KEKWrappedVolumeKeyStruct</key><data>{b64encode(wrapped).decode()}</data>'
          f'</dict></array><key>ConversionStatus</key><string>Complete</string></dict>')
logical = obj(0x1a, 11)
put(logical, 64, 'QQ', 10, 8)
set_plist(logical, 120, f'<dict><key>com.apple.corestorage.lv.familyUUID</key><string>{UUID(bytes=family)}</string>'
          '<key>com.apple.corestorage.lv.name</key><string>E5 Synthetic LV</string>'
          '<key>com.apple.corestorage.lv.uuid</key><string>00000000-0000-0000-0000-000000000001</string>'
          '<key>com.apple.corestorage.lv.size</key><integer>0x4000</integer></dict>')
mapping = obj(0x305, 8)
put(mapping, 64, 'I', 1)
put(mapping, 88, 'I', 4)
put(mapping, 104, 'Q', 16)
pointer = obj(0x11, 0)
put(pointer, 64, 'I', 8192)
put(pointer, 220, 'I', 200)
put(pointer, 208, 'Q', 6)
put(pointer, 232, 'Q', 8)
for row in (context, logical, mapping, pointer):
    seal(row)
key1, pv = bytes([0x30]) * 16, bytes([0x40]) * 16
header = bytearray(512)
put(header, 10, 'H', 0x10)
put(header, 48, 'I', 512)
put(header, 64, 'Q', 20 * 4096)
put(header, 88, '2sIHI', b'CS', 1, 1, 4096)
put(header, 104, 'Q', 1)
put(header, 168, 'II', 16, 2)
header[176:192], header[304:320] = key1, pv
seal(header)
fv = bytearray(20 * 4096)
fv[:512] = header
fv[4096:12288] = pointer
fv[32768:57344] = xts(context + logical + mapping, key1 + pv, 8192)
fv_plain = bytearray(bytes(range(256)) * 64)
# Minimal checksum-independent HFS+ header; plaintext is for byte verification,
# not a fabricated filesystem catalog.
fv_plain[1024:1536] = bytes(512)
pack_into('>HH', fv_plain, 1024, 0x482b, 4)
pack_into('>III', fv_plain, 1064, 4096, 4, 4)
fv[65536:] = xts(fv_plain, vmk + sha256(vmk + family).digest()[:16], 512)
write(source, 'corestorage.img', fv)
write(oracle, 'corestorage.img', fv_plain)

# Existing test-only NTFS encryption generator with a deterministic VMK and
# password-free marker in a made-up memory-image file, not acquired RAM.
spec = importlib.util.spec_from_file_location('bitlocker_fixture', repo / 'scripts/synthetic-bitlocker.py')
module = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(module)
encrypted = module.encrypted_ntfs(plain, 1)
# Add a synthetic nested recovery datum for the VMK→recovery-key verifier.
# Keep the existing authenticated FVEK independent of this extra protector.
metadata = len(plain)
encrypted[3:11] = b'-FVE-FS-'
put(encrypted, 0xb0, 'Q', metadata)
entry_size = unpack_from('<I', encrypted, metadata + 64)[0]
recovery_bytes = (111111 // 11).to_bytes(2, 'little') * 8
datum = module.entry(0, 1, bytes(4) + recovery_bytes)
ccm = module.entry(0, 5, module.wrap(bytes([0x47]) * 32, b'E5-recovery!', datum))
stretch = module.entry(0, 3, bytes(20) + ccm)
extra = module.entry(2, 8, bytes(26) + (0x800).to_bytes(2, 'little') + stretch)
begin = metadata + 64 + entry_size
encrypted[begin:begin + len(extra)] = extra
put(encrypted, metadata + 64, 'I', entry_size + len(extra))
put(encrypted, metadata + 72, 'I', 48)
whole = module.mbr([encrypted])
write(source, 'bitlocker.img', whole)
memory = bytearray(65536)
memory[1337:1349] = bytes.fromhex('2c0005000100000020200000')
memory[1349:1381] = bytes([0x47]) * 32
write(source, 'memory.img', memory)
# Native export overlays the entire decrypted BitLocker virtual volume, not
# only the NTFS payload. Another fixed-CLI export is the complete-byte oracle;
# this plaintext is an independent oracle within that volume.
write(oracle, 'ntfs.img', plain)
for name in ('luks1.img', 'luks2.img', 'veracrypt.hc', 'hidden.hc'):
    copyfile(native / 'tests/data/encrypted' / name, source / name)
copyfile(native / 'tests/data/encrypted/plain.img', oracle / 'container.img')
