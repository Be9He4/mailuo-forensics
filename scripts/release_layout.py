"""Offline Windows distribution contract shared by preflight and the assembler."""
import hashlib
import re
import stat
import struct
import subprocess
from pathlib import Path, PureWindowsPath

from acceptance import ROOT, digest, load_json
from upstream_patches import changed_files

PORTABLE, FULL, COLLECTOR = 'portable-win-x64', 'full-win-x64', 'collector-win-x64'
CONFIG = 'build/electron-release.json'
SPEC = 'scripts/release-manifest.json'
NATIVE = 'dist/native/win32-x64'
APP_FILES = {'package.json', 'baseline.lock.json', 'docs/generated/capabilities.json',
             'dist/main.cjs', 'dist/preload.cjs', 'dist/renderer'}
BASELINE = dict(collectorArtifact='LovelyWinInspect.exe', offlineWorkerArtifact='LovelyWinInspectWorker.exe',
                responseArtifact='LovelyWinInspectResponse.exe', fileAttributesArtifact='file-attributes.exe')
COLLECTOR_FILES = {'MailuoCollector.exe', BASELINE['offlineWorkerArtifact'], 'collector-manifest.json',
                   'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'LICENSE.LovelyWinInspect', 'LICENSE.Go'}


def relative(name):
    if (not isinstance(name, str) or not name or re.search(r'[\\:<>"|?*\x00-\x1f]', name)
            or any(p in ('', '.', '..') or p.endswith((' ', '.')) or PureWindowsPath(p).is_reserved()
                   for p in name.split('/'))):
        raise ValueError(f'invalid Windows release path: {name!r}')
    return name


def plain(path):
    """Check every existing component before opening or creating anything below it."""
    path = path.absolute()
    if '..' in path.parts:
        raise ValueError(f'path traversal: {path}')
    for part in (*reversed(path.parents), path):
        try:
            s = part.lstat()
        except FileNotFoundError:
            break
        if stat.S_ISLNK(s.st_mode) or getattr(s, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f'reparse point: {part}')
        if not (stat.S_ISDIR(s.st_mode) or stat.S_ISREG(s.st_mode)):
            raise ValueError(f'not a regular release path: {part}')
    return path


def file(path):
    plain(path)
    if not path.is_file() or not path.stat().st_size:
        raise ValueError(f'missing or empty file: {path}')
    return path


def tree(directory):
    plain(directory)
    if not directory.is_dir():
        raise ValueError(f'missing directory: {directory}')
    seen = set()
    def walk(parent):
        for child in sorted(parent.iterdir()):
            name = relative(child.relative_to(directory).as_posix())
            if name.casefold() in seen:
                raise ValueError(f'case-insensitive collision: {child}')
            seen.add(name.casefold())
            plain(child)
            if child.is_dir():
                yield from walk(child)
            else:
                yield name, child
    yield from walk(directory)


def sha(value):
    if not isinstance(value, str) or not re.fullmatch('[0-9a-f]{64}', value):
        raise ValueError(f'invalid SHA-256: {value!r}')
    return value


def check_provenance(lock):
    for patch in lock['localPatches']:
        file(ROOT / relative(patch['path']))
        for name in patch['files']:
            file(ROOT / 'third-party' / relative(patch['source']) / relative(name))
    for src in lock['sources']:
        directory = plain(ROOT / 'third-party' / relative(src['name']))
        for name, expected in src['files'].items():
            file(directory / relative(name))
            blob = subprocess.check_output(['git', '-C', str(directory), 'show', f"{src['commit']}:{name}"])
            if hashlib.sha256(blob).hexdigest() != sha(expected):
                raise ValueError(f'baseline blob mismatch: {directory}/{name}')
        if 'pluginsCommit' in src and changed_files(plain(directory / 'plugins')):
            raise ValueError('dirty plugin source tree')


def config(lock):
    doc = load_json(file(ROOT / SPEC))
    cfg = load_json(file(ROOT / CONFIG))
    if (doc['schemaVersion'] != 1 or set(doc['profiles']) != {PORTABLE, FULL, COLLECTOR}
            or doc['profiles'][PORTABLE]['requiredTiers'] != ['desktop']
            or doc['profiles'][FULL]['requiredTiers'] != ['desktop', 'full']
            or doc['nativeRoot'] != NATIVE or cfg['asarUnpack'] != ['dist/native']
            or cfg['applicationArchive'] != 'resources/app.asar' or cfg['electronExecutable'] != 'Mailuo.exe'
            or set(cfg['appFiles']) != APP_FILES or len(cfg['appFiles']) != len(APP_FILES)):
        raise ValueError('inconsistent release profiles, ASAR layout or asarUnpack')
    kit = doc['profiles'][COLLECTOR]
    if (set(kit['required']) != COLLECTOR_FILES or kit['optional'] != ['PATENTS.Go']
            or kit['worker'] != 'offlineWorkerArtifact'):
        raise ValueError('collector allowlist mismatch')
    native = doc['native']
    if len({k.casefold() for k in native}) != len(native):
        raise ValueError('duplicate Windows native destination')
    for k, name in BASELINE.items():
        if native[name] != dict(tier='desktop', baseline=k):
            raise ValueError(f'baseline mapping mismatch: {k}')
        relative(lock[k]['path'])
        sha(lock[k]['sha256'])
    if set(k for k in lock if k.endswith('Artifact')) != set(BASELINE):
        raise ValueError('baseline artifact inventory mismatch')
    for name in ('lovelycarve-cli.exe', 'dokan2.dll', 'wechat-copy.exe', 'lc-plugin-host.exe'):
        if native[name]['tier'] != 'desktop':
            raise ValueError(f'missing standard runtime: {name}')
    full_resources = load_json(file(ROOT / 'third-party/LovelyCarve/src-tauri/tauri.full.conf.json'))
    for name in (*full_resources['bundle']['resources'].values(), 'onnxruntime.dll'):
        if native[name]['tier'] != 'full':
            raise ValueError(f'missing full runtime: {name}')
    full_cli = doc['profiles'][FULL]['replaceCli']
    if full_cli['sha256'] is not None and full_cli['sha256'] == native['lovelycarve-cli.exe']['sha256']:
        raise ValueError('full CLI must be locked separately from the standard CLI')
    for name, row in native.items():
        relative(name)
        if row['tier'] not in ('desktop', 'full'):
            raise ValueError(f'unknown native tier: {name}')
    for row in [*native.values(), doc['electron'], doc['profiles'][FULL]['replaceCli']]:
        if 'baseline' not in row:
            relative(row['source'])
            if row['sha256'] is not None:
                sha(row['sha256'])
    files = doc['desktopFiles']
    for name in ('LICENSE', 'THIRD_PARTY_NOTICES.md', 'docs/USER-GUIDE.md', 'docs/PARITY-REPORT.md'):
        if files[name] != name:
            raise ValueError(f'desktop document mapping mismatch: {name}')
    for name, path in files.items():
        if (name not in ('LICENSE', 'THIRD_PARTY_NOTICES.md')
                and (not name.startswith(('licenses/', 'docs/'))
                     or name.lower().endswith(('.exe', '.dll', '.node', '.asar')))):
            raise ValueError(f'not a desktop license or document: {name}')
        relative(name)
        file(ROOT / relative(path))
    for name in [cfg['installerTemplate'], 'scripts/build-electron.ts', 'scripts/build-release-windows.ps1',
                 'scripts/pack-electron-asar.mjs', 'scripts/package-collector.py', 'docs/RELEASE-RUNBOOK.md']:
        file(ROOT / relative(name))
    pkg = load_json(file(ROOT / 'package.json'))
    if (pkg['main'] != 'dist/main.cjs' or pkg['license'] != 'AGPL-3.0-only'
            or not re.fullmatch(r'\d+\.\d+\.\d+', pkg['version'])):
        raise ValueError('desktop entry point, version or license mismatch')
    zipname = f"electron-v{pkg['devDependencies']['electron']}-win32-x64.zip"
    checks = load_json(ROOT / 'node_modules/electron/checksums.json')
    if Path(doc['electron']['source']).name != zipname or doc['electron']['sha256'] != checks[zipname]:
        raise ValueError('Electron archive pin must match locked npm package')
    return doc, cfg


def clean_project():
    top = subprocess.check_output(['git', '-C', str(ROOT), 'rev-parse', '--show-toplevel'], text=True).strip()
    if Path(top).resolve() != ROOT:
        raise ValueError('release requires its own Git checkout')
    dirty = subprocess.check_output(['git', '-C', str(ROOT), 'status', '--porcelain',
                                     '--ignore-submodules=dirty', '--untracked-files=all'], text=True)
    if dirty:
        raise ValueError('dirty release source tree (commit/review before assembly):\n' + dirty)


def pe(path, name):
    with path.open('rb') as f:
        dos = f.read(64)
        if len(dos) == 64 and dos[:2] == b'MZ':
            f.seek(struct.unpack_from('<I', dos, 60)[0])
            head = f.read(94)
            if (len(head) == 94 and head[:6] == b'PE\0\0\x64\x86' and head[24:26] == b'\x0b\x02'
                    and bool(struct.unpack_from('<H', head, 22)[0] & 0x2000) == name.lower().endswith('.dll')
                    and (name != BASELINE['offlineWorkerArtifact'] or head[92:94] == b'\x03\x00')):
                return
    raise ValueError(f'not the expected Windows x64 PE: {path}')


def inputs(spec, lock, profile, stage, dry):
    tiers = spec['profiles'][profile].get('requiredTiers', [])
    selected = {name: row for name, row in spec['native'].items() if row['tier'] in tiers}
    if profile == FULL:
        selected['lovelycarve-cli.exe'] = spec['profiles'][FULL]['replaceCli']
    if profile == COLLECTOR:
        selected = {BASELINE['offlineWorkerArtifact']: {'baseline': 'offlineWorkerArtifact'}}
    else:
        selected[Path(spec['electron']['source']).name] = spec['electron']
    supplied = dict(tree(stage)) if stage else {}
    if extra := supplied.keys() - selected.keys():
        raise ValueError(f'unexpected {profile} staging files: {sorted(extra)}')
    result, pending = {}, []
    # A relocated baseline file has exactly the same pin. Verify canonical copies if present too.
    for name, row in {**{n: {'baseline': k} for k, n in BASELINE.items()}, **selected}.items():
        pin = lock[row['baseline']] if 'baseline' in row else row
        origin = plain(ROOT / relative(pin.get('path') or pin['source']))
        expected = pin['sha256']
        candidates = [origin] if origin.exists() else []
        if name in supplied:
            candidates.append(supplied[name])
        # Only a plain dry-run may list outstanding external inputs. A supplied kit is strict.
        if not candidates or expected is None:
            reason = ('unlocked SHA-256' if expected is None else 'missing file') + f': {name} ({origin})'
            if not dry or stage or (not candidates and name == BASELINE['fileAttributesArtifact']):
                raise ValueError(reason)
            pending.append(reason)
            continue
        for path in candidates:
            if digest(file(path)) != expected:
                raise ValueError(f'SHA-256 mismatch: {path}')
            if name.lower().endswith(('.exe', '.dll')):
                pe(path, name)
        if name in selected:
            result[name] = (candidates[-1], expected)
    return result, pending
