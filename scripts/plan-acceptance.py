"""Audit fixed source identities and expand acceptance work without recording test success."""
import argparse
import csv
import hashlib
import json
import re
import subprocess
import sys
import tomllib
from collections import Counter
from functools import lru_cache
from pathlib import Path

from acceptance import GATE_IDS, ROOT, digest, inventory, load_json
from upstream_patches import verify_patches

DOCS = ROOT / 'docs/acceptance'
RECIPES = DOCS / 'scenario-recipes.tsv'
OUTPUT = DOCS / 'scenario-plan.json'
REPORT = DOCS / 'SCENARIO-PLAN.md'
LC = 'LovelyCarve'
WI = 'LovelyWinInspect'
CATALOG = 'src-tauri/src/cli/commands.toml'
REGISTRATIONS = 'src-tauri/src/lib.rs'
STATES = {
    'existing': '已有正式回执，按原门槛回归',
    'ready': '已有运行入口，按列明范围执行',
    'harness-needed': '需补定向夹具、断言或应用入口',
    'external': '需准备独立环境、依赖、授权或样本',
}
PROFILES = {
    'local': '当前 Windows 普通权限。新建 .work，合成样本，固定程序或现有测试入口。',
    'desktop': '当前 Windows 生产 Electron。先构建，使用临时数据根及自有案件。',
    'saved': '只读复用保存报告或已授权副本。核对来源和 SHA，真实资料留在私有目录。',
    'build': '独立输出目录和固定锁文件。先核对工具链、已准备依赖及可选模型。',
    'vm': '可复原的 Windows 11、Windows 10 或 Windows Server。记录确切系统、权限及快照，现场操作单独授权。',
    'admin-lab': '专用隔离 VM，明确授权管理员／驱动操作，专用测试盘和写监测。',
    'action-lab': '离线 VM，逐动作授权、一次性测试目标、前置快照和复原记录。',
    'external-sample': '授权样本和独立参照，记录来源及许可，在工作副本执行。',
    'performance': '指定 NVMe、CPU、内存、冷暖缓存条件，准备 50／100／200 GB 和百万索引。',
}
LC_RECIPES = {
    'CASE': ('images digests', 'images file-types', 'images tags', 'indexes delete', 'cases'),
    'IMAGE': ('images',),
    'FS': ('files',),
    'PREVIEW': ('bcp', 'files media', 'files text', 'files content', 'files identify', 'files binary',
                'files gguf', 'files zip', 'files vim-swap', 'files csv', 'files realm', 'files sqlite', 'files docker'),
    'SEARCH': ('files search', 'indexes', 'searches'),
    'TIMELINE': ('timeline', 'files timeline', 'files usn-journal', 'files ext4-journal'),
    'CARVE': ('carve',),
    'HASH-EXPORT': ('images hash', 'images hash-jobs', 'images export', 'files export',
                    'files directories export', 'files streams export', 'files hash', 'files jobs'),
    'CRYPTO': ('bitlocker', 'encrypted-volumes', 'filevault', 'ios-backups', 'shadow-copies'),
    'RAID': ('raid',),
    'MOUNT': ('disks', 'mounts'),
    'PLUGIN': ('plugins', 'analysis', 'images platform detect', 'images os detect', 'images drive-letters'),
    'PROTOCOL': ('schema', 'complete', 'tools', 'session', 'shell', 'cli', 'docs', 'sessions',
                 'context', 'timezones', 'tasks', 'system'),
    'OPTIONAL': ('files qr-codes', 'files ocr'),
}
WI_COLLECTORS = {
    'HOST': ('accounts', 'host', 'network', 'network_ext', 'process', 'sessions'),
    'ARTIFACT': ('artifacts_ext', 'certs', 'files', 'fsbrowse', 'lnk', 'pe', 'registry', 'signature'),
    'PERSISTENCE': ('persistence', 'persistence_ext'),
    'EVENT': ('eventlog',),
    'HELPER': ('baseline', 'baseline_ext', 'mod', 'util'),
}
WI_ACTIONS = set('kill_process clear_hidden reveal_in_explorer open_regedit disable_startup stop_service '
                 'enable_service enable_task delete_task block_ip unblock_ip quarantine_file quarantine_into '
                 'restore_quarantine restore_from disable_run_key set_attributes'.split())
