"""Exercise the public CLI in a clean, disposable release checkout. Synthetic PE fixtures are never executed."""
import hashlib
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PORTABLE, FULL, COLLECTOR = 'portable-win-x64', 'full-win-x64', 'collector-win-x64'


def hash_bytes(data):
    return hashlib.sha256(data).hexdigest()


def pe(name):
    buf = bytearray(256)
    buf[:2] = b'MZ'
    struct.pack_into('<I', buf, 60, 64)
    buf[64:70] = b'PE\0\0\x64\x86'
    struct.pack_into('<H', buf, 86, 0x2002 if name.endswith('.dll') else 2)
    buf[88:90] = b'\x0b\x02'
    buf[156:158] = b'\x03\x00'
    return bytes(buf) + name.encode()


def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data.encode() if isinstance(data, str) else data)
    return path


def dump(path, doc):
    return put(path, json.dumps(doc))


def git(path, *args):
    return subprocess.check_output(['git', '-c', 'user.name=Fixture', '-c', 'user.email=test@invalid',
                                    '-c', 'core.autocrlf=false', '-C', str(path), *args],
                                   stderr=subprocess.PIPE).decode().strip()


class AssemblyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Under the project only for the frozen @electron/asar module lookup. Locks and Git are isolated.
        (ROOT / '.work').mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir=ROOT / '.work')
        cls.addClassCleanup(temp.cleanup)
        cls.base = Path(temp.name)
        root = cls.root = cls.base / 'checkout'
        root.mkdir()
        cls.inputs = cls.base / 'inputs'
        cls.inputs.mkdir()
        cls.spec = spec = json.loads((ROOT / 'scripts/release-manifest.json').read_bytes())
        for name in ['acceptance.py', 'assemble-windows-release.py', 'verify-release-readiness.py',
                     'upstream_patches.py', 'verify-patches.py', 'release_layout.py', 'pack-electron-asar.mjs',
                     'build-release-windows.ps1', 'build-electron.ts', 'package-collector.py']:
            put(root / 'scripts' / name, (ROOT / 'scripts' / name).read_bytes())
        shutil.copytree(ROOT / 'build', root / 'build')
        shutil.copytree(ROOT / 'apps/collector', root / 'apps/collector')
        put(root / 'docs/RELEASE-RUNBOOK.md', 'fixture instructions')
        put(root / 'dist/main.cjs', '// synthetic main entry')
        put(root / 'dist/preload.cjs', '// synthetic preload')
        put(root / 'dist/renderer/index.html', '<script src="./app.js"></script>')
        put(root / 'dist/renderer/app.js', '// offline renderer')
        put(root / 'dist/renderer/rich-preview.html', '<script src="./app.js"></script>')
        viewer = root / 'dist/renderer/file-viewer'
        dump(viewer / 'flyfish-viewer-assets.json', dict(rendererAssetManifests=[
            dict(rendererId=g, assets=[dict(required=True, kind='wasm', defaultPath=g+'.wasm')])
            for g in spec['coreViewerAssetGroups']]))
        for g in spec['coreViewerAssetGroups']:
            put(viewer / (g+'.wasm'), 'fixture')
        dump(root / 'docs/generated/capabilities.json', [])
        dump(root / 'package.json', json.loads((ROOT / 'package.json').read_bytes()))
        lic = (ROOT / 'LICENSE').read_bytes()
        for dest, src in spec['desktopFiles'].items():
            put(root / src, lic if src.endswith('LICENSE') else 'test:' + dest)
        src_dir = root / 'third-party/LovelyCarve/src-tauri'
        dump(src_dir / 'tauri.full.conf.json', {'bundle': {'resources': {
            'test-model': 'resources/ocr/pp-ocrv6_tiny_det.onnx', 'test-lib': 'opencv_world4130.dll',
        }}})
        cls.lock = lock = dict(sources=[], localPatches=[])
        notices = []
        for name in ['LovelyCarve', 'LovelyWinInspect']:
            repo = root / 'third-party' / name
            git(repo, 'init', '-q')
            git(repo, 'config', 'core.autocrlf', 'false')
            git(repo, 'add', '.')
            git(repo, 'commit', '-qm', 'frozen synthetic sources')
            commit = git(repo, 'rev-parse', 'HEAD')
            url = 'https://invalid.test/' + name
            lock['sources'].append(dict(name=name, commit=commit, repository=url, license='AGPL-3.0-only',
                                        files={'LICENSE': hash_bytes(lic)}))
            notices.extend([name, url, commit, 'AGPL-3.0-only'])
        put(root / 'THIRD_PARTY_NOTICES.md', '\n'.join(notices))
        for name, row in spec['native'].items():
            data = pe(name) if name.endswith(('.dll', '.exe')) else name.encode()
            if 'baseline' in row:
                path = '.work/pinned/' + name
                lock[row['baseline']] = dict(path=path, sha256=hash_bytes(data))
                put(root / path, data)
            else:
                row.update(source='.work/pinned/' + name, sha256=hash_bytes(data))
                put(root / row['source'], data)
        full = spec['profiles'][FULL]['replaceCli']
        fullpath = put(root / full['source'], pe('full-cli.exe'))
        full['sha256'] = hash_bytes(fullpath.read_bytes())
        z = root / spec['electron']['source']
        z.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(z, 'w') as archive:
            for name in ['electron.exe', 'version', 'resources.pak', 'icudtl.dat', 'LICENSE',
                         'LICENSES.chromium.html', 'resources/default_app.asar']:
                archive.writestr(name, pe(name) if name.endswith('.exe') else '45.0.0' if name == 'version' else name)
        spec['electron']['sha256'] = hash_bytes(z.read_bytes())
        dump(root / 'node_modules/electron/checksums.json', {z.name: spec['electron']['sha256']})
        dump(root / 'scripts/release-manifest.json', spec)
        dump(root / 'baseline.lock.json', lock)
        put(root / '.gitignore', '.work/\n__pycache__/\nnode_modules/\ndist/\n')
        git(root, 'init', '-q')
        git(root, 'config', 'core.autocrlf', 'false')
        git(root, 'add', '.')
        git(root, 'commit', '-qm', 'fixture release locks')
        # At least one relocated input in the actual assembly and strict dry-run.
        put(cls.inputs / 'wechat-copy.exe', pe('wechat-copy.exe'))

    def cmd(self, *args, error=None):
        res = subprocess.run([sys.executable, str(self.root / 'scripts/assemble-windows-release.py'),
                              *map(str, args)], cwd=self.root, capture_output=True, text=True)
        if error:
            self.assertNotEqual(res.returncode, 0)
            self.assertIn(error, res.stderr)
        else:
            self.assertEqual(res.returncode, 0, res.stderr)
        return res.stdout

    def test_complete_three_profiles_and_offline_checksums(self):
        for profile in (PORTABLE, FULL, COLLECTOR):
            out = self.base / profile
            flags = ['--staging-dir', self.inputs] if profile != COLLECTOR else []
            self.cmd('--profile', profile, '--out', out, *flags)
            kit = out / profile
            self.cmd('--verify', kit)
            listed = (kit / 'SHA256SUMS.txt').read_text().splitlines()
            expected = {p.relative_to(kit).as_posix(): hash_bytes(p.read_bytes())
                        for p in kit.rglob('*') if p.is_file() and p.name != 'SHA256SUMS.txt'}
            self.assertEqual(listed, [f'{expected[n]}  {n}' for n in sorted(expected)])
            with zipfile.ZipFile(out / (profile + '.zip')) as archive:
                self.assertEqual(set(archive.namelist()), {f'{profile}/{n}' for n in [*expected, 'SHA256SUMS.txt']})
                for n in expected:
                    self.assertEqual(hash_bytes(archive.read(profile + '/' + n)), expected[n])
            if profile != COLLECTOR:
                unpacked = kit / 'resources/app.asar.unpacked/dist/native/win32-x64'
                self.assertEqual((unpacked / 'wechat-copy.exe').read_bytes(), pe('wechat-copy.exe'))
                self.assertEqual((unpacked / 'lovelycarve-cli.exe').read_bytes(),
                                 pe('full-cli.exe' if profile == FULL else 'lovelycarve-cli.exe'))
                self.assertEqual((unpacked / 'onnxruntime.dll').exists(), profile == FULL)
                iss = (out / (profile + '.iss')).read_text(encoding='utf-8-sig')
                self.assertEqual(iss.count('Source: "'), len(expected) + 1)
                self.assertNotIn('@FILES@', iss)
            else:
                self.assertFalse((kit / 'LovelyWinInspectResponse.exe').exists())
                self.assertFalse((kit / 'Mailuo.exe').exists())
            put(kit / 'smuggled.exe', 'extra')
            self.cmd('--verify', kit, error='inventory mismatch')

    def test_missing_core_viewer(self):
        manifest = self.root / 'dist/renderer/file-viewer/flyfish-viewer-assets.json'
        saved = manifest.read_bytes()
        try:
            doc = json.loads(saved)
            doc['rendererAssetManifests'] = [g for g in doc['rendererAssetManifests'] if g['rendererId'] != 'pdf']
            dump(manifest, doc)
            self.cmd('--dry-run', error='missing core viewer modules')
        finally:
            manifest.write_bytes(saved)

    def test_deterministic_manifest(self):
        outputs = []
        for i in range(2):
            out = self.base / f'repeat{i}'
            self.cmd('--out', out)
            outputs.append([(out / PORTABLE / n).read_bytes() for n in ['release-manifest.json', 'SHA256SUMS.txt']])
        self.assertEqual(*outputs)

    def test_missing_mismatch_and_dry_run(self):
        out = self.base / 'dry'
        result = self.cmd('--dry-run', '--staging-dir', self.inputs, '--out', out)
        self.assertEqual(json.loads(result)['pendingInputs'], [])
        self.assertFalse(out.exists())
        row = self.lock['collectorArtifact']
        original = self.root / row['path']
        saved = original.read_bytes()
        try:
            original.unlink()
            self.cmd('--dry-run', '--staging-dir', self.inputs, error='missing file')
            self.cmd('--out', out, error='missing file')
            self.assertTrue(json.loads(self.cmd('--dry-run'))['pendingInputs'])
            original.write_bytes(b'not pinned')
            self.cmd('--out', out, error='SHA-256 mismatch')
        finally:
            original.write_bytes(saved)
        self.assertFalse(out.exists())

    def test_collector_rejects_response_or_desktop(self):
        with tempfile.TemporaryDirectory(dir=self.base) as buf:
            for n in ['LovelyWinInspectResponse.exe', 'Mailuo.exe', 'resources/app.asar']:
                target = put(Path(buf) / n, 'forbidden')
                self.cmd('--profile', COLLECTOR, '--staging-dir', buf, error='unexpected collector-win-x64')
                target.unlink()

    def test_unpack_rule_and_undeclared_binary(self):
        path = self.root / 'build/electron-release.json'
        saved = path.read_bytes()
        try:
            cfg = json.loads(saved)
            cfg['asarUnpack'] = ['dist/native/only-cli']
            dump(path, cfg)
            git(self.root, 'commit', '-qam', 'broken fixture unpack rule')
            self.cmd('--dry-run', error='asarUnpack')
        finally:
            path.write_bytes(saved)
            git(self.root, 'commit', '-qam', 'restore fixture unpack rule')
        binary = put(self.root / 'dist/renderer/extra.DLL', pe('extra.dll'))
        try:
            self.cmd('--dry-run', error='undeclared renderer binary')
        finally:
            binary.unlink()

    def test_full_requires_separate_cli_lock_and_notices(self):
        path = self.root / 'scripts/release-manifest.json'
        saved = path.read_bytes()
        try:
            spec = json.loads(saved)
            spec['profiles'][FULL]['replaceCli']['sha256'] = None
            dump(path, spec)
            git(self.root, 'commit', '-qam', 'pending fixture full CLI lock')
            self.cmd('--profile', FULL, '--out', self.base / 'unlocked', error='unlocked SHA-256')
            self.assertEqual(json.loads(self.cmd('--dry-run', '--profile', PORTABLE))['pendingInputs'], [])
        finally:
            path.write_bytes(saved)
            git(self.root, 'commit', '-qam', 'restore fixture full CLI lock')
        notice = self.root / self.spec['native']['licenses/PP-OCRv6-NOTICE']['source']
        saved = notice.read_bytes()
        try:
            notice.unlink()
            self.cmd('--profile', FULL, '--out', self.base / 'missing-license', error='missing file')
        finally:
            notice.write_bytes(saved)

    def test_nonzero_on_tampered_relocated_input_and_unapproved_upstream_changes(self):
        path = self.inputs / 'wechat-copy.exe'
        saved = path.read_bytes()
        try:
            path.write_bytes(saved + b'tampered')
            self.cmd('--dry-run', '--staging-dir', self.inputs, error='SHA-256 mismatch')
        finally:
            path.write_bytes(saved)
        path = put(self.root / 'third-party/LovelyWinInspect/added.rs', 'extra source')
        try:
            self.cmd('--dry-run', error='do not match approved patch files')
        finally:
            path.unlink()

    def test_dirty_source_and_reparse(self):
        stray = put(self.root / 'unauthorized.rs', 'fixture')
        try:
            self.cmd('--dry-run', error='dirty release source tree')
        finally:
            stray.unlink()
        with tempfile.TemporaryDirectory(dir=self.base) as buf:
            symlink = Path(buf) / 'other'
            try:
                symlink.symlink_to(self.inputs, target_is_directory=True)
            except OSError:
                self.skipTest('symbolic link creation unavailable for this account')
            self.cmd('--staging-dir', symlink, '--dry-run', error='reparse point')


if __name__ == '__main__':
    unittest.main()
