"""Replay P1-03 on owned cases and publish a receipt without private fixture paths."""
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'
PIN = 'artifacts/csv-0.10.0-baseline-hashes.json'
UNIT = 'tests/case-lifecycle.test.ts'
RUNNERS = ['scripts/verify-case-lifecycle.ts', 'scripts/verify-case-crash.ts',
           'scripts/smoke-case-lifecycle.ts']
SOURCES = ['packages/application/src/index.ts', 'packages/modules/cases/src/lifecycle.ts',
           'packages/modules/tasks/src/service.ts', 'packages/adapters/src/native-evidence.ts',
           'packages/adapters/src/lovelycarve.ts']


def read(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8-sig'))


def digest(path):
    with (ROOT / path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def identity(hashes):
    return hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()


def main():
    if not __debug__ or sys.platform != 'win32':
        raise SystemExit('Case gate replay requires Windows and Python assertions')
    version = read('package.json')['version']
    pinned = {row['Path']: row['Hash'].lower() for row in read(PIN)}
    assert pinned[str(ROOT / CLI)] == digest(CLI)
    previous = [f'artifacts/case-{version}-{mode}.json' for mode in ('native', 'crash', 'desktop')]
    # The text fixture only probes the lease endpoint. Copied third-party viewers are not exercised.
    assets = sorted(path.relative_to(ROOT).as_posix() for path in (ROOT / 'dist/renderer/assets').iterdir()
                    if path.is_file())
    assert assets
    built = ['dist/main.cjs', 'dist/preload.cjs', 'dist/renderer/index.html',
             'dist/renderer/rich-preview.html', *assets]
    inputs = {path: digest(path) for path in [CLI, PIN, 'package.json', 'pnpm-lock.yaml', UNIT,
              'scripts/verify-case-gate.py', 'scripts/verify-file-operations.ts', 'tests/report-ipc-timing.ts',
              *RUNNERS, *SOURCES, *built]}
    previous_hashes = {path: digest(path) for path in previous if (ROOT / path).is_file()}
    work = Path(tempfile.mkdtemp(prefix='case-gate-', dir=ROOT / '.work'))
    pnpm = shutil.which('pnpm')
    assert pnpm
    env = dict(os.environ, MAILUO_CASE_RECEIPT_DIR=str(work), MAILUO_LC_CLI=str(ROOT / CLI))
    unit_path = work / 'vitest.json'
    subprocess.run([pnpm, 'exec', 'vitest', 'run', UNIT, '--reporter=json', '--outputFile', str(unit_path)],
                   cwd=ROOT, check=True, env=env, timeout=120)
    for mode in ('native', 'crash', 'desktop'):
        subprocess.run([pnpm, f'test:cases:{mode}'], cwd=ROOT, check=True, env=env, timeout=180)
    native, crash, desktop = (read(work / Path(path).name) for path in previous)
    unit = read(unit_path)
    assert unit['success'] is True and unit['numPassedTests'] == unit['numTotalTests'] >= 3
    assert all(body['passed'] is True and body['newCollectionExecuted'] is False
               for body in (native, crash, desktop))
    assert all(crash[key] is True for key in ('ownedAppExitedWithoutClose', 'actualCliPidExited',
               'nativeCaseReopenedWithSameIdentity', 'sourceTimePreserved'))
    assert all(desktop[key] is True for key in ('caseSwitchRetainedHash', 'nativeLockRoundTrip',
               'latePreviewRevokedAfterClose', 'closedCaseSourceViewAbsent', 'actualCliPidExitedAtClosed',
               'ownedEngineCrashFailureVisible', 'closeRetrySucceeded', 'reopenedIdentityUnchanged', 'noPageErrors'))
    assert all(native[key] is True for key in ('closeReturnedAfterOwnedTasksTerminated',
               'priorHistoryRawRecordsUnchanged', 'otherCaseSnapshotRetained', 'lockedRenameAndIndexRebuildRejected',
               'lockedSettingWriteAllowedByFixedEngine'))
    assert native['otherCaseHashState'] == 'succeeded'
    assert {'native lock persisted and independently queried', 'live process lock conflict',
            'preview revoked and snapshot expired', 'schema v9 and source unchanged'} <= set(native['checks'])
    assert all(other[key] == native[key] for other in (crash, desktop)
               for key in ('root', 'caseId', 'nativeCaseId'))
    assert crash['createdAt'] == native['createdAt']
    assert desktop['electronVersion'] == read('node_modules/electron/package.json')['version']
    fixture = Path(native['root']).resolve()
    assert fixture.parent == (ROOT / '.work').resolve() and fixture.name.startswith('case-lifecycle-')
    samples = {name: digest(fixture / 'source' / name) for name in ('known.txt', 'large.bin')}
    assert samples == {'known.txt': native['sourceSha256'], 'large.bin': native['sourceLargeSha256']}
    assert all(digest(path) == expected for path, expected in (inputs | previous_hashes | pinned).items())

    host = dict(platform=sys.platform, build=platform.version(), architecture=platform.machine())
    node = subprocess.check_output(['node', '--version'], cwd=ROOT, text=True, timeout=15).strip()
    app_target = dict(kind='baseline', id='mailuo-case-app-fixed-cli',
                      sha256=identity({path: inputs[path] for path in [CLI, *SOURCES]}))
    scenarios = []
    for label, mode, sample, target in [
        ('ADMISSION-AND-RETRY', 'synthetic-unit', inputs[UNIT],
         dict(kind='baseline', id='mailuo-case-lifecycle', sha256=identity({path: inputs[path] for path in SOURCES[1:3]}))),
        ('NATIVE-LOCK-AND-CLOSE', 'owned-two-cases-fixed-cli-sqlite', identity(samples), app_target),
        ('ABRUPT-EXIT-AND-REOPEN', 'owned-app-process-fixed-cli', identity(samples), app_target),
        ('DESKTOP-CLOSE-AND-RETRY', 'owned-production-electron-fixed-cli', identity(samples),
         dict(kind='baseline', id='mailuo-production-case-lifecycle',
              sha256=identity({path: inputs[path] for path in [CLI, *built]}))),
    ]:
        runtime = {'electron': desktop['electronVersion']} if label.startswith('DESKTOP') else {'node': node}
        scenarios.append(dict(id=f'P1-03-{label}', sampleSha256=sample, environment=dict(host, mode=mode, **runtime),
                              target=target, passed=True))
    result = dict(format='scenario-receipt-v1', kind='case-session-current-windows', passed=True,
                  inputs=[dict(path=path, sha256=sha) for path, sha in inputs.items()], scenarios=scenarios,
                  syntheticFixtureHashes=samples, unitTestsPassed=unit['numPassedTests'],
                  closeOutcomes={key: native[key] for key in ('closedCaseHashState', 'otherCaseHashState',
                                                             'closeCapturedExportState')},
                  previousReceiptsUnchanged=True, pinnedArtifactsUnchanged=True, newHostCollection=False)
    receipt_path = os.environ.get('MAILUO_GATE_RECEIPT')
    if receipt_path:
        with (ROOT / receipt_path).open('x', encoding='utf-8') as output:
            output.write(json.dumps(result, indent=2) + '\n')
    else:
        (ROOT / 'artifacts/p1-03-case-gate.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(dict(passed=True, scenarios=len(scenarios), tests=unit['numPassedTests'])))


if __name__ == '__main__':
    main()
