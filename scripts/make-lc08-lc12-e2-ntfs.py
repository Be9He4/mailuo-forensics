"""Write an invented resident file payload to a copy of the vendored NTFS fixture."""
import sys
from pathlib import Path

# Shared NTFS fixture routines handle resident attributes and sector fixups.
from importlib.util import module_from_spec, spec_from_file_location

spec = spec_from_file_location("ntfs_fixture", Path(__file__).with_name("make-lc-forensic-fixtures.py"))
ntfs = module_from_spec(spec)
spec.loader.exec_module(ntfs)
disk = bytearray(ntfs.NTFS.read_bytes())
assert disk[3:11] == b"NTFS    " and ntfs.unpack("H", disk, 11) == 512
mft = ntfs.unpack("Q", disk, 48) * 512
record = ntfs.get_record(disk, mft, 65)
attrs = []
changes = 0
for kind, attribute in ntfs.attributes(record):
    if kind == 0x80 and attribute[8] == 0 and attribute[9] == 0:
        assert ntfs.content(attribute) == b"12345"
        attribute = ntfs.attr(0x80, ntfs.unpack("H", attribute, 14), b"E2LOG")
        changes += 1
    attrs.append(attribute)
assert changes == 1
ntfs.put_record(disk, mft, 65, record, attrs)
with Path(sys.argv[1]).open("xb") as image:
    image.write(disk)
