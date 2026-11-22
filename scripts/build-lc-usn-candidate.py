"""Build an explicitly selected LovelyCarve candidate in an isolated tree."""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from upstream_patches import changed_files, verify_patches

ROOT = Path(__file__).resolve().parents[1]
ORIGINAL = ROOT / 'third-party/LovelyCarve'
LOCKS = ('src-tauri/Cargo.lock', 'plugins/Cargo.lock')
PROFILES = ('search-long-path', 'ntfs-time-source', 'usn-window', 'ntfs-timeline',
            'ntfs-recovery-allocation', 'case-workflow')


def sha(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def git(path, *args):
    return subprocess.check_output(['git', '-C', str(path), *args])


def copy_sources(source, destination, skip=(), extras=(), resume=False):
    tracked = git(source, 'ls-files', '-z').decode('utf-8').split('\0')
    for relative in sorted(set(tracked) | set(extras)):
        if not relative or relative in skip:
            continue
        original = source / relative
        target = destination / relative
        assert original.is_file()
        if resume and target.exists():
            assert target.is_file()
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(original, target, follow_symlinks=False)


def apply_patch(source, patch, *options):
    # The copy sits under .work. Do not let Git discover the enclosing repo
    # and skip paths in patches with diff --git headers.
    env = dict(os.environ, GIT_CEILING_DIRECTORIES=str(source.parent))
    subprocess.run(['git', 'apply', *options, str(patch)], cwd=source, env=env, check=True)


def reverse_promoted_patches(source, local_patches):
    """Restore the pre-promotion source only in a fresh historical candidate copy."""
    originals = {f'third-party/patches/lovelycarve-{name}.patch':
                 ROOT / f'third-party/candidate-patches/lc-{name}.patch' for name in PROFILES}
    for entry in reversed(local_patches):
        original = originals.get(entry['path'])
        if entry['source'] != 'LovelyCarve' or original is None:
            continue
        if sha(original) != entry['sha256']:
            raise SystemExit(f'Promoted patch differs from historical candidate: {original}')
        apply_patch(source, original, '--reverse', '--check')
        apply_patch(source, original, '--reverse')


def main():
    if not __debug__:
        raise SystemExit('Candidate build requires Python assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile', choices=PROFILES, default='usn-window')
    parser.add_argument('--resume', type=Path, help='reuse dependencies after an unsuccessful build')
    args = parser.parse_args()
    candidate = f'lc-{args.profile}'
    prefix = {'usn-window': 'lc-usn-', 'search-long-path': 'lc-search-path-',
              'ntfs-time-source': 'lc-ntfs-time-', 'ntfs-timeline': 'lc-timeline-',
              'ntfs-recovery-allocation': 'lc-recovery-allocation-', 'case-workflow': 'lc-case-workflow-'}[args.profile]
    patch = ROOT / f'third-party/candidate-patches/{candidate}.patch'
    search_patch = ROOT / 'third-party/candidate-patches/lc-search-long-path.patch'
    patches = [search_patch, patch] if args.profile == 'ntfs-time-source' else [patch]
    if args.profile in ('ntfs-timeline', 'ntfs-recovery-allocation', 'case-workflow'):
        patches = [search_patch,
                   patch.with_name('lc-ntfs-time-source.patch'),
                   patch.with_name('lc-usn-window.patch'),
                   patch.with_name('lc-ntfs-timeline.patch')]
        if args.profile in ('ntfs-recovery-allocation', 'case-workflow'):
            patches.append(patch.with_name('lc-ntfs-recovery-allocation.patch'))
        if args.profile == 'case-workflow':
            patches.append(patch)
    baseline = json.loads((ROOT / 'baseline.lock.json').read_text(encoding='utf-8'))
    spec = next(row for row in baseline['sources'] if row['name'] == 'LovelyCarve')
    verify_patches(spec, baseline['localPatches'])
    plugins = ORIGINAL / 'plugins'
    assert git(plugins, 'rev-parse', 'HEAD').decode().strip() == spec['pluginsCommit']
    assert not changed_files(plugins)
    pins = json.loads((ROOT / 'artifacts/csv-0.10.0-baseline-hashes.json').read_text(encoding='utf-8-sig'))
    assert all(sha(Path(row['Path'])) == row['Hash'].lower() for row in pins)

    parent = ROOT / '.work/native-candidates'
    parent.mkdir(exist_ok=True)
    work = args.resume.resolve(strict=True) if args.resume else Path(tempfile.mkdtemp(prefix=prefix, dir=parent))
    assert work.parent == parent.resolve() and work.name.startswith(prefix)
    source = work / 'source'
    target = source / 'src-tauri/target/debug'
    assert not (target / 'lovelycarve-cli.exe').exists()
    approved = {name for patch in baseline['localPatches'] if patch['source'] == spec['name'] for name in patch['files']}
    copy_sources(ORIGINAL, source, skip=('plugins',), extras=approved, resume=bool(args.resume))
    copy_sources(plugins, source / 'plugins', resume=bool(args.resume))
    if args.resume:
        # Later patches can change the same lines; a standalone reverse check
        # of a prerequisite only makes sense for non-overlapping profiles.
        for item in ([patch] if args.profile in ('ntfs-timeline', 'ntfs-recovery-allocation', 'case-workflow') else patches):
            apply_patch(source, item, '--reverse', '--check')
    else:
        reverse_promoted_patches(source, baseline['localPatches'])
        for item in patches:
            apply_patch(source, item, '--check')
            apply_patch(source, item)
    lock_hashes = {name: sha(ORIGINAL / name) for name in LOCKS}
    assert all(sha(source / name) == digest for name, digest in lock_hashes.items())

    just = ROOT / '.tools/bin/just.exe'
    ssl_candidates = list((ROOT / '.tools/openssl-builder/target/debug/build').glob('openssl-sys-*/out/openssl-build/install'))
    ssl = [path for path in ssl_candidates if (path / 'lib/libcrypto.lib').is_file()]
    assert just.is_file() and len(ssl) == 1
    target.mkdir(parents=True, exist_ok=True)
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith('LOVELYCARVE_')}
    env.pop('CARGO_TARGET_DIR', None)
    # Cargo stays offline via its tree-local config. ort-sys treats the environment
    # flag as a request to skip even a populated cache, so keep that flag unset.
    ort_cache = Path(env.get('ORT_CACHE_DIR', str(Path(env['LOCALAPPDATA']) / 'ort.pyke.io'))).resolve()
    env['ORT_CACHE_DIR'] = str(ort_cache)
    ort = (ort_cache / 'dfbin/x86_64-pc-windows-msvc'
           / 'b685bfc8d336e0ba95c066a7a982c03aa6dedd528a492eb99ca4ccb7f3af9e7a')
    assert (ort / 'onnxruntime.lib').is_file() and (ort / 'DirectML.dll').is_file(), f'Missing pinned ORT distribution: {ort}'
    config = source / '.cargo/config.toml'
    config.parent.mkdir(exist_ok=True)
    config.write_text('[net]\noffline = true\n', encoding='utf-8')
    for key in ('CARGO_NET_OFFLINE', 'ORT_OFFLINE', 'ORT_SKIP_DOWNLOAD', 'ORT_LIB_PATH', 'ORT_LIB_LOCATION'):
        env.pop(key, None)
    env.update(RUSTUP_TOOLCHAIN='1.99.1', OPENSSL_DIR=str(ssl[0]), OPENSSL_LIB=str(ssl[0] / 'lib'),
               CARGO_BUILD_JOBS='3', DOKAN_DLL_OUTPUT_PATH=str(target))
    print(f'Building isolated CLI in {work.relative_to(ROOT).as_posix()}', flush=True)
    with (work / 'build.log').open('wb') as log:
        subprocess.run([str(just), 'run-cli', '--version'], cwd=source, env=env, stdout=log, stderr=subprocess.STDOUT, check=True)
    if args.profile == 'search-long-path':
        with (work / 'evidence-database-tests.log').open('xb') as log:
            subprocess.run([str(just), 'test', '--lib', 'core::casework::evidence_db::tests'], cwd=source, env=env,
                           stdout=log, stderr=subprocess.STDOUT, check=True)
    exe = target / 'lovelycarve-cli.exe'
    assert exe.is_file() and (target / 'dokan2.dll').is_file()
    assert all(sha(source / name) == digest for name, digest in lock_hashes.items())
    assert all(sha(Path(row['Path'])) == row['Hash'].lower() for row in pins)
    result = dict(id=candidate, candidateOnly=True, candidateBuilt=True,
                  baseCommit=spec['commit'], pluginsCommit=spec['pluginsCommit'], cargoLocks=lock_hashes,
                  toolchain='1.99.1', recipe='just run-cli --version', patchSha256=sha(patch),
                  binaryPath=exe.relative_to(ROOT).as_posix(), binarySha256=sha(exe),
                  dependencySha256=sha(target / 'dokan2.dll'), ortLibrarySha256=sha(ort / 'onnxruntime.lib'),
                  source=source.relative_to(ROOT).as_posix())
    if args.profile in ('ntfs-time-source', 'ntfs-timeline', 'ntfs-recovery-allocation', 'case-workflow'):
        result['patchChain'] = [sha(item) for item in patches]
    receipt = ROOT / 'artifacts/lc-usn-candidate-build.json' if args.profile == 'usn-window' else work / 'build-receipt.json'
    receipt.write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(dict(candidateBuilt=True, binarySha256=result['binarySha256'], receipt=str(receipt))))


if __name__ == '__main__':
    main()
