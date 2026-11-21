"""Record P1-02 module boundaries and synthetic protocol faults separately from native execution."""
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
CHECKER = 'scripts/check-boundaries.ts'
ADAPTER = 'packages/adapters/src/lovelycarve.ts'
TEST = 'tests/protocol.test.ts'
PEER = 'tests/fixtures/protocol-peer.mjs'


def digest(path):
    return hashlib.sha256((ROOT / path).read_bytes()).hexdigest()


def main():
    if not __debug__:
        raise SystemExit('Bridge protocol verification requires Python assertions')
    pnpm = shutil.which('pnpm')
    assert pnpm
    work = Path(tempfile.mkdtemp(prefix='bridge-protocol-', dir=ROOT / '.work'))
    output = work / 'vitest.json'
    subprocess.run([pnpm, 'check:boundaries'], cwd=ROOT, check=True)
    subprocess.run([pnpm, 'exec', 'vitest', 'run', TEST, '--reporter=json', '--outputFile', str(output)],
                   cwd=ROOT, check=True)
    result = json.loads(output.read_text(encoding='utf-8-sig'))
    assert result['success'] is True and result['numPassedTests'] == result['numTotalTests'] == 10
    titles = {row['title'] for suite in result['testResults'] for row in suite['assertionResults']
              if row['status'] == 'passed'}
    assert {'rejects an incompatible protocol before forwarding the operation',
            'rejects a forged correlation ID and retires the session',
            'keeps oversized requests off the wire and rejects oversized responses',
            'reports an abnormal child exit and prevents reuse'} <= titles
    assert b'fixtures/protocol-peer.mjs' not in (ROOT / 'dist/main.cjs').read_bytes()
    assert b'fixtures/protocol-peer.mjs' not in (ROOT / 'dist/preload.cjs').read_bytes()
    env = dict(platform=sys.platform, build=platform.version(),
               node=subprocess.check_output(['node', '--version'], text=True).strip())
    test_hash = hashlib.sha256((digest(TEST) + digest(PEER)).encode()).hexdigest()
    scenarios = [
        dict(id='P1-02-MODULE-BOUNDARY', sampleSha256=digest(CHECKER), passed=True,
             environment=dict(env, mode='static-module-boundary'),
             target=dict(kind='baseline', id='mailuo-main-preload', sha256=digest('dist/main.cjs'))),
        dict(id='P1-02-PROTOCOL-FAILURES', sampleSha256=test_hash, passed=True,
             environment=dict(env, mode='synthetic-protocol-peer'),
             target=dict(kind='baseline', id='mailuo-lc-session-adapter', sha256=digest(ADAPTER))),
    ]
    inputs = [CHECKER, ADAPTER, TEST, PEER, 'scripts/verify-bridge-protocol.py',
              'dist/main.cjs', 'dist/preload.cjs', 'pnpm-lock.yaml']
    receipt = dict(format='scenario-receipt-v1', passed=True, scenarios=scenarios,
                   inputs=[dict(path=path, sha256=digest(path)) for path in inputs],
                   moduleBoundariesChecked=True, peerTestsPassed=len(titles), actualNativeExecution=False)
    receipt_path = os.environ.get('MAILUO_GATE_RECEIPT')
    if receipt_path:
        with (ROOT / receipt_path).open('x', encoding='utf-8') as output:
            output.write(json.dumps(receipt, indent=2))
    else:
        (ROOT / 'artifacts/p1-02-bridge-protocol.json').write_text(json.dumps(receipt, indent=2), encoding='utf-8')
    print(json.dumps(dict(passed=True, peerTests=len(titles), moduleBoundariesChecked=True)))


if __name__ == '__main__':
    main()
