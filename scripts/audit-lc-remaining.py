"""Classify the 143 LC rows missing a located adapter call, retaining exact command identities."""
import hashlib
import json
import tomllib
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG = 'third-party/LovelyCarve/src-tauri/src/cli/commands.toml'
RUNTIME = 'artifacts/p0-02-lc-untraced-cli.json'

APP_PATHS = {
    'LC-004': ('evidence.addNative', 'p0-02-lc-core.json', '登记时读取镜像描述；独立重新查询语义待对照'),
    'LC-007': ('workspace.get', 'p0-02-lc-core.json', '列应用登记检材；与列会话内已加载检材分别核验'),
    'LC-033': ('searches.start', 'p0-02-lc-core.json', '应用提交异步搜索任务；固定同步入口参数待对照'),
    'LC-034': ('searches.page', 'p0-02-lc-core.json', '应用对持久搜索结果分页；原生游标及过滤矩阵待对照'),
    'LC-035': ('searches.history', 'search-0.10.0-verification.json', '应用保存和浏览搜索记录；原生历史来源待对照'),
    'LC-045': ('searches.locate', 'p0-02-lc-core.json', '应用从搜索结果定位；任意原生节点祖先链待对照'),
    'LC-051': ('files.richPrepare', 'rich-0.10.0-native.json', '应用预览租约和已核对字节流；原生媒体临时文件接口另验'),
    'LC-052': ('files.richRelease', 'rich-0.10.0-native.json', '应用租约释放和读取流清理；原生释放接口另验'),
    'LC-054': ('files.preview', 'p0-02-lc-core.json', '应用字节预览；原生文本解码、编码及错误差分待扩充'),
    'LC-055': ('files.preview', 'p0-02-lc-core.json', '应用返回节点及范围字节；原生熵及数据段字段无对应证据'),
    'LC-056': ('files.export', 'p0-02-lc-core.json', '应用异步导出及输出边界；原生直接导出已另测'),
    'LC-057': ('files.exportDirectory', 'directory-0.10.0-native.json', '应用目录任务的子项、冲突及字节核验；原生直接导出已另测'),
    'LC-063': ('files.hash', 'p0-02-lc-core.json', '应用异步文件SHA-256；原生多算法及坏区矩阵待对照'),
    'LC-086': ('files.richPrepare → ZIP预览', 'media-0.10.0-desktop.json', '应用解析器展示归档；原生ZIP结构契约另验'),
    'LC-087': ('files.richPrepare → ZIP成员预览', 'media-0.10.0-desktop.json', '应用处理成员读取及边界；原生ZIP成员契约另验'),
    'LC-100': ('bitlocker.unlock', 'bitlocker-0.10.0-4kn-fixed-vhdx.json', '应用异步解锁和视图切换；固定同步入口差分待补'),
    'LC-103': ('ios.unlock', 'lc-entry-ios-0.10.0.json', '应用异步解锁，另有同步兼容；其余备份和失败矩阵待补'),
    'LC-110': ('evidence.hash', 'logical-hash-0.10.0-native.json', '应用逻辑哈希与物理源哈希分开；同步RAW验证仅覆盖SHA-256'),
    'LC-142': ('workspace.get', 'case-0.10.0-desktop.json', '应用案件列表；独立原生案件登记簿另验'),
    'LC-149': ('workspace.get', 'case-0.10.0-native.json', '应用检材归属；原生台账枚举和失联检材另验'),
    'LC-NATIVE-024': ('searches.start → searches.page', 'p0-02-lc-core.json', '应用全局内容搜索；原生按路径快速搜索参数另验'),
}

