"""Package first-party source, lockfiles and fixed-source references, excluding runtime data and screenshots."""
from pathlib import Path
import hashlib
import json
import subprocess
import zipfile
import sys

ROOT = Path(__file__).resolve().parents[1]
PATCH_TREES = ('third-party/patches/', 'third-party/candidate-patches/')

def main():
    target = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT.parent / 'mailuo-forensics-P0-P1-source.zip'
    if (ROOT / '.git').exists():
        files = subprocess.check_output(['git', '-C', str(ROOT), 'ls-files', '-z'], text=True, encoding='utf-8').split('\0')
        commit = subprocess.check_output(['git', '-C', str(ROOT), 'rev-parse', 'HEAD'], text=True).strip()
    else:
        # A distributed source archive has no Git index. Only package explicit first-party trees.
        folders = ['apps', 'packages', 'scripts', 'tests', 'docs', '.github', *(name.rstrip('/') for name in PATCH_TREES)]
        files = [str(path.relative_to(ROOT)).replace('\\', '/') for folder in folders for path in (ROOT / folder).rglob('*') if path.is_file()]
        files += ['build/electron-release.json', 'build/windows-installer.iss']
        files += [path.name for path in ROOT.iterdir() if path.is_file() and (path.suffix in {'.json', '.yaml', '.ts', '.md'} or path.name in {'LICENSE', '.gitignore', '.gitmodules'})]
        commit = None
    files = sorted(name for name in set(files) - {'SOURCE_MANIFEST.json'} if not {'__pycache__', 'node_modules', '.git', 'dist', '.work', 'artifacts'}.intersection(Path(name).parts))
    manifest = {}
    with zipfile.ZipFile(target, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for name in files:
            if not name or (name.startswith('third-party/') and not name.startswith(PATCH_TREES)):
                continue
            file = ROOT / name
            if not file.is_file():
                continue
            if file.is_symlink() or not file.resolve().is_relative_to(ROOT):
                raise SystemExit(f'Refusing external source link: {file}')
            data = file.read_bytes()
            archive.writestr('mailuo-forensics/' + name, data)
            manifest[name] = hashlib.sha256(data).hexdigest()
        archive.writestr('mailuo-forensics/SOURCE_MANIFEST.json', json.dumps({'kind': 'development-source', 'commit': commit, 'upstreamSources': 'restore exact commits with scripts/bootstrap_upstream.py', 'files': manifest}, ensure_ascii=False, indent=2))
    print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, 'files': len(manifest), 'sha256': hashlib.sha256(target.read_bytes()).hexdigest()}))

if __name__ == '__main__':
    main()
