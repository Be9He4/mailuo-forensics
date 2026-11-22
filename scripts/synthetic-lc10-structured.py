"""Independent, inert LC10 fixtures. No installed binaries or private data."""
from pathlib import Path
from struct import pack
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(sys.argv[1])
root.mkdir()
source = root / "source"
source.mkdir()


def u32(value):
    return pack("<I", value)


def u64(value):
    return pack("<Q", value)


def gguf_string(value):
    data = value.encode()
    return u64(len(data)) + data


# ELF64 ET_DYN with a single read-only segment; Mach-O 64-bit empty object.
elf = pack("<16sHHIQQQIHHHHHH", b"\x7fELF\x02\x01\x01", 3, 62, 1,
           0xFEDCBA9876543210, 64, 0, 0, 64, 56, 1, 0, 0, 0)
elf += pack("<II6Q", 1, 4, 0, 0x400000, 0x400000, 120, 120, 4096)
(source / "sample.elf").write_bytes(elf)
(source / "sample.macho").write_bytes(pack("<8I", 0xFEEDFACF, 0x01000007, 3, 1, 0, 0, 0, 0))
# DOS stub + PE32+ header, no sections or data directories.
pe = bytearray(512)
pe[:2] = b"MZ"
pe[60:64] = u32(64)
pe[64:88] = b"PE\0\0" + pack("<HHIIIHH", 0x8664, 0, 0, 0, 0, 112, 2)
pe[88:90] = pack("<H", 0x20B)
pe[112:120] = u64(0x140000000)
pe[120:128] = pack("<II", 4096, 512)
pe[144:152] = pack("<II", 4096, 512)
pe[156:158] = pack("<H", 3)
(source / "sample.exe").write_bytes(pe)

gguf = b"GGUF" + u32(3) + u64(1) + u64(3)
gguf += gguf_string("general.architecture") + u32(8) + gguf_string("llama")
gguf += gguf_string("general.name") + u32(8) + gguf_string("Synthetic GGUF")
gguf += gguf_string("synthetic.u64") + u32(10) + u64(2**64 - 1)
gguf += gguf_string("sample.weight") + u32(2) + u64(4) + u64(8) + u32(30) + u64(0)
(source / "sample.gguf").write_bytes(gguf + bytes((-len(gguf)) % 32 + 64))

swap = bytearray(8192)
swap[:10] = b"b0VIM 9.0\0"
swap[12:28] = pack("<4I", 4096, 1_700_000_000, 42, 1234)
swap[28:37] = b"synthetic"
swap[68:72] = b"wsl2"
swap[108:123] = b"/demo/notes.txt"
swap[4096:4098] = b"ad"
swap[4104:4108] = u32(64)
line = b"synthetic recovered line\0"
swap[4160:4160 + len(line)] = line
(source / ".sample.swp").write_bytes(swap)

oracle = root / "plaintext"
oracle.mkdir()
members = {
    "hello.txt": "只读 ZIP 内容\n".encode(),
    "binary.bin": bytes([0, 255, 254, 128, 65]),
    "nested/hello.txt": b"nested member",
    "large.txt": b"x" * (1024 * 1024 + 7),
}
with ZipFile(source / "sample.zip", "w", compression=ZIP_DEFLATED) as archive:
    archive.mkdir("nested/")
    for name, data in members.items():
        archive.writestr(ZipInfo(name, date_time=(2023, 11, 14, 22, 13, 20)), data,
                         compress_type=ZIP_DEFLATED)
        path = oracle / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

# Mark one stored entry encrypted (no password or private content involved).
# Separately flip a stored byte while preserving its CRC and central directory.
with ZipFile(source / "corrupt-member.zip", "w") as archive:
    archive.writestr("member.txt", b"original")
raw = bytearray((source / "corrupt-member.zip").read_bytes())
central = raw.index(b"PK\x01\x02")
encrypted = raw.copy()
encrypted[6] |= 1
encrypted[central + 8] |= 1
(source / "encrypted-member.zip").write_bytes(encrypted)
raw[30 + len("member.txt")] ^= 1
(source / "corrupt-member.zip").write_bytes(raw)
# Keep each format signature but omit structural bytes needed by its parser.
(source / "broken.elf").write_bytes(elf[:24])
(source / "broken.gguf").write_bytes(gguf[:20])
(source / "broken.zip").write_bytes((source / "sample.zip").read_bytes()[:40])
(source / "broken.swp").write_bytes(swap[:80])