PREREQUISITES = {
    'images': '按命令验证镜像读取模式、格式、身份、故障与输出边界',
    'files': '按命令准备文件系统或解析器夹具，核对字段、错误及限制',
    'raid': '多成员只读合成集，核对顺序、缺盘、布局和独立重建字节',
    'disks': '专用Windows主机的授权设备及普通／管理员权限矩阵',
    'carve': '已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节',
    'indexes': '独立案件索引与实时文件系统对照，覆盖不完整和失效',
    'searches': '已知命中、空命中、历史归属及取消，核对搜索源和输出',
    'timeline': '已知事件及原时间夹具，核对建表、聚合、分页与导出',
    'mounts': '隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载',
    'bitlocker': '自有加密镜像及密钥夹具，核对只读、错误凭据与完整明文',
    'encrypted-volumes': '授权加密卷及正负凭据，核对来源视图和解锁边界',
    'filevault': '已知FileVault布局与独立明文对照',
    'ios-backups': '已知备份清单及加密样本，核对口令、文件关联及损坏边界',
    'shadow-copies': '保存的含卷影镜像，核对枚举、时点与读取来源',
    'plugins': '固定插件包、离线隔离宿主和合成案件台账，核对执行与错误',
    'analysis': '固定插件的已知分析记录，核对运行归属、分页及原字段',
    'system': '隔离目录或专用主机，核对本机路径与模块错误边界',
    'cases': '独立原生台账和进程锁，核对登记、所有权、锁拒绝及持久化',
    'tools': '命令定义完整差分和实际宿主调用',
    'shell': '隔离交互终端及命令错误、退出释放',
    'cli': '命令索引的全量检索、排序及空结果矩阵',
    'docs': '全部内置页面、章节选择和缺失查询',
    'sessions': '隔离的会话注册目录、命名进程、冲突及异常退出',
    'context': '隔离上下文及进程，核对检材与路径解析、状态持久化',
    'timezones': '已知时区及DST样本，核对覆盖、回退和原时间不变',
    'tasks': '隔离任务，核对真实终态、超时及取消传播',
}

SPECIFIC = {
    'files usn-journal': '含已知记录的保存NTFS日志，核对记录、分页和损坏语义',
    'files ext4-journal': '含已知事务的只读ext4样本，核对块、顺序和截断',
    'files streams': '带已知命名数据流的NTFS样本，核对流名、范围和导出字节',
    'files ocr': '固定模型和已知文档，核对模型缺失、多语种及识别差异',
    'files qr-codes': '已知二维码及损坏图像，核对解码和空结果',
    'files docker': '本地离线容器归档和缺层夹具，核对重建、来源和失败',
    'images digests': '独立案件台账和已知文件摘要，核对保存、读取与重开',
    'images tags': '独立案件台账，核对标签增改、锁拒绝与重开',
    'images file-types': '已知文件类型台账，核对持久化、锁拒绝与重开',
    'bitlocker vmks': '自有内存夹具及VMK正确性对照，不扫描本机内存',
}


