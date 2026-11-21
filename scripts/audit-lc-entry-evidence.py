"""Bind the 22 previously untraced LC rows to narrowly scoped verification receipts."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / 'artifacts'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(name):
    return json.loads((ARTIFACTS / name).read_text(encoding='utf-8-sig'))


def main():
    if not __debug__:
        raise SystemExit('Entry evidence audit requires Python assertions')
    mapping = load('p0-02-lc-mapping.json')
    indexed = {row['id']: row for row in mapping['entries']}
    protocol_name = 'p0-02-lc-protocol.json'
    protocol = load(protocol_name)
    assert protocol['schema']['commands'] == 181 and protocol['schema']['ipcAndTargetsVerified']
    assert len(protocol['complete']['shells']) == 4 and protocol['complete']['prefixVerified']
    assert all(protocol['session'][key] for key in ['retainedCase', 'lockRoundTrip', 'eofReleasedCase', 'errorThenSuccess'])
    assert not indexed['LC-NATIVE-001']['sourceReferences']
    assert not indexed['LC-NATIVE-002']['sourceReferences']
    assert indexed['LC-NATIVE-004']['sourceReferences']
    for item in protocol['inputs']:
        assert sha(ROOT / item['path']) == item['sha256']

    case = 'case-0.10.0-native.json'
    case_ui = 'case-0.10.0-desktop.json'
    search = 'search-0.10.0-index-cancel-regression.json'
    bcp = 'bcp-0.10.0-native.json'
    sqlite = 'sqlite-0.10.0-native.json'
    deleted = 'sqlite-0.10.0-recovery-native.json'
    realm = 'realm-0.10.0-native.json'
    csv = 'csv-0.10.0-native.json'
    bitlocker = 'bitlocker-0.10.0-4kn-fixed-vhdx.json'
    bitlocker_history = 'bitlocker-0.6.3-4kn-matrix.json'
    ios_log = ARTIFACTS / 'lc-entry-ios-0.10.0.log'
    ios = 'lc-entry-ios-0.10.0.json'
    ios_body = json.loads(next(line for line in reversed(ios_log.read_text(encoding='utf-8-sig').splitlines())
                               if line.startswith('{')))
    assert ios_body['passed'] and any('streaming-encrypted' in value for value in ios_body['checks'])
    (ARTIFACTS / ios).write_text(json.dumps(ios_body, indent=2), encoding='utf-8')
    assert 'native lock persisted and independently queried' in load(case)['checks']
    assert load(case_ui)['closeRetrySucceeded'] and load(case_ui)['nativeLockRoundTrip']
    assert any('running and immediate cancellation acknowledged' in check for check in load(search)['checks'])
    assert any('two-volume FAT12 filename pagination' in check for check in load(search)['checks'])
    assert load(bcp)['nativeCatalogEqualsApplication'] and load(bcp)['mainRows'] == 205
    assert load(bcp)['cursorCaseTableAndGenerationBound'] and load(bcp)['gbkRows'] == 105
    assert load(sqlite)['walRead'] and load(sqlite)['boundedPages'] and load(sqlite)['invalidSortRejected']
    assert load(deleted)['knownRecoveredUnique'] == 134 and load(deleted)['knownDeletedRows'] == 140
    assert len(load(realm)['results']) == 3 and load(realm)['syntheticUnsupportedAndCorruptRejected']
    assert load(csv)['knownEmptyQuotedLimitationReproduced'] and load(csv)['ownershipAndCloseRejected']
    assert any('complete NTFS plaintext' in value for value in load(bitlocker)['checks'])
    assert load(bitlocker_history)['combinations'] == 9

    rows = []

    def add(identifier, command, route, evidence, observed, gap, kind='application'):
        entry = indexed[identifier]
        assert entry['commands'] == [command]
        if kind == 'application':
            assert entry['sourceReferences'] and not entry['observedCommands']
        rows.append(dict(id=identifier, command=command, route=route, kind=kind, receipts=evidence,
                         verifiedScope=observed, remaining=gap))

    add('LC-001', 'bcp tables list', 'bcp.catalog', [bcp], '索引／无索引目录、文件及字段原文、精确计数', '其他BCP变体和来源')
    add('LC-002', 'bcp rows list', 'bcp.rows', [bcp], 'UTF-8／GBK、100／100／5跨文件页、游标归属和源变化', '其他编码、超大页及完整变体')
    add('LC-028', 'indexes files list', 'searches.page（文件名模式）', [search], 'nameContains、分页偏移、双卷及定位', 'CLI其他过滤字段和百万级索引')
    add('LC-079', 'files sqlite get', 'files.sqliteSchema', [sqlite], 'WAL、表和视图结构及来源', '虚表、大库及其余加密配置')
    add('LC-080', 'files sqlite deleted-records list', 'files.sqliteRecovery', [deleted], '140个已知删除标记识别134个，候选来源及损坏拒绝', '余下标记和完整恢复变体')
    add('LC-081', 'files sqlite rows list', 'files.sqliteRows', [sqlite], '有界分页、精确整数、降序和无效排序拒绝', '更多类型、密钥及复杂数据库')
    add('LC-082', 'files realm get', 'files.realmSchema', [realm], '三份固定样本结构、类型及错误，损坏和不支持明确返回', '独立Realm解析器及其他版本')
    add('LC-083', 'files realm rows list', 'files.realmRows', [realm], '固定样本分页、类型及精确原时间的传输差分', '独立行内容对照和其他版本')
    add('LC-088', 'files csv get', 'files.csv', [csv], '分隔符、文本值、行及字节截断、已知空引号限制', '其他编码及更大资源场景')
    add('LC-098', 'bitlocker get', 'bitlocker.status', [bitlocker], '合成4Kn固定VHDX状态及释放后重新锁定', '真实Windows创建的4Kn及其他凭据')
    add('LC-099', 'bitlocker metadata get', 'bitlocker.status', [bitlocker, bitlocker_history], '当前固定VHDX状态链调用及既有算法矩阵', '其余元数据变体及真实Windows样本')
    add('LC-132', 'tasks cancel', 'tasks.cancel', [search, 'p0-02-lc-automatic-index-cancel.json'], '立即和运行中搜索取消，真实自动索引取消后的恢复', '其他任务族与环境')
    add('LC-139', 'cases open', 'cases.nativeOpen／恢复派生会话', [case, case_ui, protocol_name], '重开派生身份与真实CLI同目录恢复', '跨环境及原生案件所有场景')
    add('LC-140', 'cases close', 'cases.close', [case, case_ui, protocol_name], '关闭释放、并发隔离、重复关闭及失败后重试', '其他环境的资源释放')
    add('LC-141', 'cases get', 'cases.runtime', [case, protocol_name], '已加载身份和原生锁状态，关闭后查询为空', '其他案件元数据变体')
    add('LC-144', 'cases lock', 'cases.nativeLock(true)', [case, case_ui, protocol_name], '逐检材锁状态持久化、拒绝重建及界面回读', '其他系统和锁操作矩阵')
    add('LC-145', 'cases unlock', 'cases.nativeLock(false)', [case, case_ui, protocol_name], '锁解除及同一派生案件身份', '其他系统和锁操作矩阵')
    add('LC-NATIVE-001', 'schema', '独立CLI命令发现', [protocol_name], '181命令、IPC映射、路径参数和不存在命令', '字段组合的完整差分', 'cli-only')
    add('LC-NATIVE-002', 'complete', '独立CLI补全输出', [protocol_name], '四种Shell脚本文本、候选前缀和未知Shell拒绝', '各Shell加载后的交互验收', 'cli-only')
    add('LC-NATIVE-004', 'session', '适配器JSONL进程', [protocol_name], '请求ID关联、错误后可继续、保留案件和EOF释放', '并发档位、事件流和命名常驻会话', 'transport')
    add('LC-EXT-002', 'ios-backups jobs create', 'ios.unlock', [ios, 'ios-0.7.3-desktop.json'], '三类加密合成备份、错误密码、解锁、范围及旧视图隔离', '真实备份及其余iOS版本')
    add('LC-EXT-006', 'bitlocker jobs create', 'bitlocker.unlock', [bitlocker, bitlocker_history], '当前固定VHDX分区解锁和独立完整NTFS明文，关联既有九组合', '真实Windows创建的4Kn、其余容器及凭据')

    expected = {row['id'] for row in mapping['entries'] if row['sourceReferences'] and not row['observedCommands']}
    expected.update(('LC-NATIVE-001', 'LC-NATIVE-002'))
    assert len(rows) == len(expected) == 22 and {row['id'] for row in rows} == expected
    filenames = sorted({name for row in rows for name in row['receipts']})
    for name in filenames:
        assert load(name)['passed'] is True, name
    inputs = {f'artifacts/{name}' for name in filenames}
    inputs.add('artifacts/lc-entry-ios-0.10.0.log')
    inputs.update(item['path'] for item in protocol['inputs'])
    inputs.update(location.rsplit(':', 1)[0] for row in rows for refs in indexed[row['id']]['sourceReferences'].values()
                  for location in refs)
    inputs.update(('docs/generated/capabilities.json', 'docs/generated/lc-native-cli.json', 'docs/generated/local-cli-extensions.json'))
    hashes = [dict(path=path, sha256=sha(ROOT / path)) for path in sorted(inputs)]
    scenario = dict(id='P0-02-LC-ENTRY-EVIDENCE',
                    sampleSha256=hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest(),
                    environment={'mode': 'scoped-entry-evidence-review'},
                    target={'kind': 'baseline', 'id': 'source-baseline', 'sha256': sha(ROOT / 'baseline.lock.json')}, passed=True)
    result = dict(format='scenario-receipt-v1', passed=True, kind='lc-entry-evidence-review',
                  scenarios=[scenario], inputs=hashes, entries=rows, receiptCount=len(filenames))
    (ARTIFACTS / 'p0-02-lc-entry-evidence.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    lines = ['# LovelyCarve 22行逐入口证据', '',
             '关联14份回执，覆盖19行应用调用、1行JSONL传输和2行独立CLI辅助命令。',
             '旧引用扫描将`schema`和`complete`的业务字面量计作命令调用，修正后187行中42行有静态引用，另有143行待定位应用入口或替代流程。',
             'iOS及合成4Kn固定VHDX在当前固定CLI复测。其余场景按表关联既有回执，既有九组合BitLocker结果保留其原二进制身份。', '',
             '| ID | CLI | 应用路径或协议 | 限定证据 | 回执 | 剩余场景 |', '| --- | --- | --- | --- | --- | --- |']
    for row in rows:
        values = (row['id'], row['command'], row['route'], row['verifiedScope'], '、'.join(row['receipts']), row['remaining'])
        lines.append('| ' + ' | '.join(values) + ' |')
    (ROOT / 'docs/acceptance/LC-ENTRY-EVIDENCE-0.10.0.md').write_text('\n'.join(lines)+'\n', encoding='utf-8')
    print(json.dumps(dict(passed=True, reviewed=len(rows), receipts=len(filenames))))


if __name__ == '__main__':
    main()
