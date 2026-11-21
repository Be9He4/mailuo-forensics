"""Bind an isolated build receipt to its current PE outputs and source manifest."""
import argparse
import hashlib
import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def bound_input(path):
    return dict(path=path.relative_to(ROOT).as_posix(), sha256=sha(path))


def verify_pe(path):
    with path.open('rb') as stream:
        header = stream.read(64)
        assert header[:2] == b'MZ' and len(header) == 64, path.name
        stream.seek(struct.unpack_from('<I', header, 60)[0])
        assert stream.read(6) == b'PE\0\0\x64\x86', path.name


def main():
    if not __debug__:
        raise SystemExit('PE receipt auditing requires Python assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    args = parser.parse_args()
    work = args.work.resolve(strict=True)
    assert work.parent == (ROOT / '.work').resolve() and work.name.startswith(('nr-wi-', 'nr-lc-'))
    receipt_path = work / 'receipt.json'
    receipt = json.loads(receipt_path.read_text(encoding='utf-8'))
    assert receipt['passed'] is True and receipt['kind'] == 'pinned-native-release-build'
    scenario, = receipt['scenarios']
    assert scenario['passed'] is True and scenario['target']['kind'] == 'baseline'
    mode = 'wi' if work.name.startswith('nr-wi-') else 'lc'
    assert scenario['id'] == f'P0-04-{mode.upper()}-LOCKED-RELEASE'
    assert '--release' in receipt['recipe'] and '--locked' in receipt['recipe']
    assert receipt['rust'].startswith('rustc 1.99.1 ')
    assert receipt['dependents'] and 'version' in receipt['probes']['probes']
    for row in receipt['inputs']:
        source = (ROOT / row['path']).resolve(strict=True)
        assert source.is_relative_to(ROOT) and sha(source) == row['sha256']

    source_manifest = work / 'source-manifest.json'
    sources = json.loads(source_manifest.read_text(encoding='utf-8'))
    source_sha = hashlib.sha256(json.dumps(sources, sort_keys=True).encode()).hexdigest()
    assert source_sha == scenario['sampleSha256'] == receipt['sourceManifestSha256']
    assert len(sources) == receipt['sourceFiles']
    for name, expected in sources.items():
        copied = (work / 'source' / name).resolve(strict=True)
        assert copied.is_relative_to(work / 'source') and sha(copied) == expected, name

    release = work / 'target/release'
    exe = 'LovelyWinInspect.exe' if mode == 'wi' else 'lovelycarve-cli.exe'
    assert receipt['binaries'][exe] == scenario['target']['sha256']
    if mode == 'lc':
        assert receipt['probes']['protocolVersion'] == 3
        assert 'synthetic byte range' in receipt['probes']['probes']
    for name, expected in receipt['binaries'].items():
        assert Path(name).name == name
        file = release / name
        verify_pe(file)
        assert sha(file) == expected, name

    receipt['inputs'].extend(bound_input(path) for path in
                             [Path(__file__), receipt_path, source_manifest,
                              *(release / name for name in receipt['binaries'])])
    receipt['peArchitecture'] = 'x86_64'
    output = work / 'audited-receipt.json'
    with output.open('x', encoding='utf-8') as stream:
        json.dump(receipt, stream, indent=2)
        stream.write('\n')
    print(json.dumps(dict(passed=True, target=mode, outputs=len(receipt['binaries']),
                          output=output.relative_to(ROOT).as_posix())))


if __name__ == '__main__':
    main()