WI_PATCH_ADDITIONS = {('src/report.rs', 'write_export_warnings')}
WI_STAGE_ROUTES = {
    ('host', 'collect'): ('Host', ['host']),
    ('registry', 'collect'): ('Registry', ['registry']),
    ('process', 'collect'): ('Process', ['processes']),
    ('network', 'collect'): ('Network', ['connections']),
    ('network_ext', 'dns_cache'): ('Network', ['dns_cache']),
    ('network_ext', 'neighbors'): ('Network', ['neighbors']),
    ('network_ext', 'annotate_domains'): ('Network', ['connections']),
    ('persistence', 'collect'): ('Persistence', ['persistence']),
    ('accounts', 'collect'): ('Account', ['accounts', 'group_members']),
    ('sessions', 'collect'): ('Account', ['sessions']),
    ('eventlog', 'collect'): ('EventLog', ['events', 'errors']),
    ('files', 'collect'): ('File', ['files']),
    ('artifacts_ext', 'shadow_copies'): ('File', ['shadow_copies']),
    ('baseline', 'run'): ('Baseline', ['baseline']),
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def project(name):
    return ROOT / 'third-party' / name


@lru_cache(maxsize=None)
def blob(name, commit, relative):
    return subprocess.check_output(['git', '-C', str(project(name)), 'show', f'{commit}:{relative}'])


def sha(content):
    return hashlib.sha256(content).hexdigest()


def load_recipes():
    with RECIPES.open(encoding='utf-8', newline='') as stream:
        rows = list(csv.DictReader(stream, delimiter='\t'))
    recipe_ids = {row['id'] for row in rows}
    require(len(recipe_ids) == len(rows), 'duplicate scenario recipe')
    for row in rows:
        require(all(row.values()) and None not in row, f"incomplete recipe {row['id']}")
        row['gates'] = row['gates'].split(',')
        require(set(row['gates']) <= GATE_IDS, f"unknown gate in recipe {row['id']}")
        require(row['profile'] in PROFILES and row['state'] in STATES, f"invalid recipe profile {row['id']}")
    require({gate for row in rows for gate in row['gates']} == GATE_IDS, 'missing parent scenarios')
    return rows


def verify_lc(source, fixed, mapping):
    commit = source['commit']
    catalog_bytes = blob(LC, commit, CATALOG)
    registrations = blob(LC, commit, REGISTRATIONS)
    for path, content in ((CATALOG, catalog_bytes), (REGISTRATIONS, registrations)):
        require(sha(content) == source['files'][path], f'fixed LC source mismatch {path}')
    frozen = tomllib.loads(catalog_bytes.decode('utf-8'))
    effective = tomllib.loads((project(LC) / CATALOG).read_text(encoding='utf-8'))
    old = {entry['path']: entry for entry in frozen['command']}
    commands = {entry['path']: entry for entry in effective['command']}
    require(len(old) == 174 and len(commands) == 181 and all(commands.get(k) == v for k, v in old.items()),
            'LC command catalog drift')
    aliases = {entry['ipc']: entry['by'] for entry in frozen['superseded']}
    require(len(aliases) == 7 and frozen['superseded'] == effective['superseded'], 'LC alias drift')
    symbols = re.findall(r'^\s+(commands::[\w:]+),', registrations.decode('utf-8'), re.M)
    require(len(symbols) == len(set(symbols)) == 153, 'LC registration drift')
    indexed = {entry['id']: entry for entry in mapping['entries']}
    require(len(indexed) == len(mapping['entries']) == 187, 'LC map incomplete')
    for identifier, symbol in enumerate(symbols, 1):
        entry_id = f'LC-{identifier:03}'
        ipc = symbol.rsplit('::', 1)[1]
        paths = [path for path, command in old.items() if command.get('ipc') == ipc] or [aliases[ipc]]
        require(fixed[entry_id]['sourceIdentity'] == symbol and fixed[entry_id]['commands'] == paths,
                f'LC registration or alias mismatch {entry_id}')
    for identifier, row in indexed.items():
        identity = fixed[identifier]
        require(row['commands'] == identity['commands'], f'LC mapped commands differ {identifier}')
        if identifier.startswith('LC-NATIVE'):
            path, = row['commands']
            require(path in old and 'ipc' not in old[path] and row['upstream'] == old[path]['native']
                    and identity['sourceIdentity'] == path, f'LC CLI-only identity mismatch {identifier}')
        if identifier.startswith('LC-EXT'):
            path, = row['commands']
            require(path not in old and row['upstream'] == commands[path]['native']
                    and identity['sourceIdentity'] == path, f'LC local extension mismatch {identifier}')
    return indexed, commands


def lc_recipe(path):
    matches = [(len(prefix), recipe) for recipe, prefixes in LC_RECIPES.items() for prefix in prefixes
               if path == prefix or path.startswith(prefix + ' ')]
    require(bool(matches), f'no recipe for LC command {path}')
    return 'P0-02.' + max(matches)[1]


def lc_entry(identifier, identity, mapping, commands):
    row = mapping[identifier]
    paths = []
    recipes = []
    for name in row['commands']:
        spec = commands[name]
        paths.append(dict(command=name, handler=spec.get('ipc', spec.get('native')),
                          purpose=spec['summary'], category=spec['category'],
                          positionals=spec.get('args', []), parameters=list(spec.get('params', {})),
                          defaults=spec.get('defaults', {}), pathTarget=spec.get('target'),
                          schemaQuery='lovelycarve-cli schema ' + name,
                          confirmationRequired=bool(spec.get('destructive'))))
        recipes.append(lc_recipe(name))
    if row['mapping'] == 'superseded':
        recipes.insert(0, 'P0-02.REPLACEMENT')
    alternative = row.get('residualReview', {}).get('applicationAlternative')
    route = row.get('entryReview', {}).get('route') or (alternative and alternative['operation'])
    return dict(id=identifier, owner='P0-02', **identity, role=row['mapping'],
                recipes=list(dict.fromkeys(recipes)), invocation=paths,
                applicationRoute=route, adapterLocations=row['sourceReferences'],
                scope='按该行命令的默认值与参数分别记录，保留旧入口、固定CLI与产品行为的差异。')


def wi_line(lines, row, exact):
    line, key = row['line'], re.escape(row['key'])
    if row['kind'] in ('collector-function', 'action-or-export'):
        pattern = re.compile(r'^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+' + key + r'\s*\(')
    elif row['kind'] == 'persistence-kind':
        pattern = re.compile(r'\bPersistKind::' + key + r'\b')
    else:
        pattern = re.compile('"' + key + '"')
    positions = [number for number, content in enumerate(lines, 1) if pattern.search(content)]
    if exact:
        candidates = range(line, line + (7 if row['kind'] == 'baseline-check' else 1))
        require(any(pos in candidates for pos in positions), f"WI source anchor drift {row['id']}")
        return line
    require(bool(positions), f"missing fixed WI source anchor {row['id']}")
    return min(positions, key=lambda pos: abs(pos - line))


def wi_entry(row, identity, source):
    identifier, path, key, kind = (row[field] for field in ('id', 'source', 'key', 'kind'))
    require(identifier == 'WI-' + sha(f'{kind}:{path}:{key}'.encode())[:16], f'WI identity drift {identifier}')
    current = (project(WI) / path).read_text(encoding='utf-8').splitlines()
    original = blob(WI, source['commit'], path).decode('utf-8').splitlines()
    wi_line(current, row, exact=True)
    local = (path, key) in WI_PATCH_ADDITIONS
    fixed_line = None if local else wi_line(original, row, exact=False)
    if local:
        require(not re.search(r'\bfn\s+' + re.escape(key) + r'\s*\(', '\n'.join(original)),
                f'WI local patch symbol already exists upstream {identifier}')
    module = Path(path).stem
    if kind == 'baseline-check':
        recipe = 'BASELINE'
        via = 'baseline::run → ScanReport.baseline，逐 ID 对照该判断的实际输入'
    elif kind == 'persistence-kind':
        recipe = 'PERSISTENCE'
        via = '核对该源码处的分类来源和实际调用方；相同类别的引用分别核对'
    elif path == 'src/actions.rs':
        recipe = 'ACTIONS' if key in WI_ACTIONS else 'ACTION-HELPER'
        via = '经原GUI或调用方验证；实际处置仅在单独授权的隔离环境'
    elif path == 'src/report.rs':
        recipe = 'EXPORT'
        via = '经 report::export 或本函数所属的报告生成步骤验证'
    else:
        recipe = next((group for group, modules in WI_COLLECTORS.items() if module in modules), None)
        require(recipe is not None, f'no WI recipe for {path}')
        if module == 'eventlog' and key == 'export_evtx':
            recipe = 'EXPORT'
        via = '固定源码符号及其调用方；保留实际阶段、数据源与失败分支'
    entry = dict(id=identifier, owner='P0-03', **identity, role=kind,
                recipes=['P0-03.' + recipe], fixedLocation=f'{path}:{fixed_line}' if fixed_line else None,
                sourceBasis='approved-local-patch' if local else 'fixed-source', title=row['title'],
                invocation=f'{module}::{key}', reportFields=row['reportFields'], route=via)
    if kind == 'baseline-check':
        location = row['line'] - 1
        excerpt = current[location:location + 6]
        entry['checkSourceExcerpt'] = [line.strip() for line in excerpt]
    if (stage := WI_STAGE_ROUTES.get((module, key))) is not None:
        stage_name, fields = stage
        dispatch = blob(WI, source['commit'], 'src/collect/mod.rs').decode('utf-8')
        block = dispatch.split(f'Stage::{stage_name} => {{', 1)[1].split('\n        Stage::', 1)[0]
        require(f'{module}::{key}(' in block and all(f'report.{field}' in block for field in fields),
                f'WI stage route drift {identifier}')
        entry['stage'] = stage_name
        entry['reportFields'] = fields
    return entry


def wi_callbacks(rows, source, actions):
    result = []
    for row in rows:
        path, line, call = (row[field] for field in ('source', 'line', 'text'))
        fixed = blob(WI, source['commit'], path).decode('utf-8').splitlines()
        require(0 < line <= len(fixed) and fixed[line - 1].strip() == call, f'WI callback drift {path}:{line}')
        names = sorted(set(re.findall(r'\bactions::(\w+)', call)))
        require(set(names) <= actions.keys(), f'unknown direct WI action {path}:{line}')
        recipes = ['P0-03.GUI']
        if set(names) & WI_ACTIONS:
            recipes.append('P0-03.ACTIONS')
        if 'relaunch_as_admin' in call:
            recipes.append('P0-08.WINDOWS')
        result.append(dict(id=f'{path}:{line}', role='ui-reference', recipes=recipes,
                           call=call, directActionIds=[actions[name] for name in names],
                           scope='核对控件和调用链。间接调用按实际目标另追踪，写操作先核对隔离授权。'))
    require(len({row['id'] for row in result}) == len(result), 'duplicate WI callback')
    return result


def generate():
    recipes = load_recipes()
    recipe_index = {row['id']: row for row in recipes}
    baseline = load_json(ROOT / 'baseline.lock.json')
    sources = {row['name']: row for row in baseline['sources']}
    for name in (LC, WI):
        verify_patches(sources[name], baseline['localPatches'])
    fixed = inventory(ROOT)
    mapping_file = ROOT / 'artifacts/p0-02-lc-mapping.json'
    mapping, commands = verify_lc(sources[LC], fixed, load_json(mapping_file))
    wi_path = ROOT / 'docs/generated/wi-children-0.9.2.json'
    wi = load_json(wi_path)
    entries = [lc_entry(identifier, fixed[identifier], mapping, commands) for identifier in mapping]
    entries.extend(wi_entry(row, fixed[row['id']], sources[WI]) for row in wi['items'])
    action_ids = {row['key']: row['id'] for row in wi['items'] if row['source'] == 'src/actions.rs'}
    callbacks = wi_callbacks(wi['uiCallbacks'], sources[WI], action_ids)
    require(len(entries) == len({row['id'] for row in entries}) == len(fixed) == 600, 'entry plan incomplete')
    require({row['id'] for row in entries} == fixed.keys(), 'entry plan IDs mismatch')
    for row in entries:
        require(all(row['owner'] in recipe_index[recipe]['gates'] for recipe in row['recipes']),
                f"entry outside assigned gate {row['id']}")
    require(all(set(row['recipes']) <= recipe_index.keys() for row in callbacks), 'callback recipe mismatch')
    gates = [dict(id=gate, recipes=[row['id'] for row in recipes if gate in row['gates']]) for gate in sorted(GATE_IDS)]
    inputs = sorted({ROOT / row['sourceFile'] for row in entries}
                    | {RECIPES, ROOT / 'baseline.lock.json', ROOT / 'docs/PLAN.md', ROOT / 'docs/ACCEPTANCE-GATES-0.9.5.md'})
    return dict(formatVersion=1, kind='acceptance-execution-plan',
                sources={name: sources[name]['commit'] for name in (LC, WI)},
                inputs=[dict(path=path.relative_to(ROOT).as_posix(), sha256=digest(path)) for path in inputs],
                profiles=PROFILES, states=STATES, gates=gates, recipes=recipes, entries=entries, uiReferences=callbacks)


def render(plan):
    requirements = load_json(DOCS / 'requirements.json')
    register = load_json(DOCS / 'register.json')
    req = {row['id']: row for row in requirements['gates']}
    reg = {row['id']: row for row in register['gates']}
    by_gate = Counter(entry['owner'] for entry in plan['entries'])
    by_state = Counter(recipe['state'] for recipe in plan['recipes'])
    lines = ['# P0／P1 可执行验收子场景', '',
             f"覆盖{len(plan['gates'])}个父项、{len(plan['entries'])}条固定盘点"
             f"（LC {by_gate['P0-02']}、WI {by_gate['P0-03']}），另单列{len(plan['uiReferences'])}处WI界面引用。",
             '本表是执行计划。绑定实际样本SHA、产物SHA、环境、独立预期和运行结果后，才可登记验收证据。',
             '场景前提按 ' + '、'.join(f'`{state}` {by_state[state]}项' for state in STATES) + ' 列示。', '',
             '| 父项 | 当前验收／定义 | 固定子项 | 可执行场景 | 未完成范围 |',
             '| --- | --- | --- | --- | --- |']
    for gate in plan['gates']:
        key = gate['id']
        row = reg[key]
        recipe_links = '、'.join(f'[{rid}](#{rid.lower().replace(".", "")})' for rid in gate['recipes'])
        lines.append(f"| {key} {row['title']} | {row['status']}／{req[key]['definition']} | {by_gate[key]} | {recipe_links} | {row['gap']} |")
    lines += ['', '## 执行环境', '']
    lines.extend(f'- `{profile}` {description}' for profile, description in PROFILES.items())
    lines += ['', '## 查询及回执', '',
              '`python scripts/plan-acceptance.py --entry LC-024` 查看旧入口、具体命令、参数和子场景。',
              '`python scripts/plan-acceptance.py --entry WI-5bc64060642ac270` 查看基线 ID、固定源码和合规／不合规夹具要求。',
              '`python scripts/plan-acceptance.py --gate P0-08` 查看系统、权限及驱动前提。`--entry src/ui/app.rs:690` 查看界面引用。',
              '每次保留场景和子项 ID、独立预期、正负结果、样本及目标程序 SHA、系统与权限、执行日志和限制。',
              '先跑已有入口和本机只读场景，再补夹具及应用缺项。外部样本、驱动、权限及处置仅在具备对应条件后执行。',
              '同一配方可复用，回执仍需分别标明实际覆盖的子项、命令及分支。阶段结束或字段为空不足以推导单项通过。', '']
    for row in plan['recipes']:
        lines += [f"### {row['id']}", '', f"{row['title']}。{STATES[row['state']]}。环境 `{row['profile']}`。", '',
                  f"- 样本。{row['sample']}。", f"- 入口。{row['entry']}。", f"- 步骤。{row['steps']}。",
                  f"- 通过条件。{row['pass']}。", f"- 异常验证。{row['negative']}。", '']
    return '\n'.join(lines)


def json_text(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + '\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument('--write', action='store_true', help='regenerate the reviewed plan files')
    action.add_argument('--gate')
    action.add_argument('--entry')
    args = parser.parse_args()
    if args.gate or args.entry:
        plan = load_json(OUTPUT)
        pool = plan['gates'] if args.gate else plan['entries'] + plan['uiReferences']
        identifier = args.gate or args.entry
        row = next((entry for entry in pool if entry['id'] == identifier), None)
        require(row is not None, f'unknown planned gate or entry {identifier}')
        recipes = {recipe['id']: recipe for recipe in plan['recipes']}
        selected = [recipes[key] for key in row['recipes']]
        register = load_json(DOCS / 'register.json')
        current = next((entry for entry in register['gates' if args.gate else 'items'] if entry['id'] == identifier), {})
        summary = {key: current[key] for key in ('status', 'implementation', 'gap', 'evidence') if key in current}
        profiles = {recipe['profile']: plan['profiles'][recipe['profile']] for recipe in selected}
        sys.stdout.reconfigure(encoding='utf-8')
        print(json_text(dict(record=row, current=summary, profiles=profiles, scenarios=selected)), end='')
        return
    plan = generate()
    rendered = render(plan)
    if args.write:
        OUTPUT.write_text(json_text(plan), encoding='utf-8', newline='\n')
        REPORT.write_text(rendered, encoding='utf-8', newline='\n')
    else:
        require(load_json(OUTPUT) == plan and REPORT.read_text(encoding='utf-8') == rendered, 'planned artifacts drift')
    print(json.dumps(dict(gates=len(plan['gates']), entries=len(plan['entries']),
                          recipes=len(plan['recipes']), uiReferences=len(plan['uiReferences']), plannedOnly=True)))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
