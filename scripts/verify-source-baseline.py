"""Audit fixed source provenance and package contents without building native programs."""
import hashlib
import json
import platform
import runpy
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import zipfile
from pathlib import Path

from upstream_patches import changed_files, verify_patches

ROOT = Path(__file__).resolve().parents[1]


def load(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def sha(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def git(repository, *args):
    return subprocess.check_output(['git', '-C', str(repository), *args])


def archive_tree(repository, commit, destination):
    assert git(repository, 'rev-parse', 'HEAD').decode().strip() == commit
    blobs = {}
    links = {}
    for entry in git(repository, 'ls-tree', '-r', '--full-tree', '-z', commit).split(b'\0'):
        if not entry:
            continue
        meta, name = entry.decode('utf-8').split('\t', 1)
        mode, kind, oid = meta.split()
        (links if kind == 'commit' else blobs)[name] = (mode, oid)
    git(repository, '-c', 'core.autocrlf=false', '-c', 'core.eol=lf',
        'archive', '--format=tar', f'--output={destination}', commit)
    with tarfile.open(destination, 'r:') as archive:
        seen = set()
        for member in archive:
            if member.isdir():
                continue
            assert member.name not in seen and member.name in blobs, member.name
            mode, oid = blobs[member.name]
            if member.issym():
                assert mode == '120000'
                content = member.linkname.encode('utf-8')
            else:
                assert member.isfile() and mode in ('100644', '100755')
                assert bool(member.mode & 0o100) == (mode == '100755')
                with archive.extractfile(member) as stream:
                    content = stream.read()
            # A Git blob ID covers the canonical bytes and length, independent of checkout CRLF.
            header = f'blob {len(content)}\0'.encode('ascii')
            assert hashlib.sha1(header + content).hexdigest() == oid, member.name
            seen.add(member.name)
        assert seen == set(blobs)
    return {'commit': commit, 'tree': git(repository, 'rev-parse', f'{commit}^{{tree}}').decode().strip(),
            'archiveSha256': sha(destination), 'files': len(blobs), 'gitlinks': links}


def check_package(path, required):
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        prefix = 'mailuo-forensics/'
        manifest_name = prefix + 'SOURCE_MANIFEST.json'
        manifest = json.loads(archive.read(manifest_name))['files']
        entries = archive.namelist()
        assert len(entries) == len(set(entries))
        assert set(entries) == {manifest_name, *(prefix + name for name in manifest)}
        assert required <= manifest.keys()
        for name, expected in manifest.items():
            assert not {'.work', 'artifacts', '.git', 'target', 'node_modules'}.intersection(Path(name).parts)
            assert Path(name).suffix.lower() not in {'.evtx', '.sqlite', '.exe', '.dll', '.sqlite-wal', '.sqlite-shm'}
            assert hashlib.sha256(archive.read(prefix + name)).hexdigest() == expected, name
    return {'files': len(manifest), 'sha256': sha(path), 'crcVerified': True}


def main():
    if not __debug__:
        raise SystemExit('Source provenance checks require Python assertions')
    lock_path = ROOT / 'baseline.lock.json'
    baseline = load(lock_path)
    work = Path(tempfile.mkdtemp(prefix='source-baseline-', dir=ROOT / '.work'))
    patches = baseline['localPatches']
    replay = runpy.run_path(str(ROOT / 'scripts/verify-patches.py'))['replay']
    trees = {}
    stages = []
    inputs = {'baseline.lock.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'pnpm-lock.yaml',
              'scripts/verify-source-baseline.py', 'scripts/package-source.py',
              'scripts/verify-patches.py', 'scripts/upstream_patches.py'}
    notices = (ROOT / 'THIRD_PARTY_NOTICES.md').read_text(encoding='utf-8')
    assert load(ROOT / 'package.json')['license'] == 'AGPL-3.0-only'
    for source in baseline['sources']:
        name = source['name']
        repository = ROOT / 'third-party' / name
        assert source['commit'] in notices and source['repository'].removesuffix('.git') in notices
        verify_patches(source, patches)
        stages.append(replay(source, patches))
        trees[name] = archive_tree(repository, source['commit'], work / f'{name}.tar')
        for relative, expected in source['files'].items():
            blob = git(repository, 'show', f"{source['commit']}:{relative}")
            assert hashlib.sha256(blob).hexdigest() == expected, relative
        cargo = repository / ('src-tauri/Cargo.toml' if name == 'LovelyCarve' else 'Cargo.toml')
        assert tomllib.loads(cargo.read_text(encoding='utf-8'))['package']['license'] == source['license']
        inputs.add(f'third-party/{name}/LICENSE')

    carve = ROOT / 'third-party/LovelyCarve'
    plugin_sha = next(s['pluginsCommit'] for s in baseline['sources'] if s['name'] == 'LovelyCarve')
    assert trees['LovelyCarve']['gitlinks'] == {'plugins': ('160000', plugin_sha)}
    assert plugin_sha in notices and not changed_files(carve / 'plugins')
    trees['LovelyCarve/plugins'] = archive_tree(carve / 'plugins', plugin_sha, work / 'LovelyCarve-plugins.tar')
    assert not trees['LovelyCarve/plugins']['gitlinks']
    assert tomllib.loads((carve / 'plugins/Cargo.toml').read_text(encoding='utf-8'))['workspace']['package']['license'] == 'AGPL-3.0-only'
    inputs.update({'third-party/LovelyCarve/plugins/LICENSE', 'third-party/LovelyCarve/plugins/Cargo.lock',
                   'third-party/LovelyCarve/THIRD_PARTY_NOTICES.md',
                   'third-party/LovelyCarve/src-tauri/vendor/ios-backup/LICENSE',
                   'third-party/LovelyCarve/src-tauri/vendor/ios-backup/UPSTREAM.md'})
    for relative in ('LICENSE', 'third-party/LovelyCarve/LICENSE', 'third-party/LovelyCarve/plugins/LICENSE',
                     'third-party/LovelyWinInspect/LICENSE'):
        assert 'GNU AFFERO GENERAL PUBLIC LICENSE' in (ROOT / relative).read_text(encoding='utf-8')

    candidate_patches = ['third-party/candidate-patches/' + name for name in
                         ('wi-event-diagnostics.patch', 'wi-offline-event-file.patch')]
    build = load(ROOT / 'artifacts/wi-offline-build.json')
    assert [sha(ROOT / name) for name in candidate_patches] == build['patchChain']
    prepared = runpy.run_path(str(ROOT / 'scripts/prepare-wi-offline.py'))['prepare']()
    built = Path(load(ROOT / 'artifacts/wi-offline-work.json')['source'])
    for name in ('src/main.rs', 'src/collect/eventlog.rs', 'src/collect/mod.rs', 'src/model.rs', 'Cargo.lock'):
        assert (Path(prepared['source']) / name).read_text(encoding='utf-8') == (built / name).read_text(encoding='utf-8')

    patch_files = {entry['path'] for entry in patches} | set(candidate_patches)
    inputs.update(patch_files)
    package = work / 'source-verification.zip'
    subprocess.run([sys.executable, str(ROOT / 'scripts/package-source.py'), str(package)], check=True, capture_output=True)
    packaged = check_package(package, patch_files | {'LICENSE', 'THIRD_PARTY_NOTICES.md', 'baseline.lock.json', 'pnpm-lock.yaml'})

    fixed = load(ROOT / 'artifacts/csv-0.10.0-baseline-hashes.json')
    assert all(sha(Path(record['Path'])).lower() == record['Hash'].lower() for record in fixed)
    previous = load(ROOT / 'artifacts/wi-candidate-build.json')
    assert sha(Path(previous['path'])).lower() == previous['sha256'].lower()
    assert sha(Path(build['binaryPath'])) == build['binarySha256']
    target = {'kind': 'baseline', 'id': 'source-baseline', 'sha256': sha(lock_path)}
    environment = {'mode': 'source-provenance', 'platform': sys.platform, 'architecture': platform.machine()}
    archived = {name: value['archiveSha256'] for name, value in trees.items()}
    source_sha = hashlib.sha256(json.dumps(archived, sort_keys=True).encode('utf-8')).hexdigest()
    scenarios = [dict(id=identifier, sampleSha256=sample, environment=environment, target=target, passed=True)
                 for identifier, sample in [('P0-01-source-trees', source_sha),
                                            ('P0-01-patch-replay', target['sha256']),
                                            ('P0-01-notices-and-source-package', packaged['sha256'])]]
    result = dict(format='scenario-receipt-v1', passed=True, kind='source-provenance', scenarios=scenarios,
                  inputs=[dict(path=name, sha256=sha(ROOT / name)) for name in sorted(inputs)],
                  trees=trees, patchReplay=stages, candidatePatchReplay=True, sourcePackage=packaged,
                  pinnedArtifactHashesVerified=len(fixed), candidateHashesVerified=2,
                  gitVersion=git(ROOT, '--version').decode().strip())
    (ROOT / 'artifacts/p0-01-source-baseline.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    (work / 'verification.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(dict(passed=True, trees=len(trees), patches=sum(row['patches'] for row in stages),
                          patchFiles=sum(row['uniqueFiles'] for row in stages), packagedFiles=packaged['files'])))


if __name__ == '__main__':
    main()
