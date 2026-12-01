"""Verify acceptance observations against independent versioned requirements."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GATE_IDS = {f'P0-{i:02}' for i in range(1, 11)} | {f'P1-{i:02}' for i in range(1, 13)}
ARCHIVE_REASONS = {'missing-file', 'replaced-file', 'stale-inputs'}
SCENARIO_FIELDS = ('id', 'sampleSha256', 'environment', 'target')
INVENTORIES = (
    ('capabilities.json', None, ''),
    ('lc-native-cli.json', None, 'LC-NATIVE'),
    ('local-cli-extensions.json', None, 'LC-EXT'),
    ('wi-children-0.9.2.json', 'items', ''),
)


def load_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def digest(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def verified_json(path, expected_sha, require, error):
    payload = path.read_bytes()
    require(hashlib.sha256(payload).hexdigest() == expected_sha.lower(), error)
    return json.loads(payload.decode('utf-8-sig'))


def workspace_file(root, value):
    path = (root / value).resolve()
    if not path.is_relative_to(root.resolve()) or not path.is_file():
        return None
    return path


def inventory(root):
    result = {}
    for name, key, prefix in INVENTORIES:
        relative = f'docs/generated/{name}'
        rows = load_json(root / relative)
        for index, row in enumerate(rows[key] if key else rows, 1):
            item_id = row.get('id') or f'{prefix}-{index:03}'
            location = f"{row['source']}:{row['line']}" if 'source' in row else None
            result[item_id] = {
                'sourceFile': relative,
                'sourceIdentity': row.get('symbol', row.get('path', row.get('key'))),
                'commands': row.get('commands', [row['path']] if 'path' in row else []),
                'sourceLocation': location,
            }
    return result


def is_archived(row, require):
    if 'archivedReason' not in row:
        return False
    require(row['archivedReason'] in ARCHIVE_REASONS, 'invalid archive reason ' + row['id'])
    return True


def check_record_path(root, value):
    path = Path(value)
    return (bool(path.parts) and not path.anchor and '..' not in path.parts
            and (root / path).resolve().is_relative_to(root.resolve()))


def candidate_target(root, candidate, require):
    """Validate modern build receipts. Historical build entries cannot prove scenarios."""
    patch = workspace_file(root, candidate['patch'])
    require(patch is not None, 'missing candidate patch')
    if patch is not None:
        require(digest(patch) == candidate['patchSha256'].lower(), 'candidate patch hash changed ' + candidate['id'])
    archived = is_archived(candidate, require)
    if 'buildReceipt' not in candidate:
        require(not archived, 'archived candidate has no build receipt ' + candidate['id'])
        return None
    require(check_record_path(root, candidate['buildReceipt']), 'invalid candidate receipt path ' + candidate['id'])
    if archived:
        return None
    receipt = workspace_file(root, candidate['buildReceipt'])
    require(receipt is not None, 'missing candidate build receipt ' + candidate['id'])
    if receipt is None:
        return None
    build = verified_json(receipt, candidate['buildReceiptSha256'], require, 'candidate build receipt hash changed')
    binary = workspace_file(root, build['binaryPath'])
    require(binary is not None, 'missing candidate binary ' + candidate['id'])
    expected = candidate['binarySha256'].lower()
    if binary is not None:
        require(digest(binary) == expected, 'candidate binary changed')
    require(
        build.get('candidateBuilt') is True
        and build.get('id') == candidate['id']
        and build.get('binarySha256', '').lower() == expected
        and build.get('patchSha256', '').lower() == candidate['patchSha256'].lower(),
        'candidate build binding mismatch',
    )
    if 'patchChain' in candidate:
        require(build.get('patchChain') == candidate['patchChain']
                and build.get('baseCommit') == candidate['baseCommit'], 'candidate source chain mismatch')
    return {'kind': 'candidate', 'id': candidate['id'], 'sha256': expected}


def scenario_key(scenario):
    return json.dumps([scenario[k] for k in SCENARIO_FIELDS], sort_keys=True, ensure_ascii=False)


def check_execution_plan(root, policy, item_policy, fixed, require):
    reference = policy.get('scenarioPlan')
    if not reference:
        require(policy['policyVersion'] < 11, 'missing versioned execution plan')
        return
    path = workspace_file(root, reference['path'])
    require(path is not None, 'missing execution plan')
    if path is None:
        return
    plan = verified_json(path, reference['sha256'], require, 'execution plan changed without policy revision')
    require(plan['formatVersion'] == 1 and plan['kind'] == 'acceptance-execution-plan'
            and 'passed' not in plan, 'invalid execution plan format')
    for item in plan['inputs']:
        source = workspace_file(root, item['path'])
        require(source is not None and digest(source) == item['sha256'], 'execution plan input changed ' + item['path'])
    recipes = {row['id']: row for row in plan['recipes']}
    require(len(recipes) == len(plan['recipes']), 'duplicate execution recipe')
    for key, row in recipes.items():
        require(bool(row['gates']) and set(row['gates']) <= GATE_IDS and row['profile'] in plan['profiles']
                and row['state'] in plan['states'], 'invalid execution recipe scope ' + key)
        require(all(isinstance(row.get(field), str) and row[field].strip()
                    for field in ('title', 'sample', 'entry', 'steps', 'pass', 'negative')),
                'execution recipe is incomplete ' + key)
    gates = {row['id']: row['recipes'] for row in plan['gates']}
    require(gates.keys() == GATE_IDS and len(gates) == len(plan['gates']), 'execution plan parent coverage changed')
    for gate, assigned in gates.items():
        require(bool(assigned) and assigned == [key for key, row in recipes.items() if gate in row['gates']],
                'execution plan parent recipes changed ' + gate)
    entries = {row['id']: row for row in plan['entries']}
    require(entries.keys() == fixed.keys() and len(entries) == len(plan['entries']), 'execution plan item coverage changed')
    for key, row in entries.items():
        owner = row['owner']
        require(bool(row['recipes']) and owner in item_policy.get(key, {}).get('gateIds', [])
                and set(row['recipes']) <= set(gates.get(owner, [])), 'execution plan item ownership changed ' + key)
        require(all(row.get(field) == expected for field, expected in fixed.get(key, {}).items()),
                'execution plan item source changed ' + key)
    ui = load_json(root / 'docs/generated/wi-children-0.9.2.json')['uiCallbacks']
    callbacks = {row['id']: row for row in plan['uiReferences']}
    expected_callbacks = {f"{row['source']}:{row['line']}": row['text'] for row in ui}
    require(callbacks.keys() == expected_callbacks.keys() and len(callbacks) == len(plan['uiReferences']),
            'execution plan UI coverage changed')
    for key, row in callbacks.items():
        require(row['call'] == expected_callbacks.get(key) and 'P0-03.GUI' in row['recipes']
                and set(row['recipes']) <= recipes.keys() and set(row['directActionIds']) <= entries.keys(),
                'execution plan UI identity changed ' + key)


def evaluate(data, root=ROOT, policy=None):
    errors = []

    def require(ok, message):
        if not ok:
            errors.append(message)

    def indexed(rows, label):
        result = {row['id']: row for row in rows}
        require(len(result) == len(rows), 'duplicate ' + label)
        return result

    if policy is None:
        path = root / 'docs/acceptance/requirements.json'
        lock = load_json(root / 'docs/acceptance/policy.lock.json')
        policy = verified_json(path, lock['sha256'], require, 'requirements changed without policy revision')
        history = lock['history']
        require([row['version'] for row in history] == list(range(1, policy['policyVersion'] + 1))
                and all(row['change'].strip() for row in history)
                and policy['policyVersion'] == lock['policyVersion'], 'policy revision history mismatch')

    gates = indexed(data['gates'], 'gate')
    items = indexed(data['items'], 'item')
    evidence = indexed(data['evidence'], 'evidence')
    candidates = indexed(data.get('candidates', []), 'candidate')
    gate_policy = indexed(policy['gates'], 'gate requirement')
    item_policy = indexed(policy['items'], 'item requirement')
    fixed = inventory(root)
    require(gates.keys() == gate_policy.keys() == GATE_IDS, 'missing or unknown gate')
    require(items.keys() == item_policy.keys() == fixed.keys(), 'missing or unknown inventoried item')
    check_execution_plan(root, policy, item_policy, fixed, require)

    for item_id, item in items.items():
        requirement = item_policy.get(item_id, {})
        for key, expected in fixed.get(item_id, {}).items():
            require(item.get(key) == requirement.get(key) == expected, f'inventory {key} changed {item_id}')
        owners = item.get('gateIds', [])
        require(owners == requirement.get('gateIds') and all(owner in gates for owner in owners),
                'inventory ownership changed ' + item_id)
    for gate_id, gate in gates.items():
        children = gate_policy.get(gate_id, {}).get('requiredChildren', [])
        require(gate.get('requiredChildren') == children, 'required children changed ' + gate_id)
        require(set(children) == {k for k, item in item_policy.items() if gate_id in item['gateIds']},
                'policy children do not match ownership ' + gate_id)

    targets = {key: candidate_target(root, value, require) for key, value in candidates.items()}
    for candidate in candidates.values():
        if 'parentCandidate' in candidate:
            parent = candidates.get(candidate['parentCandidate'], {})
            require(candidate['patchChain'] == [parent.get('patchSha256'), candidate['patchSha256']],
                    'candidate parent patch binding mismatch')
    proofs = {}
    for evidence_id, evidence_row in evidence.items():
        proofs[evidence_id] = set()
        require(check_record_path(root, evidence_row['path']), 'invalid receipt path ' + evidence_id)
        require(evidence_row.get('artifact') in ('baseline', 'candidate'), 'invalid artifact identity ' + evidence_id)
        require(evidence_row.get('passed') is True, 'receipt does not report success ' + evidence_id)
        require(isinstance(evidence_row.get('sha256'), str) and len(evidence_row['sha256']) == 64
                and all(c in '0123456789abcdefABCDEF' for c in evidence_row['sha256']), 'invalid evidence hash ' + evidence_id)
        if is_archived(evidence_row, require):
            continue  # Historical reference only. Never load it into the proof set.
        path = workspace_file(root, evidence_row['path'])
        require(path is not None, 'missing or outside-workspace evidence ' + evidence_id)
        if path is None:
            continue
        body = verified_json(path, evidence_row['sha256'], require, 'evidence hash changed ' + evidence_id)
        require(body.get('passed') is True, 'receipt does not report success ' + evidence_id)
        artifact = evidence_row['artifact']
        for item in body.get('inputs', []):
            source = workspace_file(root, item['path'])
            require(source is not None and digest(source) == item['sha256'],
                    'scenario input hash changed ' + item['path'])
        if body.get('format') != 'scenario-receipt-v1':
            # Supplemental and legacy receipts cannot prove formal scenarios.
            continue
        for result in indexed(body['scenarios'], 'scenario receipt').values():
            target = result['target']
            require(target['kind'] == artifact, 'scenario artifact mismatch ' + result['id'])
            if artifact == 'candidate':
                require(targets.get(target.get('id')) == target, 'scenario candidate identity mismatch ' + result['id'])
            if target.get('id') == 'source-baseline':
                require(digest(root / 'baseline.lock.json') == target.get('sha256'),
                        'source baseline identity mismatch ' + result['id'])
            if result.get('passed') is True:
                proofs[evidence_id].add(scenario_key(result))

    coverage = {}
    for row_id, row in (items | gates).items():
        requirement = (item_policy | gate_policy).get(row_id, {})
        status = row.get('status', 'unaccepted')
        require(status in ('unaccepted', 'blocked', 'accepted'), 'invalid status ' + row_id)
        refs = row.get('evidence', [])
        require(all(ref in evidence for ref in refs), 'dangling evidence ' + row_id)
        scenarios = requirement.get('scenarios', [])
        indexed(scenarios, 'required scenario ' + row_id)
        definition = requirement.get('definition')
        require(definition in ('pending', 'complete'), 'invalid requirement definition ' + row_id)
        observed = set().union(*(proofs.get(ref, set()) for ref in refs))
        covered = sum(scenario_key(scenario) in observed for scenario in scenarios)
        coverage[row_id] = (covered, len(scenarios), definition)
        if status != 'accepted' and not row.get('environmentAccepted'):
            continue
        if row_id in items:
            require(row.get('implementation') == 'implemented', 'accepted item not implemented ' + row_id)
        else:
            require(all(items.get(child, {}).get('status') == 'accepted'
                        for child in requirement.get('requiredChildren', [])), 'parent accepted early ' + row_id)
        require(definition == 'complete' and bool(scenarios), 'requirement definition pending ' + row_id)
        require(covered == len(scenarios) and bool(refs), 'missing matching scenario ' + row_id)
        if row.get('artifact') == 'candidate':
            require(all(evidence.get(ref, {}).get('artifact') == 'candidate' for ref in refs),
                    'baseline evidence promoted to candidate ' + row_id)
    return errors, coverage


def validate(data, root=ROOT, policy=None):
    try:
        return evaluate(data, root, policy)[0]
    except (KeyError, ValueError, TypeError, AttributeError, OSError) as error:
        return [f'invalid acceptance data ({type(error).__name__})']


def release_ready(data, errors):
    return not errors and all(row.get('status') == 'accepted' for row in data['gates'] + data['items'])


def main():
    try:
        data = load_json(ROOT / 'docs/acceptance/register.json')
        errors, coverage = evaluate(data)
    except (KeyError, ValueError, TypeError, AttributeError, OSError) as error:
        print(f'invalid acceptance data ({type(error).__name__})')
        return 1
    if errors:
        print('\n'.join(errors))
        return 1
    accepted = sum(gate['status'] == 'accepted' for gate in data['gates'])
    release = release_ready(data, errors)
    if '--report' in sys.argv:
        implemented = sum(item['implementation'] == 'implemented' for item in data['items'])
        separate_cli = sum(item['implementation'] == 'unreviewed' and
                           item.get('entryReview', {}).get('kind') in ('cli-only', 'transport')
                           for item in data['items'])
        residual = sum(item['implementation'] == 'unreviewed' and 'residualReview' in item
                       for item in data['items'])
        unreviewed = sum(item['implementation'] == 'unreviewed' for item in data['items']) - separate_cli - residual
        gate_coverage = [coverage[gate['id']] for gate in data['gates']]
        scenario_passes = sum(passed for passed, _, _ in gate_coverage)
        scenario_total = sum(total for _, total, _ in gate_coverage)
        pending = sum(definition == 'pending' for _, _, definition in gate_coverage)
        lines = ['# 当前总体验收登记', '', f'{accepted}／22项整项门槛通过。',
                 f'已登记的父项场景覆盖为 {scenario_passes}／{scenario_total}，按父项分别计数。'
                 f'22 项父项中有 {pending} 项的完整定义待完成，分母仅覆盖已登记场景。',
                 f'登记条目中 {implemented} 项有已接入记录，{separate_cli} 项单列独立CLI或传输证据，'
                 f'{residual} 项已登记补充盘点或限定证据，{unreviewed} 项尚无以上登记。',
                 f"历史保留：{sum('archivedReason' in row for row in data['evidence'])} 份回执、"
                 f"{sum('archivedReason' in row for row in data.get('candidates', []))} 份候选构建记录；不计当前覆盖。"
                 ' [口径与恢复条件](README.md) · [复现与外部阻断](../PARITY-REPORT.md)', '']
        plan = load_json(ROOT / 'docs/acceptance/requirements.json').get('scenarioPlan')
        if plan:
            details = load_json(ROOT / plan['path'])
            lines += [f"已核对并编排{len(details['gates'])}个父项、{len(details['entries'])}条固定条目及"
                      f"{len(details['uiReferences'])}处UI引用，形成{len(details['recipes'])}个可执行子场景。"
                      '通过覆盖仅依据下表实际回执。[执行计划](SCENARIO-PLAN.md)', '']
        lines += ['| 门槛 | 状态 | 已登记场景覆盖 | 定义 | 证据 | 剩余工作 |', '| --- | --- | --- | --- | --- | --- |']
        archived_ids = {row['id'] for row in data['evidence'] if 'archivedReason' in row}
        for gate in data['gates']:
            passed, total, definition = coverage[gate['id']]
            refs = '、'.join(ref + ('（历史）' if ref in archived_ids else '')
                            for ref in gate['evidence']) or '待关联'
            covered = f'{passed}/{total}' if total else '未登记场景'
            lines.append(f"| {gate['id']} {gate['title']} | {gate['status']} | {covered} | {definition} | {refs} | {gate['gap']} |")
        lines += ['', '## 批次顺序', ''] + [f"{batch['order']+1}. {batch['goal']}" for batch in data['batches']]
        (ROOT / 'docs/acceptance/REPORT.md').write_text('\n'.join(lines)+'\n', encoding='utf-8')
    result = dict(registrationValid=True, items=len(data['items']), gates=len(data['gates']),
                  accepted=accepted, releaseAccepted=release)
    if '--release' in sys.argv and not release:
        result['openGates'] = [dict(id=row['id'], status=row['status'], gap=row['gap'])
                               for row in data['gates'] if row['status'] != 'accepted']
        result['openItems'] = sum(row.get('status') != 'accepted' for row in data['items'])
    print(json.dumps(result, ensure_ascii=True))
    return 0 if '--release' not in sys.argv or release else 2


if __name__ == '__main__':
    sys.exit(main())
