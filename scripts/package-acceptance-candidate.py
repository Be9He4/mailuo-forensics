"""Build and replay separate source and verification archives for an unaccepted candidate."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
PREFIX = 'mailuo-forensics/'
SOURCE_MANIFEST = PREFIX + 'SOURCE_MANIFEST.json'
VERIFICATION_MANIFEST = 'VERIFICATION_MANIFEST.json'
ALLOWED_TREES = ('apps/', 'packages/', 'scripts/', 'tests/', 'docs/', '.github/',
                 'third-party/patches/', 'third-party/candidate-patches/')
EXCLUDED = {'.work', '.tools', 'node_modules', 'artifacts', 'dist', 'target', '.git',
            '__pycache__', 'collection-runs', 'workspace', 'private'}
SOURCE_SUFFIXES = {'.ts', '.mjs', '.vue', '.css', '.html', '.py', '.ps1', '.c', '.h',
                   '.txt', '.md', '.json', '.yaml', '.yml', '.patch', '.tsv', '.otf'}
SOURCE_JSON = {
    '.prettierrc.json', 'baseline.lock.json', 'package.json', 'tsconfig.json',
    'docs/generated/capabilities.json', 'docs/generated/lc-native-cli.json',
    'docs/generated/local-cli-extensions.json', 'docs/generated/p0-p1-review-0.9.1.json',
    'docs/generated/wi-children-0.9.2.json', 'docs/generated/wi-public-functions.json',
    'docs/acceptance/policy.lock.json', 'docs/acceptance/register.json',
    'docs/acceptance/requirements.json', 'docs/acceptance/scenario-plan.json',
    'scripts/fixtures/ntfs3g/upstream.json',
}
CLI_DIR = 'third-party/LovelyCarve/src-tauri/target/debug'
PIN = 'artifacts/csv-0.10.0-baseline-hashes.json'
PRIOR = 'artifacts/delivery-0.9.5.json'
FIXTURES = (
    'third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1',
    'third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/create-testfs1.sh',
    'third-party/LovelyCarve/src-tauri/vendor/ios-backup/tests/data/plain-backup',
)
VERIFY_MEMBERS = {'REPRODUCTION.md', 'replay.json', 'prior-archives.json'}


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def encoded(data):
    return (json.dumps(data, ensure_ascii=False, sort_keys=True, indent=2) + '\n').encode()


def sha(value):
    return hashlib.sha256(value).hexdigest()


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def run(work, tag, argv, cwd, env=None):
    log = work / f'{tag}.log'
    print(f'{tag}: {cwd.name}', flush=True)
    with log.open('xb') as output:
        result = subprocess.run(argv, cwd=cwd, env=env, stdout=output, stderr=subprocess.STDOUT,
                                timeout=300, check=False)
    if result.returncode:
        raise RuntimeError(f'{tag} exited {result.returncode}; see {log.relative_to(ROOT)}')
    return log.read_text(encoding='utf-8-sig', errors='replace')


def write_zip(path, members):
    with zipfile.ZipFile(path, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for name, data in sorted(members.items()):
            entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compresslevel=6)


def safe_source(name):
    path = PurePosixPath(name)
    assert path.as_posix() == name and not path.is_absolute() and name and '\\' not in name
    assert all(part not in {'.', '..'} and ':' not in part for part in path.parts)
    assert not EXCLUDED.intersection(part.lower() for part in path.parts)
    assert len(path.parts) == 1 or name.startswith(ALLOWED_TREES)
    assert (path.suffix.lower() in SOURCE_SUFFIXES
            or path.name in {'LICENSE', 'COPYING', '.gitignore', '.gitmodules'}), name
    if path.suffix.lower() == '.json':
        assert name in SOURCE_JSON, f'Unreviewed source JSON: {name}'


def inspect_source(path):
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        names = archive.namelist()
        manifest = json.loads(archive.read(SOURCE_MANIFEST))
        assert set(names) == {SOURCE_MANIFEST, *(PREFIX + item for item in manifest['files'])}
        assert len(names) == len({name.casefold() for name in names})
        assert {'LICENSE', 'THIRD_PARTY_NOTICES.md', 'baseline.lock.json', 'pnpm-lock.yaml',
                'scripts/bootstrap_upstream.py', 'scripts/package-acceptance-candidate.py',
                'docs/generated/capabilities.json'} <= manifest['files'].keys()
        for name, expected in manifest['files'].items():
            safe_source(name)
            data = archive.read(PREFIX + name)
            assert sha(data) == expected, name
        return {name: archive.read(name) for name in names}


def inspect_verification(path):
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        manifest = json.loads(archive.read(VERIFICATION_MANIFEST))
        names = archive.namelist()
        assert set(manifest) == VERIFY_MEMBERS
        assert set(names) == VERIFY_MEMBERS | {VERIFICATION_MANIFEST} and len(names) == 4
        for name, expected in manifest.items():
            data = archive.read(name)
            assert {'bytes': len(data), 'sha256': sha(data)} == expected
        return read_archive_replay(archive)


def read_archive_replay(archive):
    replay = json.loads(archive.read('replay.json'))
    assert replay['candidateOnly'] is True and replay['overallAccepted'] is False
    assert replay['freshSourceBuild'] is True and replay['desktopCoreFormats'] == 4
    if 'nativeCandidate' in replay:
        assert replay['nativeCandidate']['id'] == 'lc-search-long-path'
        paths = replay['desktopSearchDatabasePathLengths']
        assert len(paths['short']) == len(paths['deep']) == 4
        assert max(paths['short']) < 252 <= 261 <= min(paths['deep'])
        assert replay['desktopSearchStorageErrorVisible'] is True
        native = replay['nativeSearchVerification']
        assert native['passed'] and native['cancellation']
        assert native['candidateSha256'] == replay['nativeCandidate']['binarySha256']
    return replay


def unpack_source(members, destination):
    for name, data in members.items():
        assert name.startswith(PREFIX)
        target = destination / name.removeprefix(PREFIX)
        target.parent.mkdir(parents=True, exist_ok=True)
        assert target.resolve().is_relative_to(destination.resolve())
        with target.open('xb') as stream:
            stream.write(data)
        assert digest(target) == sha(data)
    return destination


def old_archives():
    previous = read(ROOT / PRIOR)
    archives = previous['previousArchivesUnchanged'].copy()
    for kind in ('source', 'verification'):
        old = previous[kind]
        archives[Path(old['path']).name] = old['sha256']
    assert all(digest(ROOT.parent / name) == expected for name, expected in archives.items())
    return archives


def stage_runtime(unpacked, native_paths, native_hashes):
    for name in ('lovelycarve-cli.exe', 'dokan2.dll'):
        rel = f'{CLI_DIR}/{name}'
        source = native_paths[name]
        expected = native_hashes[name]
        assert digest(source) == expected
        dest = unpacked / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, dest)
        assert digest(dest) == expected
    for name in FIXTURES:
        source, dest = ROOT / name, unpacked / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        if source.is_dir():
            shutil.copytree(source, dest)
            paths = [item.relative_to(source) for item in source.rglob('*') if item.is_file()]
            assert all(digest(source / item) == digest(dest / item) for item in paths)
        else:
            shutil.copy2(source, dest)
            assert digest(source) == digest(dest)
    installed = ROOT / 'node_modules/electron'
    restored = unpacked / 'node_modules/electron'
    version = read(installed / 'package.json')['version']
    assert version == read(restored / 'package.json')['version']
    shutil.copytree(installed / 'dist', restored / 'dist')
    shutil.copy2(installed / 'path.txt', restored / 'path.txt')
    assert digest(installed / 'dist/electron.exe') == digest(restored / 'dist/electron.exe')
    return version


def runtime_profile(build_receipt, pins):
    cli = 'lovelycarve-cli.exe'
    dll = 'dokan2.dll'
    paths = {name: ROOT / CLI_DIR / name for name in (cli, dll)}
    if build_receipt is None:
        return paths, {name: pins[path] for name, path in paths.items()}, None
    build = read(build_receipt)
    patch = ROOT / 'third-party/candidate-patches/lc-search-long-path.patch'
    assert build['id'] == 'lc-search-long-path' and build['candidateOnly'] and build['candidateBuilt']
    assert build['patchSha256'] == digest(patch)
    baseline = next(item for item in read(ROOT / 'baseline.lock.json')['sources'] if item['name'] == 'LovelyCarve')
    assert build['baseCommit'] == baseline['commit'] and build['pluginsCommit'] == baseline['pluginsCommit']
    executable = (ROOT / build['binaryPath']).resolve(strict=True)
    assert executable.is_relative_to(ROOT / '.work/native-candidates') and executable.name == cli
    paths = {cli: executable, dll: executable.with_name(dll)}
    hashes = {cli: build['binarySha256'], dll: build['dependencySha256']}
    identity = dict(id=build['id'], baseCommit=build['baseCommit'], patchSha256=build['patchSha256'],
                    binarySha256=hashes[cli], dependencySha256=hashes[dll])
    return paths, hashes, identity


def prepare_replay(work, unpacked, env, pnpm, native_paths, hashes, candidate, label=''):
    (unpacked / '.work').mkdir()
    (unpacked / 'artifacts').mkdir()
    run(work, f'{label}pnpm-offline', [pnpm, 'install', '--offline', '--frozen-lockfile', '--ignore-scripts'],
        unpacked, env)
    electron = stage_runtime(unpacked, native_paths, hashes)
    pin_path = 'artifacts/lc-search-long-path-runtime.json' if candidate else PIN
    copied = [{'Path': str(unpacked / CLI_DIR / name), 'Hash': expected} for name, expected in hashes.items()]
    (unpacked / pin_path).write_bytes(encoded(copied))
    if candidate:
        env = dict(env, MAILUO_CORE_CHAIN_CANDIDATE_PINS=pin_path,
                   MAILUO_LC_CLI=str(unpacked / CLI_DIR / 'lovelycarve-cli.exe'))
    return electron, env


def replay_core(work, tag, node, unpacked, env):
    log = run(work, tag, [node, '--import', 'tsx', 'scripts/verify-core-chain.ts'], unpacked, env)
    result = json.loads(log.strip().splitlines()[-1])
    assert result['passed'] and len(result['formats']) == 4
    receipt = Path(result['receipt']).resolve(strict=True)
    assert receipt.is_relative_to(unpacked / '.work')
    data = read(receipt)
    assert data['schemaVersion'] == 7
    if 'MAILUO_CORE_CHAIN_CANDIDATE_PINS' in env:
        assert data['searchStorageErrorVisible'] is True
    return [item['searchDatabasePathLength'] for item in data['observations']]


def require_rejection(function, path):
    try:
        function(path)
    except (AssertionError, zipfile.BadZipFile):
        return
    raise AssertionError(f'Accepted malformed archive: {path.name}')


def built_inventory(root):
    return {item.relative_to(root).as_posix(): digest(item)
            for item in root.rglob('*') if item.is_file()}


def compare_builds(rebuilt, reference):
    first = built_inventory(rebuilt)
    second = built_inventory(reference)
    assert first.keys() == second.keys(), sorted(first.keys() ^ second.keys())
    sdk = 'renderer/file-viewer/'
    manifests = [sdk + 'file-viewer-copy-assets.manifest.json', sdk + 'flyfish-viewer-assets.json']
    receipt = sdk + 'file-viewer-copy-assets.receipt.json'
    metadata = {*manifests, receipt}
    differences = sorted(name for name in first if first[name] != second[name])
    assert set(differences) <= metadata, differences
    normalized = []
    for root, raw in ((rebuilt, first), (reference, second)):
        checked = raw.copy()
        for name in manifests:
            manifest = read(root / name)
            assert manifest['validation']['valid'] is True
            assert isinstance(manifest.pop('generatedAt'), str)
            assert isinstance(manifest['validation'].pop('checkedAt'), str)
            checked[name] = sha(encoded(manifest))
        assert len({raw[name] for name in manifests}) == 1
        installed = read(root / receipt)
        assert isinstance(installed.pop('installedAt'), str)
        assert installed.pop('assetManifestSha256') == raw[manifests[0]]
        checked[receipt] = sha(encoded(installed))
        normalized.append(checked)
    assert normalized[0] == normalized[1]
    return normalized[0], differences


def package_ntfs_trial(build_receipt, timeline=False, archive_cases=False, recovery=False, allocation=False, workflow=False):
    assert __debug__ and sys.platform == 'win32' and platform.machine() == 'AMD64'
    build = read(build_receipt)
    expected = ('lc-case-workflow' if workflow else 'lc-ntfs-recovery-allocation' if allocation else
                'lc-ntfs-timeline' if timeline else 'lc-ntfs-time-source')
    assert build['id'] == expected
    assert build['candidateOnly'] and build['candidateBuilt']
    chain = ['lc-search-long-path', 'lc-ntfs-time-source']
    if timeline:
        chain += ['lc-usn-window', 'lc-ntfs-timeline']
    if allocation:
        chain.append('lc-ntfs-recovery-allocation')
    if workflow:
        chain.append('lc-case-workflow')
    patches = [ROOT / f'third-party/candidate-patches/{name}.patch'
               for name in chain]
    assert build['patchChain'] == [digest(item) for item in patches]
    exe = (ROOT / build['binaryPath']).resolve(strict=True)
    assert exe.is_relative_to(ROOT / '.work/native-candidates')
    native = {'lovelycarve-cli.exe': exe, 'dokan2.dll': exe.with_name('dokan2.dll')}
    assert [digest(path) for path in native.values()] == [build['binarySha256'], build['dependencySha256']]

    work = Path(tempfile.mkdtemp(prefix='ntfs-trial-', dir=ROOT / '.work'))
    print(f'Trial work: {work}', flush=True)
    version = read(ROOT / 'package.json')['version']
    profile = ('case-workflow' if workflow else
               'file-recovery-allocation' if allocation else
               'file-recovery' if recovery else
               'case-archive' if archive_cases else ('ntfs-timeline' if timeline else 'ntfs-time'))
    label = f'mailuo-forensics-{version}-{profile}-win-x64-trial'
    user_state = f'{version}-{profile}-trial'
    source = work / f'{label}-source.zip'
    run(work, 'source', [sys.executable, 'scripts/package-source.py', str(source)], ROOT)
    unpacked = unpack_source(inspect_source(source), work / 'build-source')
    pnpm, node = shutil.which('pnpm'), shutil.which('node')
    assert pnpm and node
    env = os.environ.copy()
    for key in ('MAILUO_DEV_URL', 'MAILUO_REPO_ROOT', 'MAILUO_DATA_ROOT', 'MAILUO_LC_CLI', 'ELECTRON_RUN_AS_NODE',
                'MAILUO_WI_COLLECTOR', 'MAILUO_WI_REQUIRE_NATIVE', 'MAILUO_WI_WORKER_ARTIFACT', 'MAILUO_WI_LEGACY_ARTIFACT'):
        env.pop(key, None)
    run(work, 'pnpm-offline', [pnpm, 'install', '--offline', '--frozen-lockfile', '--ignore-scripts'], unpacked, env)
    run(work, 'build', [pnpm, 'build'], unpacked, env)

    stage = work / 'stage'
    app = stage / label
    app.mkdir(parents=True)
    shutil.copytree(unpacked / 'dist', app / 'dist')
    electron = ROOT / 'node_modules/electron'
    shutil.copytree(electron / 'dist', app / 'electron')
    version_info = read(electron / 'package.json')['version']
    for item in ('baseline.lock.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'docs/generated/capabilities.json'):
        dest = app / item
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(unpacked / item, dest)
    (app / CLI_DIR).mkdir(parents=True)
    for name, path in native.items():
        shutil.copy2(path, app / CLI_DIR / name)
    (app / 'package.json').write_bytes(encoded(dict(name=f'mailuo-forensics-{profile}-trial', version=version,
                                                     main='dist/main.cjs', private=True)))
    (app / 'Start-Trial.cmd').write_bytes((
        '@echo off\r\nsetlocal\r\n'
        'set "ELECTRON_RUN_AS_NODE="\r\nset "MAILUO_DEV_URL="\r\n'
        'set "MAILUO_REPO_ROOT=%~dp0"\r\nset "MAILUO_LC_CLI="\r\n'
        f'set "MAILUO_DATA_ROOT=%LOCALAPPDATA%\\MailuoForensics\\{user_state}\\workspace"\r\n'
        'start "" "%~dp0electron\\electron.exe" "%~dp0." '
        f'--user-data-dir="%LOCALAPPDATA%\\MailuoForensics\\{user_state}\\profile"\r\n'
    ).encode('ascii'))
    (app / 'README-TRIAL.md').write_text(
        '# Windows x64 试用候选\n\n解压整个压缩包，双击 Start-Trial.cmd。无需在线安装依赖。\n'
        f'试用工作区独立保存于 %LOCALAPPDATA%\\MailuoForensics\\{user_state}。\n'
        + ('在检材分析中选择 NTFS 检材，再从停靠栏选择「时间线与日志 → NTFS 时间线」。\n' if timeline else '')
        + ('案件概览可归档案件；检材分析可移除并恢复登记。\n' if archive_cases else '') +
        ('从预览或搜索结果添加书签，在案件概览再次定位。搜索结果可与目录勾选合并执行批量核验导出。\n' if workflow else '') +
        ('在检材分析中从停靠栏选择「恢复与派生 → 文件恢复」，选择 NTFS 删除文件或签名雕刻。候选预览、导出和来源报告不改动原镜像。\n' if recovery else '') +
        '包含 NTFS 修改时间来源和深路径搜索修复；不是签名安装器。'
        '现场采集和未随包分发的外部读取驱动不属于本试用范围。\n',
        encoding='utf-8')
    archive = Path(shutil.make_archive(str(work / label), 'zip', root_dir=stage))
    verify_ntfs_trial(work, label, source, archive, build, version_info, node, env)


def verify_ntfs_trial(work, label, source, archive, build, version_info, node, env):
    # Leave room for the bundled viewer's longest asset path. The separate
    # test workspace deliberately pushes the native database past MAX_PATH.
    deep = work / 'deep-windows-runtime'
    shutil.unpack_archive(archive, deep)
    actual_app = deep / label
    smoke_dir = work / 'desktop-verification'
    smoke_dir.mkdir()
    log = run(work, 'verify-actual-runtime', [node, '--import', 'tsx', 'scripts/smoke-ntfs-time-candidate.ts',
                                               str(actual_app), str(smoke_dir)], ROOT, env)
    observed = json.loads(log.strip().splitlines()[-1])
    if build['id'] in ('lc-ntfs-timeline', 'lc-ntfs-recovery-allocation', 'lc-case-workflow'):
        timeline_dir = work / 'timeline-verification'
        timeline_dir.mkdir()
        log = run(work, 'verify-actual-timeline', [node, '--import', 'tsx', 'scripts/smoke-ntfs-timeline-candidate.ts',
                                                   str(actual_app), str(timeline_dir)], ROOT, env)
        observed['timelineReplay'] = json.loads(log.strip().splitlines()[-1])
    if '-case-archive-' in label or '-file-recovery-' in label or '-case-workflow-' in label:
        archive_dir = work / 'case-archive-verification'
        archive_dir.mkdir()
        log = run(work, 'verify-case-archive', [node, '--import', 'tsx', 'scripts/smoke-case-archive-candidate.ts',
                                               str(actual_app), str(archive_dir)], ROOT, env)
        observed['caseArchiveReplay'] = json.loads(log.strip().splitlines()[-1])
    if '-file-recovery-' in label or '-case-workflow-' in label:
        recovery_dir = work / 'recovery-verification'
        recovery_dir.mkdir()
        log = run(work, 'verify-file-recovery', [node, '--import', 'tsx', 'scripts/smoke-recovery-candidate.ts',
                                                str(actual_app), str(recovery_dir)], ROOT, env)
        observed['recoveryReplay'] = json.loads(log.strip().splitlines()[-1])
    if '-file-recovery-allocation-' in label or '-case-workflow-' in label:
        allocation_dir = work / 'allocation-verification'
        allocation_dir.mkdir()
        log = run(work, 'verify-ntfs-allocation', [node, '--import', 'tsx', 'scripts/smoke-ntfs-recovery-variants.ts',
                                                   str(actual_app), str(allocation_dir), '--allocation'], ROOT, env)
        observed['allocationReplay'] = json.loads(log.strip().splitlines()[-1])
    if '-case-workflow-' in label:
        for name, script in [('bookmarks', 'smoke-case-bookmarks-desktop.ts'),
                             ('searchBatch', 'smoke-search-batch-desktop.ts')]:
            target = work / name
            target.mkdir()
            log = run(work, f'verify-{name}', [node, '--import', 'tsx', f'scripts/{script}',
                                              str(actual_app), str(target)], ROOT, env)
            observed[name] = json.loads(log.strip().splitlines()[-1])
    deliver_ntfs_trial(work, label, source, archive, build, version_info, observed)


def deliver_ntfs_trial(work, label, source, archive, build, version_info, observed):
    assert observed['passed'] and observed['searchDatabasePathLength'] >= 261
    if build['id'] in ('lc-ntfs-timeline', 'lc-ntfs-recovery-allocation', 'lc-case-workflow'):
        assert observed['timelineReplay']['passed']
    if '-case-archive-' in label or '-file-recovery-' in label or '-case-workflow-' in label:
        assert observed['caseArchiveReplay']['passed']
    if '-file-recovery-' in label or '-case-workflow-' in label:
        assert observed['recoveryReplay']['passed']
    if '-file-recovery-allocation-' in label or '-case-workflow-' in label:
        assert observed['allocationReplay']['perFileOverwriteWarningAccepted']
    if '-case-workflow-' in label:
        assert observed['bookmarks']['passed'] and observed['bookmarks']['v8Migration']
        assert observed['searchBatch']['passed']
    receipt = work / f'{label}-verification.json'
    receipt.write_bytes(encoded(dict(candidateOnly=True, overallAccepted=False, runtimeArchiveSha256=digest(archive),
                                     sourceArchiveSha256=digest(source), electron=version_info,
                                     nativeCandidate=build['id'], nativeBinarySha256=build['binarySha256'],
                                     patchChain=build['patchChain'], desktop=observed)))
    for path in (archive, source, receipt):
        destination = ROOT / 'artifacts' / path.name
        with path.open('rb') as reader, destination.open('xb') as writer:
            shutil.copyfileobj(reader, writer)
    print(json.dumps(dict(passed=True, archive=archive.name, source=source.name, receipt=receipt.name)))


def main(build_receipt=None):
    if not __debug__ or sys.platform != 'win32':
        raise SystemExit('Candidate replay requires Windows and Python assertions')
    work = Path(tempfile.mkdtemp(prefix='package-candidate-', dir=ROOT / '.work'))
    pnpm = shutil.which('pnpm')
    node = shutil.which('node')
    assert pnpm and node
    version = read(ROOT / 'package.json')['version']
    policy_version = read(ROOT / 'docs/acceptance/policy.lock.json')['policyVersion']
    pins = {Path(row['Path']): row['Hash'].lower() for row in read(ROOT / PIN)}
    assert all(digest(path) == expected for path, expected in pins.items())
    native_paths, native_hashes, candidate = runtime_profile(build_receipt, pins)
    archives = old_archives()
    raw = work / 'source-input.zip'
    run(work, 'source', [sys.executable, 'scripts/package-source.py', str(raw)], ROOT)
    original = inspect_source(raw)
    label = 'search-path-candidate' if candidate else 'candidate'
    source = work / f'mailuo-forensics-{version}-{label}-source.zip'
    write_zip(source, original)
    extracted_root = Path(tempfile.mkdtemp(prefix='m-', dir=ROOT / '.work'))
    unpacked = unpack_source(inspect_source(source), extracted_root)
    repack = work / 'source-repack-input.zip'
    run(work, 'source-repack', [sys.executable, 'scripts/package-source.py', str(repack)], unpacked)
    repacked = work / 'source-repack.zip'
    write_zip(repacked, inspect_source(repack))
    assert digest(repacked) == digest(source)
    assert all(sha(value) == digest(ROOT / name.removeprefix(PREFIX))
               for name, value in original.items() if name != SOURCE_MANIFEST)

    env = os.environ.copy()
    for key in ('MAILUO_DEV_URL', 'MAILUO_REPO_ROOT', 'MAILUO_DATA_ROOT', 'MAILUO_LC_CLI',
                'MAILUO_CORE_CHAIN_CANDIDATE_PINS', 'ELECTRON_RUN_AS_NODE'):
        env.pop(key, None)
    electron, short_env = prepare_replay(work, unpacked, env, pnpm, native_paths, native_hashes, candidate)
    log = run(work, 'check', [pnpm, 'check'], unpacked, env)
    suites = re.search(r'Test Files\s+(\d+) passed', log)
    tests = re.search(r'Tests\s+(\d+) passed\s*\|\s*(\d+) skipped', log)
    assert suites and tests and 'Module boundaries verified' in log
    built, metadata_differences = compare_builds(unpacked / 'dist', ROOT / 'dist')
    short_lengths = replay_core(work, 'desktop-core', node, unpacked, short_env)
    if candidate:
        native_log = run(work, 'native-search', [
            sys.executable, 'scripts/verify-lc-search-long-path.py', str(build_receipt.resolve()),
        ], ROOT, env)
        native_result = json.loads(native_log.strip().splitlines()[-1])
        native_path = Path(native_result.pop('receipt')).resolve(strict=True)
        assert native_result == read(native_path) and native_result['candidateSha256'] == candidate['binarySha256']
        deep = unpack_source(original, work / 'extracted/mailuo-forensics')
        _, deep_env = prepare_replay(work, deep, env, pnpm, native_paths, native_hashes, candidate, 'deep-')
        run(work, 'deep-build', [pnpm, 'build'], deep, env)
        deep_lengths = replay_core(work, 'deep-desktop-core', node, deep, deep_env)
        assert max(short_lengths) < 252 <= 261 <= min(deep_lengths)
    assert old_archives() == archives and all(digest(path) == expected for path, expected in pins.items())
    assert digest(unpacked / 'pnpm-lock.yaml') == digest(ROOT / 'pnpm-lock.yaml')
    replay = dict(candidateOnly=True, overallAccepted=False, policyVersion=policy_version,
                  sourceArchiveSha256=digest(source), freshSourceBuild=True,
                  sourceMembers=len(original), builtFiles=len(built), appBuildSha256=sha(encoded(built)),
                  byteIdenticalBuildFiles=len(built) - len(metadata_differences),
                  generatedSdkMetadataWithVerifiedTimeDifferences=metadata_differences,
                  environment=dict(platform=sys.platform, build=platform.version(), electron=electron,
                                   node=subprocess.check_output([node, '--version'], cwd=ROOT, text=True).strip()),
                  selfCheck=dict(files=int(suites[1]), passed=int(tests[1]), skipped=int(tests[2])),
                  desktopCoreFormats=len(short_lengths), schemaVersion=7,
                  extractionProfile='short isolated Windows workspace path',
                  dependencyMode='offline pnpm store and matching local Electron and fixed CLI',
                  excluded=['private records', 'EVTX', 'screenshots', 'logs', 'dependencies', 'binaries'],
                  unresolved=['long-path search diagnostic', 'full native build and distribution',
                              'signed installer', 'clean target machine'])
    if candidate:
        replay['nativeCandidate'] = candidate
        replay['nativeSearchVerification'] = native_result
        replay['desktopSearchDatabasePathLengths'] = {'short': short_lengths, 'deep': deep_lengths}
        replay['desktopSearchStorageErrorVisible'] = True
        replay['extractionProfile'] = 'short and deep isolated Windows workspace paths'
        replay['dependencyMode'] = 'offline pnpm store, matching local Electron and pinned candidate CLI'
        replay['unresolved'].remove('long-path search diagnostic')
    contents = {
        'REPRODUCTION.md': (
            '# 0.10.0 archive verification candidate\n\n'
            'Compare the ZIP inventories and checksums before extracting. The source archive contains '
            'the application sources, dependency locks, patch files and fixed upstream references. '
            'The verification archive contains this scope, the replay receipt and prior archive hashes.\n\n'
            'The replay used the existing Windows host, offline pnpm store, matching local Electron '
            'files, a pinned CLI and public upstream fixtures. Full release acceptance, installation '
            'and clean target environments remain pending.\n'
        ).encode(),
        'replay.json': encoded(replay),
        'prior-archives.json': encoded(archives),
    }
    contents[VERIFICATION_MANIFEST] = encoded(
        {name: {'bytes': len(data), 'sha256': sha(data)} for name, data in contents.items()})
    verification = work / f'mailuo-forensics-{version}-{label}-verification.zip'
    write_zip(verification, contents)
    assert inspect_verification(verification) == replay
    duplicate = work / 'verification-repack.zip'
    write_zip(duplicate, contents)
    assert digest(duplicate) == digest(verification)
    tampered = work / 'negative-modified-receipt.zip'
    write_zip(tampered, {**contents, 'replay.json': b'{}'})
    require_rejection(inspect_verification, tampered)
    injected = work / 'negative-extra-member.zip'
    write_zip(injected, {**contents, 'private/report.json': b'{}'})
    require_rejection(inspect_verification, injected)
    incomplete = work / 'negative-missing-source.zip'
    write_zip(incomplete, {name: value for name, value in original.items() if name != PREFIX + 'LICENSE'})
    require_rejection(inspect_source, incomplete)
    truncated = work / 'negative-truncated.zip'
    truncated.write_bytes(verification.read_bytes()[:-10])
    require_rejection(inspect_verification, truncated)

    summary = dict(passed=True, work=work.relative_to(ROOT).as_posix(),
                   source=source.name, verification=verification.name,
                   sourceSha256=digest(source), verificationSha256=digest(verification), replay=replay,
                   negativeCases=4)
    (work / 'receipt.json').write_bytes(encoded(summary))
    print(json.dumps(summary))


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == '--verify' and __debug__:
        source, verification = map(Path, sys.argv[2:])
        members = inspect_source(source)
        replay = inspect_verification(verification)
        assert replay['sourceArchiveSha256'] == digest(source) and replay['sourceMembers'] == len(members)
        print(json.dumps(dict(passed=True, sourceSha256=digest(source),
                              verificationSha256=digest(verification), sourceMembers=len(members))))
    elif len(sys.argv) == 1:
        main()
    elif len(sys.argv) == 3 and sys.argv[1] == '--search-path-build':
        main(Path(sys.argv[2]))
    elif len(sys.argv) == 3 and sys.argv[1] == '--ntfs-time-build':
        package_ntfs_trial(Path(sys.argv[2]))
    elif len(sys.argv) == 3 and sys.argv[1] == '--ntfs-timeline-build':
        package_ntfs_trial(Path(sys.argv[2]), timeline=True)
    elif len(sys.argv) == 3 and sys.argv[1] == '--case-archive-build':
        package_ntfs_trial(Path(sys.argv[2]), timeline=True, archive_cases=True)
    elif len(sys.argv) == 3 and sys.argv[1] == '--file-recovery-build':
        package_ntfs_trial(Path(sys.argv[2]), timeline=True, archive_cases=True, recovery=True)
    elif len(sys.argv) == 3 and sys.argv[1] == '--file-recovery-allocation-build':
        package_ntfs_trial(Path(sys.argv[2]), timeline=True, archive_cases=True, recovery=True, allocation=True)
    elif len(sys.argv) == 3 and sys.argv[1] == '--case-workflow-build':
        package_ntfs_trial(Path(sys.argv[2]), timeline=True, archive_cases=True, recovery=True,
                           allocation=True, workflow=True)
    else:
        raise SystemExit('Usage: package-acceptance-candidate.py [--search-path-build BUILD.json | --ntfs-time-build BUILD.json | --ntfs-timeline-build BUILD.json | --case-archive-build BUILD.json | --file-recovery-build BUILD.json | --file-recovery-allocation-build BUILD.json | --case-workflow-build BUILD.json | --verify SOURCE.zip VERIFICATION.zip]')
