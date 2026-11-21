"""Freeze the scoped 0.9.1 source and public verification archives, with independent CRC/SHA/privacy checks."""
from pathlib import Path
import hashlib
import json
import sqlite3
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = '0.9.1'

def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()

def load(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def main():
    assert load(ROOT / 'package.json')['version'] == VERSION
    artifacts = ROOT / 'artifacts'
    old = load(artifacts / 'delivery-0.9.0.json')
    previous = {}
    for key in ['source', 'verification']:
        path = Path(old[key]['path'])
        previous[path.name] = digest(path)
        assert previous[path.name] == old[key]['sha256']
    for name, expected in old['previousArchivesUnchanged'].items():
        assert digest(ROOT.parent / name) == expected
        previous[name] = expected
    native_paths = {'cliSha256': 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe', 'dokanSha256': 'third-party/LovelyCarve/src-tauri/target/debug/dokan2.dll', 'wininspectSha256': 'third-party/LovelyWinInspect/target/release/LovelyWinInspect.exe'}
    binaries = {key: digest(ROOT / path) for key, path in native_paths.items()}
    assert all(value == old[key] for key, value in binaries.items())
    with zipfile.ZipFile(old['source']['path']) as archive:
        assert archive.read('mailuo-forensics/baseline.lock.json') == (ROOT / 'baseline.lock.json').read_bytes()
        assert archive.read('mailuo-forensics/pnpm-lock.yaml') == (ROOT / 'pnpm-lock.yaml').read_bytes()
        old_manifest = json.loads(archive.read('mailuo-forensics/SOURCE_MANIFEST.json'))['files']

    names = [
        'delivery-0.9.1-synthetic.json', 'delivery-0.9.1-synthetic-desktop.json',
        'delivery-0.9.1-private.json', 'delivery-0.9.1-private-desktop.json',
        'native-app-0.9.1-verification.json', 'report-0.9.1-api.json', 'report-0.9.1-desktop.json',
        'directory-0.9.1-desktop.json', 'bundle-0.9.1-api.json', 'bundle-0.9.1-desktop.json',
        'patch-0.9.1-verification.json', 'p0-p1-0.9.1-review.json',
    ]
    for name in names:
        report = load(artifacts / name)
        assert report.get('passed') is True or report.get('inventoryMatchesCurrentPinnedSources') is True, name
    log = (artifacts / 'check-0.9.1-final.log').read_text(encoding='utf-8-sig')
    assert '127 passed' in log and '1 skipped' in log and 'Module boundaries verified' in log and 'built in' in log
    assert load(artifacts / 'bundle-0.9.1-api.json')['schema'] == 7
    private = load(artifacts / 'delivery-0.9.1-private.json')
    assert private['originalRowsUnchanged'] and not private['newCollectionExecuted']
    final = {'passed': True, 'version': VERSION, 'date': '2026-10-28', 'reports': names, 'selfTests': {'files': 21, 'passed': 127, 'skipped': 1, 'newDeliveryTests': 8}, 'schemaVersion': 7, 'nativeRebuilt': False, 'nativeTests': {'rerun': False, 'previousVersion': '0.9.0', 'previousPassed': 34}, 'baselineUnchanged': True, 'pnpmLockUnchanged': True, **binaries, 'newHostCollectionExecuted': False, 'privateAcceptance': {'runs': 2, 'reports': 2, 'errorsPerReport': 5, 'logGapsPerReport': 2, 'attachments': 22, 'recordsAudited': 29}, 'syntheticRecordsAudited': 22, 'p0P1OverallAccepted': False, 'checklist': 'docs/P0-P1-REVIEW-0.9.1.md', 'remaining': ['native GUI', 'other Windows environments', 'real EVTX', 'drivers/install distribution', 'real Windows-created 4Kn', 'remaining full format and performance matrix'], 'previousArchivesUnchanged': previous}
    (artifacts / 'final-0.9.1-verification.json').write_text(json.dumps(final, ensure_ascii=False, indent=2), encoding='utf-8')

    source = ROOT.parent / f'mailuo-forensics-{VERSION}-final-source.zip'
    subprocess.run([sys.executable, str(ROOT / 'scripts/package-source.py'), str(source)], check=True, capture_output=True)
    with zipfile.ZipFile(source) as archive:
        assert archive.testzip() is None
        manifest = json.loads(archive.read('mailuo-forensics/SOURCE_MANIFEST.json'))['files']
        assert set(archive.namelist()) == {'mailuo-forensics/' + name for name in manifest} | {'mailuo-forensics/SOURCE_MANIFEST.json'}
        for name, expected in manifest.items():
            data = archive.read('mailuo-forensics/' + name)
            assert hashlib.sha256(data).hexdigest() == expected == digest(ROOT / name)
        changes = {'from': '0.9.0', 'to': VERSION, 'added': sorted(set(manifest) - set(old_manifest)), 'changed': sorted(name for name in set(manifest) & set(old_manifest) if manifest[name] != old_manifest[name]), 'removed': sorted(set(old_manifest) - set(manifest))}
    (artifacts / 'source-changes-0.9.1.json').write_text(json.dumps(changes, indent=2), encoding='utf-8')

    selected = [artifacts / name for name in names + ['final-0.9.1-verification.json', 'source-changes-0.9.1.json']]
    selected += [artifacts / name for name in ['check-0.9.1-final.log', 'build-0.9.1-final.log', 'native-app-0.9.1.log', 'delivery-0.9.1-synthetic.log', 'delivery-0.9.1-synthetic-desktop.log', 'delivery-0.9.1-private.log', 'delivery-0.9.1-private-desktop.log', 'report-0.9.1-api.log', 'report-0.9.1-desktop.log', 'directory-0.9.1-desktop.log', 'bundle-0.9.1-api.log', 'bundle-0.9.1-desktop.log', 'patch-0.9.1.log', 'delivery-0.9.1-synthetic.png', 'delivery-0.9.1-offline.png']]
    selected += [ROOT / 'docs' / name for name in ['PLAN-0.9.1-DELIVERY.md', 'IMPLEMENTATION-0.9.1.md', 'REVIEW-0.9.1.md', 'P0-P1-REVIEW-0.9.1.md']]
    verification = ROOT.parent / f'mailuo-forensics-{VERSION}-verification.zip'
    verification_manifest = {str(path.relative_to(ROOT)).replace('\\', '/'): {'bytes': path.stat().st_size, 'sha256': digest(path)} for path in selected}
    with zipfile.ZipFile(verification, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for path in selected:
            archive.write(path, str(path.relative_to(ROOT)).replace('\\', '/'))
        archive.writestr('VERIFICATION_MANIFEST.json', json.dumps(verification_manifest, indent=2))
    with zipfile.ZipFile(verification) as archive:
        assert archive.testzip() is None
        assert set(archive.namelist()) == set(verification_manifest) | {'VERIFICATION_MANIFEST.json'}
        for name, entry in verification_manifest.items():
            data = archive.read(name)
            assert len(data) == entry['bytes'] and hashlib.sha256(data).hexdigest() == entry['sha256'] == digest(ROOT / name)

    live = load(artifacts / 'collection-0.9.0-live-desktop.json')
    original = ROOT / '.work' / live['privateRunId'] / 'workspace/workspace.sqlite'
    with sqlite3.connect(original.as_uri() + '?mode=ro', uri=True) as connection:
        hostnames = [json.loads(row[0])['hostname'] for row in connection.execute('SELECT record FROM acquisitions')]
    for path in [source, verification]:
        with zipfile.ZipFile(path) as archive:
            for name in archive.namelist():
                assert not {'.work', 'node_modules', 'target', 'native-cases', 'collection-runs', '__pycache__'}.intersection(Path(name).parts), name
                assert not name.endswith(('.sqlite', '.evtx')) and '/private-desktop.png' not in name
                data = archive.read(name)
                for hostname in hostnames:
                    assert hostname.encode('utf-8') not in data, f'private identity in {name}'
    delivery = {'version': VERSION, 'date': '2026-10-28', 'source': {'path': str(source), 'bytes': source.stat().st_size, 'files': len(manifest), 'sha256': digest(source)}, 'verification': {'path': str(verification), 'bytes': verification.stat().st_size, 'files': len(verification_manifest) + 1, 'sha256': digest(verification)}, **binaries, 'baselineUnchanged': True, 'manifestMatchesWorkingFiles': True, 'crcChecksPassed': True, 'previousArchivesUnchanged': previous, 'privateCaptureExcluded': True, 'privateHostIdentityFieldsExcluded': True, 'p0P1OverallAccepted': False}
    assert all(digest(ROOT.parent / name) == expected for name, expected in previous.items())
    (artifacts / 'delivery-0.9.1.json').write_text(json.dumps(delivery, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(delivery))

if __name__ == '__main__':
    main()
