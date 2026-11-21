"""Nine complete 4Kn combinations: independent fixtures, real CLI and Electron."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import json
import sqlite3
import subprocess
import sys
import argparse

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'artifacts'
VERSION = json.loads((ROOT / 'package.json').read_text())['version']


def run(args, log):
    with (ART / log).open('wb') as stream:
        result = subprocess.run(args, cwd=ROOT, stdout=stream, stderr=subprocess.STDOUT)
    if result.returncode:
        raise RuntimeError(f'{log}: exit {result.returncode}')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('destination')
    parser.add_argument('reference')
    parser.add_argument('--reuse-fixtures', action='store_true')
    options = parser.parse_args()
    destination = Path(options.destination).resolve()
    reference = Path(options.reference).resolve()
    if not options.reuse_fixtures:
        destination.mkdir(parents=True, exist_ok=False)
    spec = importlib.util.spec_from_file_location('fixture', ROOT / 'scripts/synthetic-bitlocker-4kn.py')
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    sys.path.insert(0, str(ROOT / '.tools/bitlocker-oracle'))
    import pyvhdi
    cases = []
    for algorithm in ['cbc128', 'xts128', 'xts256']:
        target = destination / algorithm
        if not options.reuse_fixtures:
            run(['python', 'scripts/synthetic-bitlocker-4kn.py', str(target), '--algorithm', algorithm,
                 '--plain-oracle', str(reference)], f'bitlocker-{VERSION}-{algorithm}-fixture.log')
        oracle_path = target / 'oracle.json'
        oracle = json.loads(oracle_path.read_text())
        assert oracle['ntfs']['sha256'] == json.loads(reference.read_text())['ntfs']['sha256']
        raw = Path(oracle['raw']['path']).read_bytes()
        dynamic_path = target / 'dynamic.vhdx'
        dynamic = fixture.fixed_vhdx(raw, True)
        dynamic_path.write_bytes(dynamic)
        reader = pyvhdi.file()
        reader.open(str(dynamic_path))
        assert reader.get_media_size() == len(raw)
        assert reader.read_buffer(len(raw)) == raw
        reader.close()
        for container in ['raw', 'fixed', 'dynamic']:
            label = f'-4kn-{algorithm}-{container}'
            args = ['--oracle', str(oracle_path), '--label=' + label]
            if container != 'raw':
                path = dynamic_path if container == 'dynamic' else Path(oracle['vhdx']['path'])
                args += ['--source', str(path), '--source-sha256', hashlib.sha256(path.read_bytes()).hexdigest()]
            cases.append({'algorithm': algorithm, 'container': container, 'label': label, 'args': args})
        (ART / f'bitlocker-{VERSION}-{algorithm}-oracle.json').write_bytes(oracle_path.read_bytes())
    def cli(case):
        label = case['label']
        run(['node', '--import', 'tsx', 'scripts/verify-bitlocker-external.ts', *case['args']],
            f'bitlocker-{VERSION}{label}-cli.log')
        name = f'bitlocker-{VERSION}-external{label}.json'
        report = json.loads((ART / name).read_text())
        assert report['passed']
        db = Path(report['root']) / 'workspace/workspace.sqlite'
        connection = sqlite3.connect(db.as_uri() + '?mode=ro', uri=True)
        count = connection.execute('SELECT count(*) FROM file_operations').fetchone()[0]
        connection.close()
        assert count == 264, (label, count)
        print('CLI passed: ' + label, flush=True)
        return name
    with ThreadPoolExecutor(max_workers=3) as workers:
        reports = list(workers.map(cli, cases))
    for case in cases:
        label = case['label']
        run(['node', '--import', 'tsx', 'scripts/smoke-bitlocker-external.ts', *case['args']],
            f'bitlocker-{VERSION}{label}-desktop.log')
        name = f'bitlocker-{VERSION}-external{label}-desktop.json'
        report = json.loads((ART / name).read_text())
        assert report['passed'] and not report['pageErrors']
        reports.append(name)
        print('Electron passed: ' + label, flush=True)
    result = {'passed': True, 'version': VERSION, 'combinations': 9, 'reports': reports,
              'cliSha256': hashlib.sha256((ROOT / 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe').read_bytes()).hexdigest(),
              'filesPerCombination': 132, 'persistedOperationsPerCombination': 264,
              'commonPlaintextSha256': json.loads(reference.read_text())['ntfs']['sha256'],
              'scope': 'Synthetic full NTFS/4096, CBC128/XTS128/XTS256, RAW/fixed/dynamic VHDX, recovery password; real CLI and Windows Electron'}
    (ART / f'bitlocker-{VERSION}-4kn-matrix.json').write_text(json.dumps(result, indent=2))
    print(json.dumps(result), flush=True)


if __name__ == '__main__':
    main()
