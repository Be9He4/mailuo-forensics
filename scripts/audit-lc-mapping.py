"""Check the frozen LovelyCarve catalogs and overlay scoped application evidence."""
import hashlib
import json
import re
import subprocess
import sys
import tomllib
from pathlib import Path

from upstream_patches import verify_patches

ROOT = Path(__file__).resolve().parents[1]
NATIVE = ROOT / 'third-party/LovelyCarve'
CATALOG = 'src-tauri/src/cli/commands.toml'
NATIVE_CLI_REVIEW = 'docs/acceptance/LC-NATIVE-CLI-0.10.0.md'


def read_json(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8-sig'))


def sha(path):
    return hashlib.sha256((ROOT / path).read_bytes()).hexdigest()


def blob(commit, path):
    return subprocess.check_output(['git', '-C', str(NATIVE), 'show', f'{commit}:{path}'])


def read_native_cli_review():
    entries = re.findall(
        r'^\| (LC-NATIVE-\d{3}) \| `([^`]+)` \| (Linux 限定实测通过|Linux 间接实测) \| (.+?) \|$',
        (ROOT / NATIVE_CLI_REVIEW).read_text(encoding='utf-8'), re.M,
    )
    assert len(entries) == len({identifier for identifier, *_ in entries}) == 27
    return {identifier: (command, state, scope) for identifier, command, state, scope in entries}


def frozen_mapping(baseline, source):
    if not __debug__:
        raise SystemExit('LC mapping audit requires Python assertions')
    frozen_catalog = blob(source['commit'], CATALOG)
    frozen_registrations = blob(source['commit'], 'src-tauri/src/lib.rs')
    assert hashlib.sha256(frozen_catalog).hexdigest() == source['files'][CATALOG]
    assert hashlib.sha256(frozen_registrations).hexdigest() == source['files']['src-tauri/src/lib.rs']
    upstream = tomllib.loads(frozen_catalog.decode('utf-8'))
    effective = tomllib.loads((NATIVE / CATALOG).read_text(encoding='utf-8'))
    base_commands = {row['path']: row for row in upstream['command']}
    commands = {row['path']: row for row in effective['command']}
    assert len(base_commands) == len(upstream['command']) == 174
    assert len(commands) == len(effective['command']) == 181
    expected_commands = dict(base_commands)
    timeline = base_commands['timeline get']
    expected_commands['timeline get'] = {
        **timeline, 'params': {**timeline.get('params', {}), 'repairOrphan': {
            'type': 'boolean',
            'description': '显式 false 时只报告孤儿构建为过期，不写状态修复；省略保留普通查询行为',
        }},
    }
    assert all(commands[name] == spec for name, spec in expected_commands.items())
    assert upstream['superseded'] == effective['superseded']
    extensions = [name for name in commands if name not in base_commands]
    expected_extensions = next(row['commands'] for row in baseline['localExtensions'] if row['source'] == 'LovelyCarve')
    assert extensions == expected_extensions and len(extensions) == 7

    aliases = {row['ipc']: row['by'] for row in upstream['superseded']}
    assert len(aliases) == len(upstream['superseded']) == 7
    assert all(path in base_commands for path in aliases.values())
    symbols = re.findall(r'^\s+(commands::[\w:]+),', frozen_registrations.decode('utf-8'), re.M)
    assert len(symbols) == len(set(symbols)) == 153
    methods = {symbol.rsplit('::', 1)[1] for symbol in symbols}
    assert set(aliases) <= methods
    assert {row['ipc'] for row in base_commands.values() if 'ipc' in row} <= methods
    generated = read_json('docs/generated/capabilities.json')
    assert len(generated) == len(symbols)
    rows = []
    for index, (symbol, entry) in enumerate(zip(symbols, generated), 1):
        identifier = f'LC-{index:03}'
        method = symbol.rsplit('::', 1)[1]
        direct = [path for path, spec in base_commands.items() if spec.get('ipc') == method]
        assert bool(direct) != (method in aliases), symbol
        paths = direct or [aliases[method]]
        assert entry['id'] == identifier and entry['symbol'] == symbol and entry['commands'] == paths
        kind = 'superseded' if not direct else 'multi-command' if len(paths) > 1 else 'direct'
        rows.append(dict(id=identifier, upstream=symbol, commands=paths, mapping=kind))

    groups = [('LC-NATIVE', 'lc-native-cli.json', [path for path, spec in base_commands.items() if 'ipc' not in spec], 'native-cli'),
              ('LC-EXT', 'local-cli-extensions.json', extensions, 'local-extension')]
    for prefix, file, paths, kind in groups:
        assert [row['path'] for row in read_json('docs/generated/' + file)] == paths
        for index, path in enumerate(paths, 1):
            rows.append(dict(id=f'{prefix}-{index:03}', upstream=commands[path]['native'], commands=[path], mapping=kind))
    assert len(rows) == 187 and sum(row['mapping'] == 'native-cli' for row in rows) == 27

    return rows, commands, aliases, frozen_catalog, base_commands, symbols

def source_references(commands):
    process = subprocess.run(['node', 'scripts/lc-command-references.mjs'], cwd=ROOT,
                             input=json.dumps(list(commands)), capture_output=True, text=True, encoding='utf-8', check=True)
    return json.loads(process.stdout)

def main():
    baseline = read_json('baseline.lock.json')
    source = next(item for item in baseline['sources'] if item['name'] == 'LovelyCarve')
    verify_patches(source, baseline['localPatches'])
    rows, commands, aliases, frozen_catalog, base_commands, symbols = frozen_mapping(baseline, source)
    extensions = [row for row in rows if row['mapping'] == 'local-extension']
    references = source_references(commands)
    core = read_json('artifacts/p0-02-lc-core.json')
    assert core['passed'] is True
    assert all(sha(item['path']) == item['sha256'] for item in core['inputs'])
    traced = core['trace']
    assert all(record['command'] in commands for record in traced)
    observed = {record['command'] for record in traced if record['resolved']}
    replacement_path = 'artifacts/p0-02-lc-superseded.json'
    replacements = {}
    if (ROOT / replacement_path).is_file():
        replacement_result = read_json(replacement_path)
        assert replacement_result['passed'] is True
        assert all(sha(item['path']) == item['sha256'] for item in replacement_result['inputs'])
        replacements = {entry['old']: entry for entry in replacement_result['entries']}
        assert {name: entry['command'] for name, entry in replacements.items()} == aliases
    entry_path = 'artifacts/p0-02-lc-entry-evidence.json'
    entry_reviews = {}
    if (ROOT / entry_path).is_file():
        entry_result = read_json(entry_path)
        assert entry_result['passed'] is True
        assert all(sha(item['path']) == item['sha256'] for item in entry_result['inputs'])
        entry_reviews = {entry['id']: entry for entry in entry_result['entries']}
        assert len(entry_reviews) == len(entry_result['entries']) == 22
    residual_path = 'artifacts/p0-02-lc-residual-audit.json'
    residual_reviews = {}
    if (ROOT / residual_path).is_file():
        residual = read_json(residual_path)
        assert residual['passed'] is True
        assert all(sha(item['path']) == item['sha256'] for item in residual['inputs'])
        residual_reviews = {entry['id']: entry for entry in residual['entries']}
        assert len(residual_reviews) == len(residual['entries']) == 143
    forensic_path = 'artifacts/p0-02-lc-forensic-fixtures.json'
    forensic_checks = {}
    if (ROOT / forensic_path).is_file():
        receipt = read_json(forensic_path)
        assert receipt['passed'] is True and receipt['sourceUnchanged'] is True
        assert all(sha(item['path']) == item['sha256'] for item in receipt['inputs'])
        forensic_checks = {result['command']: result for result in receipt['results']}
        assert len(forensic_checks) == len(receipt['results'])
        assert set(forensic_checks) <= {path for row in residual_reviews.values() for path in row['commands']}
    native_cli_review = read_native_cli_review()
    assert native_cli_review.keys() == {row['id'] for row in rows if row['mapping'] == 'native-cli'}
    for row in rows:
        paths = row['commands']
        row['sourceReferences'] = {path: references[path] for path in paths if references[path]}
        row['observedCommands'] = [path for path in paths if path in observed]
        row['observedOperations'] = sorted({record['operation'] for record in traced
                                             if record['command'] in paths and record['resolved']})
        if row['mapping'] == 'superseded':
            row['scope'] = '替代映射已核对，逐旧入口语义待验收'
            review = replacements.get(row['upstream'].rsplit('::', 1)[1])
            if review:
                row['replacementReview'] = review
                row['scope'] = '替代CLI限定场景已实测，语义差异见专项复核'
        elif row['observedCommands']:
            row['scope'] = '本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收'
        elif row['sourceReferences']:
            row['scope'] = '已定位应用源码引用，运行证据待关联或补测'
        else:
            row['scope'] = '待核对应用入口或替代流程'
        if row['id'] in entry_reviews:
            review = entry_reviews[row['id']]
            assert paths == [review['command']] and not row['observedCommands']
            assert bool(row['sourceReferences']) == (review['kind'] != 'cli-only')
            row['entryReview'] = review
            row['scope'] = {
                'application': '已关联限定证据，完整变体待验收',
                'cli-only': '独立CLI已实测，桌面端无调用',
                'transport': 'JSONL传输已实测，完整协议待验收',
            }[review['kind']]
        if row['id'] in residual_reviews:
            review = residual_reviews[row['id']]
            assert paths == review['commands'] and row['upstream'] == review['upstream']
            assert not row['sourceReferences'] and 'entryReview' not in row
            row['residualReview'] = review
            if review.get('nativeResult'):
                row['scope'] = '固定CLI已作限定实测，完整能力待验收'
            elif review.get('applicationAlternative'):
                row['scope'] = '已有应用替代流程，原入口契约待完整对照'
            elif not review.get('previousReplacement'):
                row['scope'] = '已核对入口和验证前提，待实际验证'
        checks = [forensic_checks[path] for path in paths if path in forensic_checks]
        if checks:
            row['forensicChecks'] = checks
            row['scope'] = ('自有样本限定CLI差分通过，完整契约待验收'
                            if all(check['outcome'] == 'matched' for check in checks)
                            else '固定CLI仅验证了拒绝路径，成功流程待验收')
        if row['id'] in native_cli_review:
            command, state, scope = native_cli_review[row['id']]
            assert paths == [command]
            row['nativeCliReview'] = dict(state=state, scope=scope)
            row['scope'] = state + '（见独立 CLI 核查）'
    assert entry_reviews.keys() <= {row['id'] for row in rows}
    assert residual_reviews.keys() <= {row['id'] for row in rows}

    inputs = ['baseline.lock.json', 'third-party/LovelyCarve/' + CATALOG,
              'docs/generated/capabilities.json', 'docs/generated/lc-native-cli.json',
              'docs/generated/local-cli-extensions.json', 'artifacts/p0-02-lc-core.json', NATIVE_CLI_REVIEW]
    inputs.extend(sorted({location.rsplit(':', 1)[0] for locations in references.values()
                          for location in locations}))
    if replacements:
        inputs.append(replacement_path)
    if entry_reviews:
        inputs.append(entry_path)
    if residual_reviews:
        inputs.append(residual_path)
    if forensic_checks:
        inputs.append(forensic_path)
    scenario = dict(id='P0-02-LC-MAPPING', sampleSha256=hashlib.sha256(frozen_catalog).hexdigest(),
                    environment={'mode': 'fixed-catalog-and-adapter-review'},
                    target={'kind': 'baseline', 'id': 'source-baseline', 'sha256': sha('baseline.lock.json')}, passed=True)
    result = dict(format='scenario-receipt-v1', passed=True, kind='lc-entry-mapping',
                  scenarios=[scenario], inputs=[dict(path=path, sha256=sha(path)) for path in inputs],
                  counts=dict(registered=len(symbols), baselineCli=len(base_commands), nativeCli=27,
                              superseded=len(aliases), extensions=len(extensions), rows=len(rows),
                              withSourceReference=sum(bool(row['sourceReferences']) for row in rows),
                              observedCommands=len(observed),
                              forensicFixtureCommands=len(forensic_checks),
                              forensicFixtureRows=sum('forensicChecks' in row for row in rows),
                              residualWithoutEvidence=sum('residualReview' in row and 'forensicChecks' not in row
                                  and not {'nativeResult', 'applicationAlternative', 'previousReplacement'}
                                  & row['residualReview'].keys() for row in rows)), entries=rows)
    (ROOT / 'artifacts/p0-02-lc-mapping.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    lines = ['# LovelyCarve 入口对照表', '',
             '187行按原生注册、独立CLI和本地扩展三种口径登记。静态位置用于查找调用，运行列仅列首批核心真实轨迹。', '']
    if entry_reviews:
        lines.extend(['其他22行的应用路径、协议实测和限制见[逐入口证据](LC-ENTRY-EVIDENCE-0.10.0.md)。', ''])
    if residual_reviews:
        lines.extend(['143行补充复核的限定实测、应用替代流程和剩余前提见[剩余入口复核](LC-RESIDUAL-0.10.0.md)。', ''])
    if forensic_checks:
        lines.extend(['新增的原生取证样本、会话及错误差分见[自有样本验证](LC-FORENSIC-FIXTURES-0.10.0.md)。', ''])
    lines.extend(['27 条独立 CLI 的实测命令、前置条件及终端排除说明见[独立 CLI 核查](LC-NATIVE-CLI-0.10.0.md)。', ''])
    lines.extend(['| ID | 原生符号或处理器 | CLI | 映射 | 应用引用 | 首批核心操作 | 复核状态 |',
                  '| --- | --- | --- | --- | --- | --- | --- |'])
    for row in rows:
        locations = [loc for values in row['sourceReferences'].values() for loc in values]
        location = '、'.join(locations) or ('独立CLI' if row['mapping'] == 'native-cli' else '待定位')
        values = (row['id'], row['upstream'], '、'.join(row['commands']), row['mapping'],
                  location, '、'.join(row['observedOperations']) or '未列入首批', row['scope'])
        lines.append('| ' + ' | '.join(values) + ' |')
    (ROOT / 'docs/acceptance/LC-ENTRY-MAP-0.10.0.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(json.dumps(result['counts']))


if __name__ == '__main__':
    main()
