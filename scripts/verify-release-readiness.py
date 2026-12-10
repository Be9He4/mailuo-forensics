"""Check the release inputs and built desktop layout without signing or running native tools."""
import argparse
import json
import re
import subprocess
import sys
import unicodedata
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

from acceptance import ROOT, digest, load_json, release_ready, validate, workspace_file
from upstream_patches import verify_patches
import release_layout as layout

NAVIGATION = ('README.md', 'docs/STATUS.md', 'docs/USER-GUIDE.md', 'docs/DEVELOPER-GUIDE.md',
              'docs/PARITY-REPORT.md', 'docs/RELEASE-RUNBOOK.md', 'docs/acceptance/README.md', 'docs/acceptance/REPORT.md')
EXTERNAL = (
    ('windows-distribution', ('P0-04', 'P1-12'), '签名安装包、便携包、完整原生依赖及独立采集端'),
    ('clean-windows', ('P0-04', 'P0-08', 'P1-12'), '干净 Windows 10/11：安装、运行、卸载及回退'),
    ('vm-3b', ('P0-10',), '隔离提权 VM-3B：WI14 真机处置矩阵与审计'),
    ('recognition', ('P0-04',), '完整 QR／OCR 构建和已知内容启用态验收'),
    ('windows-soak', ('P0-09',), '修复后 Windows 8 小时／240 轮浸泡'),
)
WINDOWS_NATIVE = layout.BASELINE
LINK = re.compile(r'!?\[[^\]\n]+\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)')
HEADING = re.compile(r'^ {0,3}#{1,6}\s+(.+?)\s*#*$', re.M)
ANCHOR = re.compile(r'<a\s+(?:id|name)=["\']([^"\']+)["\']', re.I)


def check_baseline(lock, notices):
    layout.check_provenance(lock)
    sources = {row['name']: row for row in lock['sources']}
    if len(sources) != len(lock['sources']) or sources.keys() != {'LovelyCarve', 'LovelyWinInspect'}:
        raise ValueError('fixed native source inventory changed')
    patches = lock['localPatches']
    if (len({row['path'] for row in patches}) != len(patches)
            or any(row['source'] not in sources for row in patches)):
        raise ValueError('duplicate patch path or unknown patch source')

    license_text = (ROOT / 'LICENSE').read_text(encoding='utf-8')
    if load_json(ROOT / 'package.json')['license'] != 'AGPL-3.0-only':
        raise ValueError('package.json must declare AGPL-3.0-only')
    for name, source in sources.items():
        directory = ROOT / 'third-party' / name
        if not all(value in notices for value in
                   (name, source['repository'].removesuffix('.git'), source['commit'], source['license'])):
            raise ValueError(f'THIRD_PARTY_NOTICES.md: missing provenance for {name}')
        if (source['license'] != 'AGPL-3.0-only'
                or (directory / 'LICENSE').read_text(encoding='utf-8') != license_text):
            raise ValueError(f'LICENSE: expected the locked AGPL v3 license text ({name})')
        verify_patches(source, patches)
        if 'pluginsCommit' in source:
            plugin = directory / 'plugins'
            commit = source['pluginsCommit']
            heads = (subprocess.check_output(['git', '-C', str(directory), 'rev-parse', 'HEAD:plugins'], text=True),
                     subprocess.check_output(['git', '-C', str(plugin), 'rev-parse', 'HEAD'], text=True))
            if any(head.strip() != commit for head in heads) or commit not in notices or not (plugin / 'LICENSE').is_file():
                raise ValueError(f'plugin submodule or license mismatch: {name}')
    # Ensure tracked patch files cannot be accidentally omitted from the source lock.
    actual = {p.relative_to(ROOT).as_posix() for p in (ROOT / 'third-party/patches').glob('*.patch')}
    if actual != {row['path'] for row in patches}:
        raise ValueError('patch inventory does not match baseline.lock.json')


def markdown_prose(path):
    return re.sub(r'^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?^ {0,3}\1[ \t]*$', '',
                  path.read_text(encoding='utf-8'), flags=re.M | re.S)


