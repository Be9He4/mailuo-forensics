#!/usr/bin/env python3
"""Verify and assemble a Windows x64 distribution without executing its native payload."""
import argparse
import json
import os
import runpy
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from release_layout import (COLLECTOR, COLLECTOR_FILES, CONFIG, FULL, NATIVE, PORTABLE, ROOT, SPEC, clean_project,
                            config, digest, file, inputs, load_json, pe, plain, relative, tree)

readiness = runpy.run_path(str(ROOT / 'scripts/verify-release-readiness.py'))
collector = runpy.run_path(str(ROOT / 'scripts/package-collector.py'))


def write(path, text, encoding='utf-8'):
    with path.open('x', encoding=encoding, newline='\n') as stream:
        stream.write(text)


def copy(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    with src.open('rb') as inp, dst.open('xb') as out:
        shutil.copyfileobj(inp, out)


def electron(zip_path, kit, cfg, version):
    with zipfile.ZipFile(zip_path) as archive:
        seen = set()
        for item in archive.infolist():
            n = relative(item.filename.rstrip('/'))
            if n.casefold() in seen or stat.S_ISLNK(item.external_attr >> 16) or item.external_attr & 0x400:
                raise ValueError(f'unsafe Electron ZIP member: {n}')
            seen.add(n.casefold())
            if item.is_dir() or n == 'resources/default_app.asar':
                continue
            if n.startswith('resources/app') or n in ('Mailuo.exe', 'release-manifest.json', 'SHA256SUMS.txt'):
                raise ValueError(f'unexpected Electron application payload: {n}')
            mapped = {'electron.exe': cfg['electronExecutable'], 'LICENSE': 'licenses/Electron-LICENSE'}.get(n, n)
            dest = kit / mapped
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(item) as source, dest.open('xb') as out:
                shutil.copyfileobj(source, out)
    pe(file(kit / cfg['electronExecutable']), cfg['electronExecutable'])
    for n in ('LICENSES.chromium.html', 'licenses/Electron-LICENSE', 'resources.pak', 'icudtl.dat'):
        file(kit / n)
    if file(kit / 'version').read_text().strip().removeprefix('v') != version:
        raise ValueError('wrong Electron version')


def desktop(spec, cfg, resolved, kit, temp, pkg):
    zipname = Path(spec['electron']['source']).name
    electron(resolved[zipname][0], kit, cfg, pkg['devDependencies']['electron'])
    for name, origin in spec['desktopFiles'].items():
        copy(file(ROOT / origin), kit / name)
    app = temp / 'app'
    for name in cfg['appFiles']:
        src = plain(ROOT / name)
        if src.is_dir():
            for sub, path in tree(src):
                copy(path, app / name / sub)
        else:
            copy(file(src), app / name)
    for name, (source, _) in resolved.items():
        if name != zipname:
            copy(source, app / NATIVE / name)
    archive = kit / cfg['applicationArchive']
    subprocess.run(['node', str(ROOT / 'scripts/pack-electron-asar.mjs'), str(app), str(archive),
                    str(ROOT / CONFIG)], check=True)
    unpacked = Path(str(archive) + '.unpacked') / NATIVE
    actual = {n: digest(p) for n, p in tree(unpacked)}
    if actual != {n: h for n, (_, h) in resolved.items() if n != zipname}:
        raise ValueError('unpacked native payload does not match release pins')


def checksum_text(hashes):
    return ''.join(f'{hashes[n]}  {n}\n' for n in sorted(hashes))


def inventory(kit):
    return {name: {'size': path.stat().st_size, 'sha256': digest(path)} for name, path in tree(kit)
            if name not in ('SHA256SUMS.txt', 'release-manifest.json')}


def seal(kit, version, profile):
    files = inventory(kit)
    manifest = {
        'schemaVersion': 1, 'profile': profile, 'version': version, 'files': files,
        'sourceRevision': subprocess.check_output(['git', '-C', str(ROOT), 'rev-parse', 'HEAD'], text=True).strip(),
        'baselineSha256': digest(ROOT / 'baseline.lock.json'), 'releaseLayoutSha256': digest(ROOT / SPEC),
    }
    out = kit / 'release-manifest.json'
    write(out, json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + '\n')
    hashes = {n: row['sha256'] for n, row in files.items()}
    hashes[out.name] = digest(out)
    write(kit / 'SHA256SUMS.txt', checksum_text(hashes))


def verify(kit):
    path = file(kit / 'release-manifest.json')
    manifest = load_json(path)
    actual = inventory(kit)
    if manifest['schemaVersion'] != 1 or actual != manifest['files']:
        raise ValueError('release inventory mismatch (missing, extra or changed files)')
    if manifest['profile'] not in (COLLECTOR, PORTABLE, FULL):
        raise ValueError('unknown release profile')
    if manifest['profile'] == COLLECTOR and not COLLECTOR_FILES <= actual.keys() <= (COLLECTOR_FILES | {'PATENTS.Go'}):
        raise ValueError('unexpected collector payload')
    hashes = {n: row['sha256'] for n, row in actual.items()}
    hashes[path.name] = digest(path)
    if file(kit / 'SHA256SUMS.txt').read_bytes() != checksum_text(hashes).encode():
        raise ValueError('SHA256SUMS.txt mismatch')


def archive_kit(kit, target):
    with zipfile.ZipFile(target, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
        for name, path in tree(kit):
            item = zipfile.ZipInfo(kit.name + '/' + name)  # Fixed DOS epoch, permissions, order.
            item.compress_type = zipfile.ZIP_DEFLATED
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            item.file_size = path.stat().st_size
            with path.open('rb') as source, archive.open(item, 'w') as target_file:
                shutil.copyfileobj(source, target_file)


def installer(kit, cfg, version, iscc):
    template = (ROOT / cfg['installerTemplate']).read_text(encoding='utf-8')
    lines = []
    for n, _ in tree(kit):
        path = n.replace('/', '\\').replace('{', '{{')
        dest = ('{app}\\' + path).rsplit('\\', 1)[0]
        lines.append(f'Source: "{kit.name}\\{path}"; DestDir: "{dest}"; Flags: ignoreversion')
    script = kit.with_suffix('.iss')
    write(script, template.replace('@PROFILE@', kit.name).replace('@VERSION@', version)
          .replace('@FILES@', '\n'.join(lines)), 'utf-8-sig')
    if iscc:
        subprocess.run([iscc, str(script)], check=True)
        file(kit.parent / f'Mailuo-{kit.name}-{version}-setup.exe')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--profile', choices=[PORTABLE, FULL, COLLECTOR], default=PORTABLE)
    p.add_argument('--staging-dir', type=Path, help='closed allowlist of relocated inputs for this profile')
    p.add_argument('--out', type=Path, help='new distribution directory; existing paths are refused')
    p.add_argument('--iscc', help='compile the desktop installer with this Inno Setup compiler')
    p.add_argument('--dry-run', action='store_true')
    p.add_argument('--verify', type=Path, help='verify an unpacked kit and its complete offline inventory')
    args = p.parse_args()
    if args.verify:
        verify(plain(args.verify))
        print('Release inventory verified')
        return
    clean_project()
    lock = load_json(file(ROOT / 'baseline.lock.json'))
    readiness['check_baseline'](lock, file(ROOT / 'THIRD_PARTY_NOTICES.md').read_text(encoding='utf-8'))
    replay = runpy.run_path(str(ROOT / 'scripts/verify-patches.py'))['replay']
    for src in lock['sources']:
        replay(src, lock['localPatches'])
    spec, cfg = config(lock)
    pkg = load_json(ROOT / 'package.json')
    profile = args.profile
    if profile != COLLECTOR:
        readiness['check_build'](plain(ROOT / 'dist'))
        # Validate all renderer components, including optional assets, in dry-run too.
        for name, _ in tree(ROOT / 'dist/renderer'):
            if name.lower().endswith(('.exe', '.dll', '.node')):
                raise ValueError(f'undeclared renderer binary: {name}')
        for name in cfg['appFiles']:
            if name != 'dist/renderer':
                file(ROOT / name)
    elif args.iscc:
        raise ValueError('collector must not have a desktop installer')
    resolved, pending = inputs(spec, lock, profile, args.staging_dir, args.dry_run)
    if args.dry_run:
        print(json.dumps({'profile': profile, 'assembled': False, 'pendingInputs': pending}, ensure_ascii=False))
        return
    out = plain(args.out or (ROOT / 'artifacts/windows' / profile))
    if os.path.lexists(out):
        raise ValueError(f'output already exists: {out}')
    input_roots = [ROOT / 'dist/renderer', ROOT / 'apps/collector']
    if args.staging_dir:
        input_roots.append(plain(args.staging_dir))
    if any(out.is_relative_to(src) for src in input_roots):
        raise ValueError(f'output inside release inputs: {out}')
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.mailuo-release-', dir=out.parent) as scratch:
        temp = Path(scratch)
        delivery = temp / 'delivery'
        kit = delivery / profile
        kit.mkdir(parents=True)
        if profile == COLLECTOR:
            content, _ = collector['manifest']()
            collector['build_payload'](kit, resolved[collector['WORKER']][0], content)
            allowed = spec['profiles'][profile]
            names = set(dict(tree(kit)))
            if not set(allowed['required']) <= names <= set(allowed['required'] + allowed['optional']):
                raise ValueError('unexpected collector payload')
        else:
            desktop(spec, cfg, resolved, kit, temp, pkg)
        seal(kit, pkg['version'], profile)
        archive_kit(kit, delivery / (profile + '.zip'))
        if profile != COLLECTOR:
            installer(kit, cfg, pkg['version'], args.iscc)
        write(delivery / 'SHA256SUMS.txt', checksum_text({p.name: digest(p) for p in delivery.iterdir() if p.is_file()}))
        if os.path.lexists(out):
            raise ValueError(f'output already exists: {out}')
        delivery.rename(out)  # Same filesystem: expose the complete delivery at once.
    print(out)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, AssertionError, subprocess.SubprocessError, zipfile.BadZipFile) as error:
        sys.exit(f'release rejected: {error}')
