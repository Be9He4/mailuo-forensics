"""Extract the hash-pinned Microsoft ONNX Runtime shared library for Linux development only."""
from pathlib import Path
import hashlib
import io
import json
import platform
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]

def main():
    if platform.system() != 'Linux' or platform.machine() not in {'x86_64', 'AMD64'}:
        raise SystemExit('This optional runtime helper is only for Linux x64; use the upstream platform build on Windows.')
    lock = json.loads((ROOT / 'engines/runtime.lock.json').read_text())
    data = urllib.request.urlopen(lock['source'], timeout=120).read()
    if hashlib.sha256(data).hexdigest() != lock['sha256']:
        raise SystemExit('Runtime archive hash mismatch')
    destination = ROOT / 'engines/runtime/linux-x64'
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for name in archive.namelist():
            leaf = Path(name).name
            if leaf.startswith('libonnxruntime') and '.so' in leaf:
                (destination / leaf).write_bytes(archive.read(name))
            if name.endswith('.dist-info/licenses/LICENSE'):
                (destination / 'LICENSE').write_bytes(archive.read(name))
    library = destination / 'libonnxruntime.so.1.24.2'
    if not library.is_file():
        raise SystemExit('Expected library is missing')
    for name in ['libonnxruntime.so', 'libonnxruntime.so.1']:
        link = destination / name
        if not link.exists():
            link.symlink_to(library.name)
    print(destination)

if __name__ == '__main__':
    main()