def anchors(path):
    content = markdown_prose(path)
    found = set(ANCHOR.findall(content))
    used = {}
    for title in HEADING.findall(content):
        title = re.sub(r'\[([^\]]+)\]\([^)]*\)', r'\1', title).lower()
        base = ''.join('-' if c == ' ' else c for c in title
                       if c in ' -_' or unicodedata.category(c)[0] in 'LMN')
        index = used.get(base, 0)
        used[base] = index + 1
        found.add(f'{base}-{index}' if index else base)
    return found


def check_links():
    errors, historical = [], []
    for name in NAVIGATION:
        doc = ROOT / name
        for link in LINK.findall(markdown_prose(doc)):
            parsed = urlsplit(link)
            if parsed.scheme or parsed.netloc:
                continue  # Offline preflight checks repository navigation, not network availability.
            target = (doc.parent / unquote(parsed.path)).resolve() if parsed.path else doc
            if not target.is_relative_to(ROOT):
                errors.append(f'{name}: link escapes repository: {link}')
            elif not target.exists():
                message = f'{name}: {link}'
                if target.relative_to(ROOT).parts[0] in {'.work', 'artifacts'} and name in {
                    'docs/STATUS.md', 'docs/acceptance/README.md', 'docs/acceptance/REPORT.md',
                }:
                    historical.append(message)
                else:
                    errors.append('broken link ' + message)
            elif parsed.fragment and target.suffix.lower() == '.md' and unquote(parsed.fragment) not in anchors(target):
                errors.append(f'{name}: missing Markdown anchor {link}')
    return sorted(set(errors)), sorted(set(historical))


