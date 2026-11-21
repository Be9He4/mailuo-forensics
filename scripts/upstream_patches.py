"""Verify the exact local patch over the pinned upstream; optionally restore it on pristine sources."""
from pathlib import Path
import hashlib
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]

def changed_files(directory):
    tracked = subprocess.check_output(['git', '-C', str(directory), 'diff', 'HEAD', '--name-only', '-z'])
    added = subprocess.check_output(['git', '-C', str(directory), 'ls-files', '--others', '--exclude-standard', '-z'])
    return set(filter(None, (tracked + added).decode('utf-8').split('\0')))

def verify_patches(source, patches, apply=False):
    directory = ROOT / 'third-party' / source['name']
    actual = subprocess.check_output(['git', '-C', str(directory), 'rev-parse', 'HEAD'], text=True).strip()
    if actual != source['commit']:
        raise SystemExit(f'{directory}: wrong upstream commit')
    selected = [patch for patch in patches if patch['source'] == source['name']]
    changed = changed_files(directory)
    expected = set()
    for patch in selected:
        file = ROOT / patch['path']
        if hashlib.sha256(file.read_bytes()).hexdigest() != patch['sha256']:
            raise SystemExit(f'{file}: patch hash mismatch')
        expected.update(patch['files'])
    if apply and selected and not changed:
        for patch in selected:
            file = ROOT / patch['path']
            subprocess.run(['git', '-C', str(directory), 'apply', '--check', str(file)], check=True)
            subprocess.run(['git', '-C', str(directory), 'apply', str(file)], check=True)
        changed = changed_files(directory)
    if changed != expected:
        raise SystemExit(f'{directory}: tracked changes do not match approved patch files')
    final_files = {name: digest for patch in selected for name, digest in patch['files'].items()}
    for name, digest in final_files.items():
        data = (directory / name).read_bytes().replace(b'\r\n', b'\n')
        if hashlib.sha256(data).hexdigest() != digest['sha256Lf']:
            raise SystemExit(f'{directory / name}: patched source hash mismatch')

if __name__ == '__main__':
    baseline = json.loads((ROOT / 'baseline.lock.json').read_text(encoding='utf-8'))
    for source in baseline['sources']:
        verify_patches(source, baseline.get('localPatches', []))
    print('Pinned upstream and local patches verified')
