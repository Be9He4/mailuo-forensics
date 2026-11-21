"""Build the pinned native Release targets in independent Windows work directories."""
import argparse
import hashlib
import json
import os
import platform
import re
import runpy
import shutil
import subprocess
import tempfile
from pathlib import Path

from upstream_patches import changed_files, verify_patches

ROOT = Path(__file__).resolve().parents[1]
PIN = 'artifacts/csv-0.10.0-baseline-hashes.json'
TOOLCHAIN = '1.99.1'
RECIPES = {
    'wi': 'cargo +1.99.1 build --release --locked --offline --jobs 1 --bin LovelyWinInspect',
    'lc': 'cargo +1.99.1 build --release --locked --jobs 1 --no-default-features --bin lovelycarve-cli',
}
BUILD_SHELL = '''
$ErrorActionPreference = 'Stop'
. $env:MAILUO_RELEASE_VS_ENV -VisualStudio -OpenSSLDir $env:MAILUO_RELEASE_OPENSSL -OpenSSLLib (Join-Path $env:MAILUO_RELEASE_OPENSSL 'lib')
$compiler = Get-Command cl.exe -ErrorAction Stop
Write-Output ('MSVC_VERSION=' + (Get-Item -LiteralPath $compiler.Source).VersionInfo.ProductVersion)
& cargo @($env:MAILUO_RELEASE_CARGO_ARGS.Split(' '))
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& dumpbin /dependents $env:MAILUO_RELEASE_BINARY
exit $LASTEXITCODE
'''


