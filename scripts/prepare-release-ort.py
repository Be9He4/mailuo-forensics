#!/usr/bin/env python3
"""Extract the two pinned CPU runtime DLLs and their notices from the official Windows wheel."""
import hashlib
import sys
import zipfile

from release_layout import ROOT, SPEC, digest, file, load_json, plain

WHEEL = '.work/windows-deps/onnxruntime-1.24.2-cp312-cp312-win_amd64.whl'
SHA = 'ebcee9276420a65e5fa08b05f18379c2271b5992617e5bdc0d0d6c5ea395c1a1'
MEMBERS = {'onnxruntime.dll': 'capi/onnxruntime.dll',
           'onnxruntime_providers_shared.dll': 'capi/onnxruntime_providers_shared.dll',
           'licenses/ONNX-LICENSE': 'LICENSE', 'licenses/ONNX-ThirdPartyNotices.txt': 'ThirdPartyNotices.txt'}


def main():
    wheel = file(ROOT / WHEEL)
    if digest(wheel) != SHA:
        raise ValueError('unexpected ORT wheel SHA-256')
    pins = load_json(ROOT / SPEC)['native']
    with zipfile.ZipFile(wheel) as z:
        for name, member in MEMBERS.items():
            data = z.read('onnxruntime/' + member)
            dest = plain(ROOT / pins[name]['source'])
            expected = pins[name]['sha256']
            if hashlib.sha256(data).hexdigest() != expected or (dest.exists() and digest(dest) != expected):
                raise ValueError(f'ORT payload or existing destination mismatch: {name}')
            if not dest.exists():
                dest.parent.mkdir(parents=True, exist_ok=True)
                with dest.open('xb') as out:
                    out.write(data)
            print(dest)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, zipfile.BadZipFile) as error:
        sys.exit(str(error))
