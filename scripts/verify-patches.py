"""Replay each pinned source's approved patches over clean CRLF Git blobs."""
from pathlib import Path
import hashlib
import json
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def replay(source, patches, inspect_stage=None):
    if not __debug__:
        raise SystemExit('Patch replay requires Python assertions')
    native = ROOT / 'third-party' / source['name']
    commit = subprocess.check_output(['git', '-C', str(native), 'rev-parse', 'HEAD'], text=True).strip()
    assert commit == source['commit'], source['name']
    selected = [patch for patch in patches if patch['source'] == source['name']]
    names = {name for patch in selected for name in patch['files']}
    with tempfile.TemporaryDirectory(prefix='mailuo-patch-replay-') as temporary:
        folder = Path(temporary).resolve()
        assert folder.parent == Path(tempfile.gettempdir()).resolve()

        def git(*args):
            subprocess.run(['git', '-C', str(folder), *args], check=True, capture_output=True)

        git('init', '-q')
        git('config', 'core.autocrlf', 'true')
        for name in names:
            original = subprocess.run(['git', '-C', str(native), 'show', f'{commit}:{name}'], capture_output=True)
            if original.returncode:
                continue
            target = folder / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(original.stdout.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n'))
        git('add', '.')
        for patch in selected:
            path = ROOT / patch['path']
            assert hashlib.sha256(path.read_bytes()).hexdigest() == patch['sha256']
            git('apply', '--check', str(path))
            git('apply', str(path))
            for name, digest in patch['files'].items():
                actual = (folder / name).read_bytes().replace(b'\r\n', b'\n')
                assert hashlib.sha256(actual).hexdigest() == digest['sha256Lf'], name
            if inspect_stage:
                inspect_stage(patch, folder)
        final = {name: digest for patch in selected for name, digest in patch['files'].items()}
        for name, digest in final.items():
            actual = (native / name).read_bytes().replace(b'\r\n', b'\n')
            assert hashlib.sha256(actual).hexdigest() == digest['sha256Lf'], name
    return {'source': source['name'], 'commit': commit, 'patches': len(selected),
            'uniqueFiles': len(names), 'stageHashes': True, 'crlfReplay': True,
            'patchSha256': [patch['sha256'] for patch in selected]}


def main():
    baseline = json.loads((ROOT / 'baseline.lock.json').read_text(encoding='utf-8'))
    sources = [replay(source, baseline.get('localPatches', [])) for source in baseline['sources']]
    result = {'passed': True,
              'inputs': [{'path': 'baseline.lock.json',
                          'sha256': hashlib.sha256((ROOT / 'baseline.lock.json').read_bytes()).hexdigest()}], 'sources': sources, 'patches': sum(item['patches'] for item in sources),
              'uniqueFiles': sum(item['uniqueFiles'] for item in sources), 'stageHashes': True,
              'crlfReplay': True, 'patchSha256': [digest for item in sources for digest in item['patchSha256']]}
    version = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['version']
    (ROOT / 'artifacts').mkdir(exist_ok=True)
    (ROOT / f'artifacts/patch-{version}-verification.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result))


if __name__ == '__main__':
    main()
