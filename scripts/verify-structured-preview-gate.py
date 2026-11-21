"""Replay production structured preview on owned copies and audit the resulting receipts."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / '.work'
CLI_DIR = 'third-party/LovelyCarve/src-tauri/target/debug'
PIN = 'artifacts/csv-0.10.0-baseline-hashes.json'
CORPUS = 'artifacts/realm-fixture-provenance-0.10.0.json'
CASES = (
    ('SQLITE-WAL', 'sqlite', 'sqlite-native-', 'source',
     'verify-sqlite-native', 'smoke-sqlite-desktop'),
    ('SQLITE-RECOVERY-CIPHER', 'sqlite-recovery', 'sqlite-recovery-', 'source',
     'verify-sqlite-recovery', 'smoke-sqlite-recovery-desktop'),
    ('REALM-WIRE', 'realm', 'realm-native-', 'source',
     'verify-realm-native', 'smoke-realm-desktop'),
    ('BCP', 'bcp', 'bcp-', 'sources', 'verify-bcp', 'smoke-bcp'),
    ('CSV-TSV', 'csv', 'csv-', 'source', 'verify-csv', 'smoke-csv'),
)


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def identity(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def source_snapshot(root):
    return {path.relative_to(root).as_posix(): (digest(path), path.stat().st_mtime_ns)
            for path in sorted(root.rglob('*')) if path.is_file() and not path.is_symlink()}


def sqlite_oracle(work, fixture, native):
    oracle = work / 'sqlite-oracle'
    oracle.mkdir()
    assert set(native['sourceHashes']) == {'known.sqlite', 'known.sqlite-wal', 'known.sqlite-shm'}
    for name, expected in native['sourceHashes'].items():
        source = fixture / 'source' / name
        assert digest(source) == expected
        shutil.copy2(source, oracle / name)
    with sqlite3.connect((oracle / 'known.sqlite').as_uri() + '?mode=ro', uri=True) as db:
        rows = db.execute('SELECT id, value, precise, payload FROM known ORDER BY id').fetchall()
    expected = [
        [dict(kind='integer', value=str(row_id)), dict(kind='text', value=value),
         dict(kind='integer', value=str(precise)),
         dict(kind='null') if payload is None else dict(kind='blob', value={'size': str(len(payload))})]
        for row_id, value, precise, payload in rows
    ]
    assert len(rows) == 125 and rows[0][3] == bytes.fromhex('0001ff')
    assert read(fixture / 'application-rows.json') == expected
    return len(rows)


def observations(label, native, desktop, sample_files, work, fixture):
    assert native['passed'] is True and desktop['passed'] is True
    assert native.get('newCollectionExecuted', native.get('newHostCollectionExecuted')) is False
    assert desktop['newCollectionExecuted'] is False
    checks = desktop['checks']
    if label == 'SQLITE-WAL':
        assert native['walRead'] and native['exactSignedIntegers'] and native['invalidSortRejected']
        assert native['boundedPages'] == [50, 50, 25, 0] and native['sourceFilesUnchanged']
        assert 'unmount clears SQLite view and credentials; late SQLite reply cannot restore it' in checks
        return dict(independentlyComparedRows=sqlite_oracle(work, fixture, native), desktopChecks=checks)
    if label == 'SQLITE-RECOVERY-CIPHER':
        assert native['knownDeletedRows'] == 140
        assert 0 < native['knownRecoveredUnique'] < 140 and native['liveMarkersReturned'] == 0
        assert native['knownUnrecoveredRows'] + native['knownRecoveredUnique'] == 140
        assert native['sourceFilesUnchanged'] and native['corruptRecoveryRejected']
        profiles = {row['profile']: row for row in native['cipherFixtures']}
        assert set(profiles) == {'passphrase-v4', 'passphrase-v3-explicit-params', 'raw-64', 'raw-96'}
        assert all(row['schemaAndRows'] and row['noKeyAndWrongKeyRejected'] for row in profiles.values())
        assert all(row['recoveryDecryption'] == (name != 'raw-96') for name, row in profiles.items())
        assert 'missing key -> wrong key -> correct key on same selected node' in checks
        return dict(knownDeletedRows=140, recoveredKnownMarkers=native['knownRecoveredUnique'],
                    missingKnownMarkers=native['knownUnrecoveredRows'], candidates=native['returnedCandidates'],
                    cipherProfiles=sorted(profiles), saltedRawRecoveryUnsupported=True, desktopChecks=checks)
    if label == 'REALM-WIRE':
        corpus = read(ROOT / CORPUS)
        assert native['corpusCommit'] == desktop['corpusCommit'] == corpus['commit']
        assert native['parserOracleAvailable'] is desktop['parserOracleAvailable'] is False
        assert native['syntheticUnsupportedAndCorruptRejected']
        claimed = {row['name']: row['sha256'] for row in native['results']}
        assert claimed == {row['name']: row['sha256'] for row in corpus['files']}
        assert all(sample_files[name][0] == value for name, value in claimed.items())
        assert all(row['nativeAppWireIdentical'] and row['sourceUnchanged'] for row in native['results'])
        assert 'late Realm page cannot overwrite another file' in checks
        return dict(corpusCommit=corpus['commit'], corpusFiles=len(claimed),
                    rows=sum(row['rowsCompared'] for row in native['results']),
                    independentParser=False, desktopChecks=checks)
    if label == 'BCP':
        assert native['schema'] == 9 and native['pages'] == [100, 100, 5] and native['gbkRows'] == 105
        assert native['mainRows'] == 205 and native['nativeCatalogEqualsApplication']
        assert native['sourceChangesRejectedWithoutRebaseline'] and native['sourceShaAndTimesUnchanged']
        assert native['cursorCaseTableAndGenerationBound'] and native['negativeInputsExplicit']
        assert 'case switch discards late catalog' in checks and 'case close removes source/BCP view' in checks
        return dict(mainRows=205, gbkRows=105, exactDeclaredCount=native['exactDeclaredCount'], desktopChecks=checks)
    assert label == 'CSV-TSV'
    assert native['schema'] == 9 and native['fileOperations'] == 0
    assert native['rowCap'] == {'actual': '50003', 'returned': 50000}
    assert native['byteCap']['prefixBytes'] == 16 * 1024**2
    assert native['sourceShaAndTimesUnchanged'] and native['ownershipAndCloseRejected']
    assert native['knownEmptyQuotedLimitationReproduced'] and native['invalidUtf8ReplacementPreserved']
    assert all(row['independentPythonContentEqual'] and row['nativeAppWireEqual'] for row in native['results'])
    assert 'late clear/parameter/file/case replies discarded' in checks and 'case close removes preview' in checks
    return dict(oracleComparedFiles=len(native['results']), rowCap=native['rowCap'], byteCap=native['byteCap'],
                emptyQuotedEofLimitation=True, desktopChecks=checks)


def main():
    if sys.platform != 'win32' or not __debug__:
        raise SystemExit('Structured preview replay requires Windows and Python assertions')
    node = shutil.which('node')
    assert node
    version = read(ROOT / 'package.json')['version']
    runtime = 'node_modules/electron/dist/electron.exe'
    entry = 'dist/renderer/index.html'
    assets = re.findall(r'(?:src|href)="\./(assets/[^"]+)"', (ROOT / entry).read_text(encoding='utf-8'))
    assert assets
    targets = [f'{CLI_DIR}/lovelycarve-cli.exe', f'{CLI_DIR}/dokan2.dll', runtime, 'dist/main.cjs',
               'dist/preload.cjs', entry, *(f'dist/renderer/{path}' for path in assets)]
    paths = [*targets, PIN, CORPUS, 'package.json', 'pnpm-lock.yaml', 'scripts/synthetic-bcp.py',
             'scripts/synthetic-csv.py', 'tests/report-ipc-timing.ts', 'scripts/verify-file-operations.ts',
             Path(__file__).relative_to(ROOT).as_posix(),
             *(f'scripts/{runner}.ts' for case in CASES for runner in case[-2:])]
    hashes = {path: digest(ROOT / path) for path in paths}
    pins = {Path(row['Path']): row['Hash'].lower() for row in read(ROOT / PIN)}
    assert all(hashes[path] == pins[ROOT / path] for path in targets[:2])
    legacy = [path for prefix in ('sqlite', 'realm', 'bcp', 'csv')
              for path in (ROOT / 'artifacts').glob(f'{prefix}-{version}-*')
              if path.name.endswith(('-native.json', '-desktop.json', '-synthetic.png'))]
    before = {path: digest(path) for path in legacy}
    target = dict(kind='baseline', id='mailuo-structured-preview-production',
                  sha256=identity({path: hashes[path] for path in targets}))
    environment = dict(platform=sys.platform, build=platform.version(), architecture=platform.machine(),
                       electron=read(ROOT / 'node_modules/electron/package.json')['version'],
                       node=subprocess.check_output([node, '--version'], cwd=ROOT, text=True, timeout=15).strip())
    work = Path(tempfile.mkdtemp(prefix='structured-preview-gate-', dir=WORK))
    env = dict(os.environ, MAILUO_PREVIEW_RECEIPT_DIR=str(work), MAILUO_LC_CLI=str(ROOT / targets[0]))
    for key in ('MAILUO_DEV_URL', 'MAILUO_REPO_ROOT', 'ELECTRON_RUN_AS_NODE'):
        env.pop(key, None)
    scenarios = []
    outcomes = {}
    for label, stem, fixture_prefix, source_name, native_runner, desktop_runner in CASES:
        file_stem = f'{stem.removesuffix("-recovery")}-{version}'
        if stem.endswith('-recovery'):
            file_stem += '-recovery'
        native_receipt = work / f'{file_stem}-native.json'
        desktop_receipt = work / f'{file_stem}-desktop.json'
        for runner in (native_runner, desktop_runner):
            print(f'{label}: {runner}', flush=True)
            with (work / f'{runner}.log').open('xb') as output:
                subprocess.run([node, '--import', 'tsx', f'scripts/{runner}.ts'], cwd=ROOT, env=env,
                               stdout=output, stderr=subprocess.STDOUT, check=True, timeout=180)
            if runner == native_runner:
                native = read(native_receipt)
                fixture = Path(native['root']).resolve(strict=True)
                assert fixture.parent == WORK.resolve() and fixture.name.startswith(fixture_prefix)
                sample_files = source_snapshot(fixture / source_name)
                assert sample_files
        desktop = read(desktop_receipt)
        assert source_snapshot(fixture / source_name) == sample_files
        if 'caseId' in desktop:
            assert desktop['caseId'] == native['caseId'] and desktop['evidenceId'] == native['evidenceId']
        outcomes[label] = observations(label, native, desktop, sample_files, work, fixture)
        scenarios.append(dict(id=f'P1-06-{label}', sampleSha256=identity({name: value[0] for name, value in sample_files.items()}),
                              environment=dict(environment, mode='owned-structured-preview-fixed-cli-production-electron'),
                              target=target, passed=True))
    assert all(digest(ROOT / path) == value for path, value in hashes.items())
    assert all(digest(path) == value for path, value in before.items())
    result = dict(format='scenario-receipt-v1', kind='production-structured-preview', passed=True,
                  inputs=[dict(path=path, sha256=value) for path, value in hashes.items()],
                  scenarios=scenarios, observations=outcomes, previousReceiptsUnchanged=True,
                  sourceHashesAndTimesUnchangedAcrossDesktop=True)
    receipt = work / 'receipt.json'
    with receipt.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, indent=2)
        stream.write('\n')
    print(json.dumps(dict(passed=True, scenarios=len(scenarios), receipt=receipt.relative_to(ROOT).as_posix())))


if __name__ == '__main__':
    main()
