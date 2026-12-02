"""Exercise release preflight failures without editing live build artifacts."""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location('readiness', SCRIPTS / 'verify-release-readiness.py')
preflight = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preflight)


class ReleaseReadinessTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()

    def put(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')
        return path

    def test_build_requires_renderer_entry_and_offline_asset_after_manifest_generation(self):
        self.put('main.cjs', '// main')
        self.put('preload.cjs', '// preload')
        self.put('renderer/index.html', '<script src="./assets/app.js"></script>')
        self.put('renderer/rich-preview.html', '<script src="./assets/preview.js"></script>')
        self.put('renderer/assets/preview.js', '// viewer')
        entry = self.put('renderer/assets/app.js', '// app')
        self.put('renderer/file-viewer/flyfish-viewer-assets.json', json.dumps({
            'rendererAssetManifests': [{'assets': [
                {'required': True, 'kind': 'wasm', 'defaultPath': 'viewer.wasm'},
            ]}],
        }))
        asset = self.put('renderer/file-viewer/viewer.wasm', 'test bytes')
        self.assertEqual(preflight.check_build(self.root)['requiredViewerAssets'], 1)
        asset.unlink()
        with self.assertRaisesRegex(ValueError, 'missing or invalid offline viewer asset: viewer.wasm'):
            preflight.check_build(self.root)
        entry.unlink()
        with self.assertRaisesRegex(ValueError, 'missing or empty core build artifact: renderer/assets/app.js'):
            preflight.check_build(self.root)

    def test_staged_native_must_match_locked_source_even_if_current_host_is_linux(self):
        lock = {}
        for key, name in preflight.WINDOWS_NATIVE.items():
            original = self.put('sources/' + name, 'original fixture bytes')
            lock[key] = {'path': 'sources/' + name, 'sha256': preflight.digest(original)}
        staged = self.put('dist/native/win32-x64/LovelyWinInspectWorker.exe', 'original fixture bytes')
        artifacts, _ = preflight.check_native_artifacts(self.root, self.root / 'dist', lock)
        self.assertTrue(artifacts['offlineWorkerArtifact']['staged']['present'])
        staged.write_text('changed bytes', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'locked artifact digest mismatch'):
            preflight.check_native_artifacts(self.root, self.root / 'dist', lock)

    def test_link_target_and_anchor_are_separate_from_historical_receipts(self):
        self.put('docs/STATUS.md', '[历史回执](../.work/old.json)')
        self.put('docs/USER-GUIDE.md', '## 证据，只读\n')
        self.put('README.md', '[有效](docs/USER-GUIDE.md#证据只读) '
                 '[锚点](docs/USER-GUIDE.md#missing) [断链](docs/missing.md)')
        with patch.object(preflight, 'ROOT', self.root), patch.object(
                preflight, 'NAVIGATION', ('README.md', 'docs/STATUS.md')):
            errors, historical = preflight.check_links()
        self.assertEqual(len(errors), 2)
        self.assertTrue(any('missing Markdown anchor' in error for error in errors))
        self.assertTrue(any('broken link' in error for error in errors))
        self.assertEqual(historical, ['docs/STATUS.md: ../.work/old.json'])


if __name__ == '__main__':
    unittest.main()