def sha(path):
    with (ROOT / path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def tracked(path):
    return set(subprocess.check_output(['git', '-C', str(path), 'ls-files', '-z'])
               .decode('utf-8').split('\0')) - {''}


def check_cli(mode, executable, source, work, env):
    def invoke(*args):
        return subprocess.check_output([str(executable), *args], cwd=work, env=env, timeout=60,
                                       creationflags=subprocess.CREATE_NO_WINDOW)

    version = invoke('--version').decode('utf-8').strip()
    assert version and len(version.splitlines()) == 1
    if mode == 'wi':
        assert re.fullmatch(r'LovelyWinInspect \d+\.\d+\.\d+', version)
        assert b'--version' in invoke('--help')
        return dict(version=version, probes=['version', 'help'])

    descriptor = json.loads(invoke('system', 'get'))
    assert descriptor['standalone'] is True and descriptor['session']['protocolVersion'] == 3
    fixture = work / 'synthetic evidence'
    fixture.mkdir()
    contents = b'known RELEASE oracle\n'
    sample = fixture / 'known.txt'
    sample.write_bytes(contents)
    command = ('--image', str(fixture), 'files', 'read', '/synthetic_evidence/known.txt', '--offset', '6', '--length', '7')
    assert invoke(*command) == b'RELEASE'
    assert sample.read_bytes() == contents
    return dict(version=version, probes=['version', 'standalone JSONL v3', 'synthetic byte range'],
                sampleSha256=sha(sample), standalone=True, protocolVersion=3)


def main():
    if not __debug__ or os.name != 'nt':
        raise SystemExit('Pinned native Release verification requires Windows and Python assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target', choices=RECIPES)
    args = parser.parse_args()
    mode = args.target
    name = 'LovelyWinInspect' if mode == 'wi' else 'LovelyCarve'
    baseline = json.loads((ROOT / 'baseline.lock.json').read_text(encoding='utf-8'))
    spec = next(item for item in baseline['sources'] if item['name'] == name)
    original = ROOT / 'third-party' / name
    patches = [row for row in baseline['localPatches'] if row['source'] == name]
    verify_patches(spec, baseline['localPatches'])
    pins = {Path(row['Path']): row['Hash'].lower()
            for row in json.loads((ROOT / PIN).read_text(encoding='utf-8-sig'))}
    assert all(sha(path) == expected for path, expected in pins.items())
    source_helpers = runpy.run_path(str(ROOT / 'scripts/build-lc-usn-candidate.py'))
    copy_sources = source_helpers['copy_sources']

    work = Path(tempfile.mkdtemp(prefix=f'nr-{mode}-', dir=ROOT / '.work'))
    source = work / 'source'
    scratch = work / 'scratch'
    scratch.mkdir()
    extras = {filename for row in patches for filename in row['files']}
    skip = ('plugins',) if mode == 'lc' else ()
    copy_sources(original, source, skip=skip, extras=extras)
    names = (tracked(original) | extras) - set(skip)
    if mode == 'lc':
        plugins = original / 'plugins'
        assert source_helpers['git'](plugins, 'rev-parse', 'HEAD').decode().strip() == spec['pluginsCommit']
        assert not changed_files(plugins)
        copy_sources(plugins, source / 'plugins')
        names.update('plugins/' + path for path in tracked(plugins))
        config = source / '.cargo/config.toml'
        config.parent.mkdir(exist_ok=True)
        assert not config.exists()
        config.write_text('[net]\noffline = true\n', encoding='utf-8')
    checks = {path: sha(original / path) for path in sorted(names)}
    assert all(sha(source / path) == expected for path, expected in checks.items())
    (work / 'source-manifest.json').write_text(json.dumps(checks, indent=2), encoding='utf-8')
    locks = {path: expected for path, expected in checks.items() if Path(path).name in ('Cargo.lock', 'bun.lock')}
    assert locks

    ssl = [path for path in (ROOT / '.tools/openssl-builder/target/debug/build').glob('openssl-sys-*/out/openssl-build/install')
           if (path / 'lib/libcrypto.lib').is_file()]
    assert len(ssl) == 1
    cargo_target = work / 'target'
    release = cargo_target / 'release'
    release.mkdir(parents=True)
    binary = release / ('LovelyWinInspect.exe' if mode == 'wi' else 'lovelycarve-cli.exe')
    recipe = RECIPES[mode]
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith('LOVELYCARVE_')}
    for key in ('CARGO_NET_OFFLINE', 'ORT_OFFLINE', 'ORT_SKIP_DOWNLOAD', 'ORT_LIB_PATH', 'ORT_LIB_LOCATION',
                'RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS', 'RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER'):
        env.pop(key, None)
    env.update(MAILUO_RELEASE_VS_ENV=str(ROOT / 'third-party/LovelyCarve/scripts/windows-env.ps1'),
               MAILUO_RELEASE_OPENSSL=str(ssl[0]), MAILUO_RELEASE_CARGO_ARGS=recipe.removeprefix('cargo '),
               MAILUO_RELEASE_BINARY=str(binary), CARGO_TARGET_DIR=str(cargo_target),
               DOKAN_DLL_OUTPUT_PATH=str(release), TMP=str(scratch), TEMP=str(scratch))
    print(json.dumps({'phase': 'building', 'target': mode, 'work': work.relative_to(ROOT).as_posix()}), flush=True)
    log = work / 'build.log'
    with log.open('wb') as stream:
        subprocess.run(['pwsh', '-NoProfile', '-NonInteractive', '-Command', BUILD_SHELL],
                       cwd=source if mode == 'wi' else source / 'src-tauri', env=env,
                       stdout=stream, stderr=subprocess.STDOUT, check=True)
    assert binary.is_file()
    probes = check_cli(mode, binary, source, work, env)
    assert all(sha(source / path) == expected == sha(original / path) for path, expected in checks.items())
    assert all(sha(path) == expected for path, expected in pins.items())
    output = log.read_text(encoding='utf-8', errors='replace')
    compiler = re.search(r'^MSVC_VERSION=(.+)$', output, re.M)
    assert compiler and 'Image has the following dependencies' in output
    dependents = sorted(set(re.findall(r'^\s+([A-Za-z0-9_.-]+\.dll)\s*$', output, re.M | re.I)), key=str.lower)
    assert dependents
    toolchain = subprocess.check_output(['rustc', f'+{TOOLCHAIN}', '-Vv'], env=env, text=True)
    binaries = {path.name: sha(path) for path in sorted(release.iterdir())
                if path.is_file() and path.suffix.lower() in ('.exe', '.dll')}
    inputs = [PIN, 'baseline.lock.json', 'scripts/verify-native-release.py', 'scripts/upstream_patches.py',
              'scripts/build-lc-usn-candidate.py', 'third-party/LovelyCarve/scripts/windows-env.ps1',
              *(row['path'] for row in patches), *(f'third-party/{name}/{path}' for path in locks)]
    receipt = dict(format='scenario-receipt-v1', kind='pinned-native-release-build', passed=True,
                   inputs=[dict(path=path, sha256=sha(path)) for path in inputs], sourceCommit=spec['commit'],
                   sourceManifestSha256=digest(checks), sourceFiles=len(checks), cargoLocks=locks,
                   rust=toolchain.splitlines()[0], msvc=compiler[1].strip(), recipe=recipe, binaries=binaries,
                   dependents=dependents, probes=probes,
                   scenarios=[dict(id=f'P0-04-{mode.upper()}-LOCKED-RELEASE', sampleSha256=digest(checks),
                                   environment=dict(platform='win32', build=platform.version(), rust=TOOLCHAIN,
                                                    msvc=compiler[1].strip(), mode='isolated-offline-native-release'),
                                   target=dict(kind='baseline', id=f'{mode}-locked-release', sha256=sha(binary)), passed=True)])
    (work / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(dict(passed=True, target=mode, work=work.relative_to(ROOT).as_posix(), binarySha256=sha(binary))))


if __name__ == '__main__':
    main()
