"""Restore the exact upstream sources. Never overwrite an existing non-Git directory."""
from pathlib import Path
import argparse
import json
import subprocess
import sys
from upstream_patches import verify_patches

ROOT = Path(__file__).resolve().parents[1]

def run(*args):
    subprocess.run(list(args), check=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-inventory", action="store_true", help="Restore pinned sources without regenerating release locks or inventories")
    args = parser.parse_args()
    baseline = json.loads((ROOT / 'baseline.lock.json').read_text(encoding="utf-8"))
    for source in baseline['sources']:
        path = ROOT / 'third-party' / source['name']
        if path.exists() and not (path / '.git').exists():
            raise SystemExit(f'{path}: existing non-Git source directory; refusing to overwrite')
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            run('git', 'init', str(path))
            run('git', '-C', str(path), 'remote', 'add', 'origin', source['repository'])
            run('git', '-C', str(path), 'fetch', '--depth', '1', 'origin', source['commit'])
            run('git', '-C', str(path), 'checkout', '--detach', source['commit'])
        actual = subprocess.check_output(['git', '-C', str(path), 'rev-parse', 'HEAD'], text=True).strip()
        if actual != source['commit']:
            raise SystemExit(f'{source["name"]}: wrong commit; no automatic reset performed')
        if source['name'] == 'LovelyCarve':
            run('git', '-C', str(path), 'submodule', 'update', '--init', '--depth', '1', 'plugins')
        verify_patches(source, baseline.get('localPatches', []), apply=True)
    if not args.no_inventory:
        run(sys.executable, str(ROOT / 'scripts/inventory.py'))

if __name__ == '__main__':
    main()