def load(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8-sig'))


def sha(path):
    with (ROOT / path).open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def main():
    if not __debug__:
        raise SystemExit('LC residual audit requires Python assertions')
    mapping = load('artifacts/p0-02-lc-mapping.json')
    candidates = [row for row in mapping['entries'] if not row['sourceReferences'] and not row.get('entryReview')]
    assert len(candidates) == 143
    catalog = {row['path']: row for row in tomllib.loads((ROOT / CATALOG).read_text(encoding='utf-8'))['command']}
    runtime = load(RUNTIME)
    assert runtime['passed'] is True and runtime['sourceUnchanged'] is True
    assert all(sha(item['path']) == item['sha256'] for item in runtime['inputs'])
    checked = {result['command']: result for result in runtime['results']}
    assert len(checked) == len(runtime['results'])
    assert Counter(row['outcome'] for row in checked.values()) == {'matched': 25, 'rejected': 1}
    assert set(checked) <= {command for row in candidates for command in row['commands']}
    application = 'packages/application/src/index.ts'
    application_source = (ROOT / application).read_text(encoding='utf-8')
    inputs = {CATALOG, RUNTIME, 'scripts/audit-lc-remaining.py', 'baseline.lock.json', application,
              'apps/desktop/src/features/EvidenceBrowser.vue', 'apps/desktop/src/features/RichPreview.vue',
              'apps/desktop/src/features/SearchPanel.vue', 'docs/generated/capabilities.json',
              'docs/generated/lc-native-cli.json'}
    inputs.update(item['path'] for item in runtime['inputs'])
    rows = []
    for source in candidates:
        commands = source['commands']
        identifier = source['id']
        family = commands[0].split()[0]
        prerequisites = next((value for prefix, value in SPECIFIC.items()
                              if commands[0].startswith(prefix + ' ')), PREREQUISITES[family])
        row = dict(id=identifier, commands=commands, upstream=source['upstream'],
                   scope='独立CLI口径' if source['mapping'] == 'native-cli' else '注册入口口径',
                   category=family, remaining=prerequisites,
                   argumentNames={command: list(dict.fromkeys(catalog[command].get('args', []) +
                                                               list(catalog[command].get('params', {}))))
                                  for command in commands})
        observed = [checked[command] for command in commands if command in checked]
        if observed:
            row['nativeResult'] = observed
        if source.get('replacementReview'):
            row['previousReplacement'] = source['replacementReview']['command']
            inputs.add('artifacts/p0-02-lc-superseded.json')
        if identifier in APP_PATHS:
            operation, filename, detail = APP_PATHS[identifier]
            assert f"case '{operation.split(' → ')[0]}':" in application_source, identifier
            path = f'artifacts/{filename}'
            assert load(path)['passed'] is True, identifier
            row['applicationAlternative'] = dict(operation=operation, receipt=filename, scope=detail)
            inputs.add(path)
        rows.append(row)
    assert APP_PATHS.keys() <= {row['id'] for row in rows}
    hashes = [dict(path=path, sha256=sha(path)) for path in sorted(inputs)]
    sample = hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()
    counts = dict(reviewed=len(rows), nativeMatched=25, nativeNegativeOnly=1,
                  alternatives=len(APP_PATHS), previousReplacements=sum('previousReplacement' in row for row in rows),
                  withoutExecutionOrAlternative=sum(not any(key in row for key in
                      ('nativeResult', 'previousReplacement', 'applicationAlternative')) for row in rows))
    report = dict(format='scenario-receipt-v1', kind='lc-residual-entry-audit', passed=True,
                  inputs=hashes, counts=counts, entries=rows, scenarios=[dict(
                      id='P0-02-LC-RESIDUAL-AUDIT', sampleSha256=sample, passed=True,
                      environment={'mode': 'fixed-catalog-residual-review'},
                      target={'kind': 'baseline', 'id': 'source-baseline', 'sha256': sha('baseline.lock.json')})])
    (ROOT / 'artifacts/p0-02-lc-residual-audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    lines = ['# LovelyCarve 剩余143行复核', '',
             '固定目录及原生符号逐行核对。应用替代流程保留与原入口的差异，固定CLI实测单列。',
             f"25条合成差分通过，1条仅证实拒绝；21行关联应用替代流程，{counts['previousReplacements']}行关联上一批替代CLI证据，"
             f"{counts['withoutExecutionOrAlternative']}行当前只有盘点与验证前提。各类证据存在交叉。", '',
             '| ID | CLI | 固定CLI实测 | 既有替代流程及证据 | 待补场景 |',
             '| --- | --- | --- | --- | --- |']
    for row in rows:
        alternative = row.get('applicationAlternative')
        previous = row.get('previousReplacement')
        route = f"{alternative['operation']}，{alternative['scope']}（{alternative['receipt']}）" if alternative else '待定位'
        if previous:
            route = f'固定替代CLI `{previous}`（上一批限定验证）'
        observed = '、'.join(entry['scope'] for entry in row.get('nativeResult', [])) or '待实测'
        values = (row['id'], '／'.join(row['commands']), observed, route, row['remaining'])
        lines.append('| ' + ' | '.join(values) + ' |')
    (ROOT / 'docs/acceptance/LC-RESIDUAL-0.10.0.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(json.dumps(counts))


if __name__ == '__main__':
    main()
