"""Build isolated, regular-file-only NTFS fixture tools. No host mounting.

NTFS-3G 2022.10.3 is GPL-2.0-or-later; upstream notices remain in its source.
The local file adapter and fixed numeric test owner replace host-only services.
"""
from pathlib import Path
import hashlib
import json
import os
import subprocess
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / '.tools/ntfs3g'
SUPPORT = ROOT / 'scripts/fixtures/ntfs3g'
URL = 'https://codeload.github.com/tuxera/ntfs-3g/tar.gz/refs/tags/2022.10.3'


def main():
    BASE.mkdir(parents=True, exist_ok=True)
    archive = BASE / 'source.tar.gz'
    if not archive.exists():
        with urllib.request.urlopen(URL, timeout=60) as response:
            archive.write_bytes(response.read())
    expected = json.loads((SUPPORT / 'upstream.json').read_text())['sha256']
    assert hashlib.sha256(archive.read_bytes()).hexdigest() == expected
    source = BASE / 'ntfs-3g-2022.10.3'
    with tarfile.open(archive) as compressed:
        compressed.extractall(BASE, filter='data')
    (source / 'config.h').write_bytes((SUPPORT / 'config.h').read_bytes())
    formatter = source / 'ntfsprogs/mkntfs.c'
    formatter.write_text(formatter.read_text(encoding='utf-8').replace('sbuf.st_blocks', '(sbuf.st_size / 512)'), encoding='utf-8')
    output = BASE / 'build'
    output.mkdir(exist_ok=True)
    gcc = os.environ.get('MAILUO_FIXTURE_GCC', str(ROOT / '.tools/strawberry/c/bin/gcc.exe'))
    sources = sorted(p for p in (source / 'libntfs-3g').glob('*.c') if p.stem not in
                     ['unix_io', 'win32_io', 'device_io', 'ioctl', 'gnome-vfs-method', 'gnome-vfs-module'])
    common = [gcc, '-O1', '-ffunction-sections', '-fdata-sections', '-Wl,--gc-sections',
              '-DHAVE_CONFIG_H', '-D__USE_MINGW_ANSI_STDIO=1', '-D_FILE_OFFSET_BITS=64',
              '-Dsrandom=srand', '-Drandom=rand', '-I' + str(SUPPORT),
              '-I' + str(source), '-I' + str(source / 'include/ntfs-3g'), *map(str, sources),
              str(SUPPORT / 'file_io.c'), str(SUPPORT / 'host_compat.c')]
    for tool in ['mkntfs', 'populate']:
        extra = [str(source / 'ntfsprogs' / (n + '.c')) for n in ['attrdef', 'boot', 'sd', 'mkntfs', 'utils']] if tool == 'mkntfs' else [str(SUPPORT / 'populate.c')]
        result = subprocess.run(common + extra + ['-o', str(output / (tool + '.exe'))], capture_output=True)
        (output / (tool + '-rebuild.log')).write_bytes(result.stdout + result.stderr)
        result.check_returncode()
    report = {'upstream': {'url': URL, 'sha256': expected, 'version': '2022.10.3'},
              'gcc': subprocess.check_output([gcc, '--version']).decode().splitlines()[0],
              'supportFiles': {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in SUPPORT.iterdir() if p.is_file()},
              'binaries': {n: hashlib.sha256((output / (n + '.exe')).read_bytes()).hexdigest() for n in ['mkntfs', 'populate']},
              'scope': 'Offline regular-file fixtures only, fixed numeric owner 0, no host users/groups, no driver or mount'}
    (output / 'provenance.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
