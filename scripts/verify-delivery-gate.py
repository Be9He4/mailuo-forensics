"""Verify the approved summary-and-references scope for P1-11 without new collection."""
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'
PIN = 'artifacts/csv-0.10.0-baseline-hashes.json'


def read(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8-sig'))


def digest(path):
    with (ROOT / path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def main():
    if not __debug__:
        raise SystemExit('Delivery gate verification requires Python assertions')
    cli_hash = digest(CLI)
    assert any(Path(row['Path']) == ROOT / CLI and row['Hash'].lower() == cli_hash for row in read(PIN))
    package = read('package.json')
    production = ['dist/main.cjs', 'dist/preload.cjs', 'dist/renderer/index.html']
    index = (ROOT / production[-1]).read_text(encoding='utf-8')
    entries = re.findall(r'<script[^>]+src="(?:\./|/)?(assets/[^" ]+\.js)"', index)
    assert entries
    production += ['dist/renderer/' + entry for entry in entries]
    built = {path: digest(path) for path in production}
    pnpm = shutil.which('pnpm')
    assert pnpm
    work = Path(tempfile.mkdtemp(prefix='delivery-gate-', dir=ROOT / '.work'))
    test_json = work / 'vitest.json'
    subprocess.run([pnpm, 'test:delivery'], cwd=ROOT, check=True)
    subprocess.run([pnpm, 'test:delivery:desktop'], cwd=ROOT, check=True)
    tests = ['tests/delivery.test.ts', 'tests/delivery-audit.test.ts']
    subprocess.run([pnpm, 'exec', 'vitest', 'run', *tests, '--reporter=json', '--outputFile', str(test_json)],
                   cwd=ROOT, check=True)
    executed = read(test_json)
    assert executed['success'] is True and executed['numTotalTests'] == executed['numPassedTests']
    positive_tests = [test['fullName'] for group in executed['testResults'] for test in group['assertionResults']
                      if test['status'] == 'passed']
    mandatory = [
        'all tables, raw record hashes, scope separation, exact numbers, source times, report errors and case isolation',
        'later writes and new prepare do not change captured export',
        'three files only, same snapshot and read-back sizes/hashes; conflict never overwrites',
        'tasks.cancel cancels the captured delivery',
        'write failure or changed output cannot produce a successful manifest',
        'rejects registered evidence, report and bundle source directories',
        'rejects different HTML data even when the HTML file hash is valid',
        'rejects a manifest reference hash that differs from the stored record',
        *(f'cancel at progress {stage} leaves explicit incomplete result' for stage in ('1', '2', '3')),
    ]
    assert all(any(fragment in title for title in positive_tests) for fragment in mandatory)
    native_path = f"artifacts/delivery-{package['version']}-synthetic.json"
    desktop_path = f"artifacts/delivery-{package['version']}-synthetic-desktop.json"
    historical_path = 'artifacts/delivery-0.9.1-private.json'
    historical_desktop_path = 'artifacts/delivery-0.9.1-private-desktop.json'
    native, desktop, history, history_desktop = map(read, (native_path, desktop_path, historical_path, historical_desktop_path))
    assert all(body['passed'] is True for body in (native, desktop, history, history_desktop))
    assert native['newHostCollectionExecuted'] is False and native['audit']['records'] == 22
    assert desktop['newCollectionExecuted'] is False and desktop['pageErrors'] == [] and desktop['recordsAudited'] == 22
    assert {'late prepare suppressed after case switch', 'late page suppressed across regeneration'} <= set(desktop['checks'])
    assert history['newCollectionExecuted'] is False and history['originalRowsUnchanged'] is True
    assert history['runs'] == history['reports'] == 2
    assert history['perReport'] == {'errors': 5, 'logGaps': 2}
    assert history['attachments'] == 22 and history['referencesAudited'] == history_desktop['recordsAudited'] == 29
    assert history_desktop['newCollectionExecuted'] is False and history_desktop['pageErrors'] == []
    assert digest(CLI) == cli_hash and all(digest(path) == expected for path, expected in built.items())
    fixture = Path(native['root']).resolve()
    assert fixture.parent == (ROOT / '.work').resolve() and fixture.name.startswith('delivery-')
    sample_paths = ['synthetic.img', 'source/known.txt', 'source/nested/child.txt', 'package/manifest_sha256.txt']
    samples = {path: digest(fixture / path) for path in sample_paths}
    sample_hash = hashlib.sha256(json.dumps(samples, sort_keys=True).encode()).hexdigest()

    inputs = [CLI, PIN, 'package.json', 'pnpm-lock.yaml', 'scripts/verify-delivery-gate.py',
              'scripts/verify-delivery.ts', 'scripts/smoke-delivery-desktop.ts', 'scripts/audit-delivery.ts',
              'packages/modules/delivery/src/service.ts', 'packages/adapters/src/delivery-output.ts',
              'packages/contracts/src/delivery.ts', 'apps/desktop/src/features/DeliveryPanel.vue',
              *tests, *production, native_path, desktop_path, historical_path, historical_desktop_path]
    target = dict(kind='baseline', id='mailuo-delivery',
                  sha256=hashlib.sha256(json.dumps(built, sort_keys=True).encode()).hexdigest())
    environment = dict(platform=sys.platform, build=platform.version())
    scenarios = [
        dict(id='P1-11-SNAPSHOT-AND-OUTPUT', sampleSha256=hashlib.sha256(''.join(map(digest, tests)).encode()).hexdigest(),
             environment=dict(environment, mode='snapshot-and-failure-tests'), target=target, passed=True),
        dict(id='P1-11-SYNTHETIC-REAL-CLI', sampleSha256=sample_hash,
             environment=dict(environment, mode='owned-synthetic-native-and-sqlite'), target=target, passed=True),
        dict(id='P1-11-PRODUCTION-PREVIEW', sampleSha256=sample_hash,
             environment=dict(environment, mode='owned-synthetic-production-electron'), target=target, passed=True),
        dict(id='P1-11-HISTORICAL-PRIVATE-SUMMARY', sampleSha256=digest(historical_path),
             environment={'mode': 'reviewed-0.9.1-private-acceptance-receipts'},
             target=dict(kind='baseline', id='mailuo-0.9.1-delivery-receipt', sha256=digest(historical_desktop_path)), passed=True),
    ]
    result = dict(format='scenario-receipt-v1', kind='delivery-approved-scope', passed=True,
                  inputs=[dict(path=path, sha256=digest(path)) for path in inputs], scenarios=scenarios,
                  productionArtifactHashes=built, syntheticFixtureHashes=samples, testsPassed=executed['numPassedTests'],
                  syntheticRecords=native['audit']['records'], privateRecords=history['referencesAudited'],
                  historicalReports=history['reports'], historicalPerReport=history['perReport'], newHostCollection=False)
    receipt_path = os.environ.get('MAILUO_GATE_RECEIPT')
    if receipt_path:
        with (ROOT / receipt_path).open('x', encoding='utf-8') as output:
            output.write(json.dumps(result, indent=2))
    else:
        (ROOT / 'artifacts/p1-11-delivery-gate.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(dict(passed=True, scenarios=len(scenarios), tests=executed['numPassedTests'])))


if __name__ == '__main__':
    main()
