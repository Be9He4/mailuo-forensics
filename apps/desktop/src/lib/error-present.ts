const reasons = {
  CASE_NOT_OPEN: ['案件尚未打开', '如果工作区案件已打开，请为当前检材打开原生派生案件。'],
  CASE_LOCKED: ['案件已锁定', '请在案件概览中解锁对应的案件后重试。'],
  CASE_BUSY: ['案件正在处理其他任务', '请等待当前任务结束后重试。'],
  PATH_OUTSIDE_WORKSPACE: ['路径超出工作区', '请输入工作区相对路径；不跟随符号链接。'],
  PATH_NOT_FOUND: ['路径不存在', '请核对工作区目录后重试。'],
  PATH_PERMISSION: ['路径访问被拒绝', '请核对工作区目录和文件权限。'],
  REVEAL_UNSUPPORTED: ['当前环境不支持定位', '可复制工作区路径，在系统文件管理器中打开。'],
  CASE_REGISTRY_UNSUPPORTED: [
    '当前平台不能读取工作区的原生登记簿',
    '请在已验证的 Linux 环境打开。',
  ],
  CASE_EVIDENCE_OFFLINE: ['原生检材未加载', '固定引擎不允许使用离线台账路径代替会话检材。'],
  SOURCE_CHANGED: ['检材来源已变化', '请核对登记的检材路径及来源，确认后再重新打开。'],
} as const;

export function presentError(cause: unknown) {
  const raw = cause instanceof Error ? cause.message : String(cause);
  const code =
    /^(?:Error:\s*)?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?=\s*[·:]|\s*$)/.exec(raw)?.[1] ?? null;
  const reason =
    code && Object.hasOwn(reasons, code) ? reasons[code as keyof typeof reasons] : null;
  return {
    code,
    title: reason?.[0] ?? '操作失败',
    detail: reason?.[1] ?? '',
    raw,
  };
}

import type { SqliteFailure } from '../../../../packages/contracts/src/sqlite-preview';

const sqliteReasons = {
  'key-required': ['未能解锁 SQLCipher 数据库', '请提供密钥，或核对密钥与兼容参数后重试。'],
  'format-unrecognized': [
    '无法确认 SQLite 格式',
    '请核对文件格式或来源，确认选中的是完整的 SQLite 数据库。',
  ],
  'read-failed': ['未能读取 SQLite', '请核对文件格式或来源；展开技术详情查看读取失败的原因。'],
} as const satisfies Record<SqliteFailure, readonly [string, string]>;

export function presentSqliteError(cause: unknown, failure?: SqliteFailure) {
  const [title, detail] = sqliteReasons[failure ?? 'read-failed'];
  return { ...presentError(cause), title, detail };
}