class RendererIndex(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets = []
        self.scripts = 0

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == 'script' and fields.get('src'):
            self.assets.append(fields['src'])
            self.scripts += 1
        if tag == 'link' and fields.get('rel') in ('modulepreload', 'stylesheet'):
            self.assets.append(fields.get('href', ''))


def check_build(directory):
    def require_file(path):
        layout.plain(directory / path)
        file = workspace_file(directory, path)
        if file is None or not file.stat().st_size:
            raise ValueError(f'missing or empty core build artifact: {path}')
        return file

    paths = ['main.cjs', 'preload.cjs', 'renderer/index.html', 'renderer/rich-preview.html',
             'renderer/file-viewer/flyfish-viewer-assets.json']
    _, _, main, preview, manifest_file = [require_file(path) for path in paths]

    def entries(document):
        index = RendererIndex()
        index.feed(document.read_text(encoding='utf-8'))
        if not index.scripts:
            raise ValueError(f'{document.name}: renderer index has no script entry')
        for asset in index.assets:
            parsed = urlsplit(asset)
            if parsed.scheme or parsed.netloc or not parsed.path:
                raise ValueError(f'invalid renderer build asset: {asset}')
            relative = Path(unquote(parsed.path).lstrip('/'))
            if relative.anchor or '..' in relative.parts:
                raise ValueError(f'invalid renderer build asset: {asset}')
            require_file((Path('renderer') / relative).as_posix())
        return len(index.assets)

    main_entries, preview_entries = entries(main), entries(preview)
    viewer_root = manifest_file.parent.resolve()
    groups = load_json(manifest_file)['rendererAssetManifests']
    core = load_json(ROOT / layout.SPEC)['coreViewerAssetGroups']
    missing = set(core) - {group['rendererId'] for group in groups if group['assets']}
    if missing:
        raise ValueError(f'missing core viewer modules: {sorted(missing)}')
    required = [entry for group in groups
                for entry in group['assets'] if entry['required'] or group['rendererId'] in core]
    if not required:
        raise ValueError('viewer manifest has no required assets')
    for asset in required:
        target = layout.plain(viewer_root / asset['defaultPath']).resolve()
        valid = (target.is_dir() and any(target.iterdir()) if asset['kind'] in ('directory', 'wasm-directory')
                 else target.is_file() and target.stat().st_size > 0)
        if not target.is_relative_to(viewer_root) or not valid:
            raise ValueError(f"missing or invalid offline viewer asset: {asset['defaultPath']}")
    return {'coreFiles': paths, 'rendererEntries': main_entries, 'richPreviewEntries': preview_entries,
            'requiredViewerAssets': len(required)}


def check_native_artifacts(root, build, lock):
    results = {}
    for key, name in WINDOWS_NATIVE.items():
        record = lock[key]
        paths = (('lockedSource', root, record['path']), ('staged', build, 'native/win32-x64/' + name))
        result = {}
        for field, directory, relative in paths:
            layout.plain(directory / relative)
            path = workspace_file(directory, relative)
            if path is None and ((directory / relative).exists() or (directory / relative).is_symlink()):
                raise ValueError(f'invalid locked artifact path: {directory / relative}')
            if path and digest(path) != record['sha256'].lower():
                raise ValueError(f'locked artifact digest mismatch: {path}')
            result[field] = {'path': relative, 'present': path is not None}
        results[key] = result
    if not results['fileAttributesArtifact']['lockedSource']['present']:
        raise ValueError('missing tracked file-attributes helper')

    helper_paths = ('native/mailuo-wechat-copy', 'native/mailuo-wechat-copy.exe')
    helpers = [name for name in helper_paths if workspace_file(build, name)]
    if helpers:
        for name in (*helpers, 'native/wechat-copy-NOTICE.md', 'native/wechat-copy-sqlite-core-LICENSE'):
            path = workspace_file(build, name)
            if path is None or not path.stat().st_size:
                raise ValueError(f'missing or empty staged WeChat helper file: {name}')
    return results, helpers


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--build-dir', type=Path, default=ROOT / 'dist', help='built or staged desktop directory')
    args = parser.parse_args()

    lock = load_json(ROOT / 'baseline.lock.json')
    notices = (ROOT / 'THIRD_PARTY_NOTICES.md').read_text(encoding='utf-8')
    check_baseline(lock, notices)
    directory = layout.plain(args.build_dir)
    spec, config = layout.config(lock)
    pending = {profile: layout.inputs(spec, lock, profile, None, True)[1]
               for profile in spec['profiles']}
    build = check_build(directory)
    native_artifacts, wechat_helpers = check_native_artifacts(ROOT, directory, lock)
    errors, historical = check_links()
    expected = ('acceptance/EX01-EX04-WECHAT-WORKFLOWS.md', 'acceptance/EX02-SYNTHESIS.md',
                'acceptance/EX03-INVESTIGATION-REPORTS.md', 'acceptance/EX01-EX04-WECHAT-WORKFLOWS.md',
                'USER-GUIDE.md#检查离线内存镜像', 'USER-GUIDE.md#用智能辅助起草调查笔记')
    parity = markdown_prose(ROOT / 'docs/PARITY-REPORT.md')
    for i, target in enumerate(expected, 1):
        rows = re.findall(rf'^\| EX{i:02} .*$', parity, re.M)
        if len(rows) != 1 or target not in LINK.findall(rows[0]):
            errors.append(f'EX{i:02} missing parity documentation index: {target}')
    data = load_json(ROOT / 'docs/acceptance/register.json')
    errors.extend(validate(data))
    if errors:
        raise ValueError('\n'.join(errors))
    gate_status = {row['id']: row['status'] for row in data['gates']}
    print(json.dumps(dict(
        preflightPassed=True, releaseAccepted=release_ready(data, errors), localPatches=len(lock['localPatches']),
        profiles=list(spec['profiles']), asarUnpack=config['asarUnpack'], pendingReleaseInputs=pending,
        build=build, lockedNativeArtifacts=native_artifacts, stagedWeChatHelpers=wechat_helpers,
        externalBlockers=[dict(id=id_, gates=gates, evidence=description)
                          for id_, gates, description in EXTERNAL if any(gate_status[g] != 'accepted' for g in gates)],
        openGates=[row['id'] for row in data['gates'] if row['status'] != 'accepted'],
        unavailableHistoricalLinks=historical,
    ), ensure_ascii=True, indent=2))


if __name__ == '__main__':
    try:
        main()
    except (KeyError, ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
