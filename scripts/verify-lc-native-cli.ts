/** Run the fixed Linux CLI, not a protocol peer, against a disposable folder evidence source. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nativeCommands from '../docs/generated/lc-native-cli.json';

const repo = fileURLToPath(new URL('../', import.meta.url));
const binary = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli';
assert.equal(process.platform, 'linux');
mkdirSync(join(repo, '.work'), { recursive: true });
// Keep the runtime/linker path independent of the caller's selected engine.
const root = mkdtempSync(join(realpathSync(join(repo, '.work')), 'lc-native-cli-'));
const work = join(root, 'state');
const source = join(root, 'evidence');
const name = 'lc-native-contract';
const env = {
  PATH: '/usr/bin:/bin',
  LANG: 'C.UTF-8',
  TZ: 'UTC',
  HOME: work,
  TMPDIR: work,
  XDG_DATA_HOME: join(work, 'data'),
  XDG_CONFIG_HOME: join(work, 'config'),
  XDG_CACHE_HOME: join(work, 'cache'),
  XDG_STATE_HOME: join(work, 'xdg-state'),
  XDG_RUNTIME_DIR: join(work, 'runtime'),
  LOVELYCARVE_SESSION_DIR: join(work, 'sessions'),
  LOVELYCARVE_CLI_DATA_HOME: join(work, 'data'),
  LD_LIBRARY_PATH: join(repo, 'engines/runtime/linux-x64'),
};

const trace: { args: string[]; exit: number | null; input?: string }[] = [];
const results = new Map<string, string>();
function run(args: string[], input = '') {
  const p = spawnSync(join(repo, binary), args, {
    cwd: work,
    env,
    input,
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  trace.push({ args, exit: p.status, ...(input ? { input } : {}) });
  if (p.error) throw p.error;
  return { ...p, diagnostics: p.stderr.toString('utf8') };
}
function ok(args: string[], input?: string) {
  const r = run(args, input);
  assert.equal(r.status, 0, `${args.join(' ')}: ${r.diagnostics}`);
  return r.stdout;
}
function rejected(args: string[], diagnostic: RegExp) {
  const r = run(args);
  assert.equal(r.status, 1, args.join(' '));
  assert.equal(r.stdout.length, 0);
  assert.match(r.diagnostics, diagnostic);
}
// Dynamic wire values are narrowed by command-specific assertions below.
function json(args: string[]): any {
  return JSON.parse(ok(args).toString('utf8'));
}
const resident = (...args: string[]) => ['--session', name, ...args];
const get = (...args: string[]) => json(resident(...args));
function pass(command: string, scope: string) {
  assert(!results.has(command), command);
  results.set(command, scope);
}
const absent = 'zzzwggqxy123';
const needle = 'LC_NATIVE_NEEDLE';
const alpha = Buffer.from(`\0${needle}\n`);
const other = Buffer.from(needle);
const files = [
  { path: join(source, 'nested/alpha.txt'), bytes: alpha },
  { path: join(source, 'other.txt'), bytes: other },
];
let closeNeeded = false;
let version = '';
try {
  mkdirSync(work);
  mkdirSync(env.XDG_RUNTIME_DIR, { mode: 0o700 });
  mkdirSync(join(source, 'nested'), { recursive: true });
  for (const { path, bytes } of files) writeFileSync(path, bytes, { mode: 0o444 });
  chmodSync(join(source, 'nested'), 0o555);
  chmodSync(source, 0o555);
  const mtime = files.map(({ path }) => statSync(path, { bigint: true }).mtimeNs);
  version = ok(['--version']).toString().trim();
  assert.equal(version, '1.2.0');

  const catalog = json(['schema', '--list']) as { command: string; operationId: string }[];
  const names = new Set(catalog.map(({ command }) => command));
  assert.equal(catalog.length, 181);
  assert.equal(names.size, catalog.length);
  for (const { path } of nativeCommands) assert(names.has(`lovelycarve-cli ${path}`), path);
  const schema = json(['schema', 'files', 'read']);
  assert.deepEqual(
    [schema.operationId, schema.output, schema.pathResolvesTo, schema.targetAlternatives],
    ['files.read', 'bytes', 'nodeId', ['path', 'nodeId']],
  );
  rejected(['schema', 'no-such-command'], /未知命令|找不到/);
  pass('schema', '181 个唯一条目，含 27 个独立命令；核对 files read 请求与字节输出，未知命令拒绝');

  for (const shell of ['bash', 'zsh', 'fish', 'powershell']) {
    assert.match(ok(['complete', shell]).toString(), /complete --/);
  }
  const completions = ok(['complete', '--', 'files', 're']).toString().trimEnd().split('\n');
  assert.deepEqual(
    completions.map((line) => line.split('\t')[0]),
    ['read', 'realm'],
  );
  pass('complete', '四种 shell 的补全脚本生成及 re 候选；未安装或执行 profile');

  const tools = json(['tools']);
  assert.equal(tools.version, '2.0');
  assert.deepEqual(
    tools.tools.map((tool: any) => tool.name).sort(),
    [...names].map((command) => command.replace(/[ -]+/g, '_')).sort(),
  );
  for (const tool of tools.tools) {
    assert(tool.description);
    const { type, required, properties, additionalProperties } = tool.inputSchema;
    assert.equal(type, 'object');
    assert.equal(additionalProperties, false);
    assert(
      required.every((key: string) => Object.hasOwn(properties, key)),
      tool.name,
    );
  }
  const readTool = tools.tools.find((tool: any) => tool.name === 'lovelycarve_cli_files_read');
  assert.deepEqual(
    readTool.inputSchema.oneOf,
    schema.targetAlternatives.map((key: string) => ({ required: [key] })),
  );
  assert.equal(readTool.inputSchema.properties.offset.type, 'number');
  const stringsTool = tools.tools.find(
    (tool: any) => tool.name === 'lovelycarve_cli_files_strings_list',
  );
  assert.deepEqual(stringsTool.inputSchema.properties.encoding.enum, [
    'ascii',
    'utf-8',
    'utf-16le',
    'utf-16be',
  ]);
  pass('tools', '181 个 MCP 定义与 schema 目录对照；核对必填、互选、类型及枚举；未接入 MCP 宿主');

  const requests = [
    { id: 'before', command: 'context get', args: {} },
    { id: 'bad', command: 'no such command', args: {} },
    { id: 'after', command: 'system get', args: {} },
  ];
  const wire = run(
    ['session', '--jobs', '1'],
    requests.map((r) => JSON.stringify(r)).join('\n') + '\n',
  );
  assert.equal(wire.status, 1, wire.diagnostics);
  const replies = wire.stdout
    .toString()
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    replies.map((reply) => reply.id),
    requests.map(({ id }) => id),
  );
  assert.equal(replies[0].result.image, null);
  assert.equal(replies[1].error.code, 'invalidInput');
  const system = json(['system', 'get']);
  assert.deepEqual(replies[2].result, system);
  pass('session', '真实 JSONL 帧 ID、非法命令及后续命令可用、EOF 与退出码');

  const shell = ok(['shell'], 'pwd\nexit\n').toString().trim();
  assert.equal(shell, replies[0].result.dir);
  pass('shell', '独立 shell 的非 TTY pwd/exit 与 JSONL 初始目录一致；交互编辑未测');

  const commands = json(['cli', 'search', 'files read']);
  assert.equal(commands[0].command, 'lovelycarve-cli files read');
  assert(commands.length <= 5);
  assert(commands.every((hit: any) => names.has(hit.command) && hit.summary));
  assert.deepEqual(json(['cli', 'search', absent]), []);
  pass('cli search', '文件读取入口首位、候选来自固定目录、无匹配为空');

  const docs = json(['docs', 'list']) as { page: string; title: string }[];
  const pages = new Map(docs.map(({ page, title }) => [page, title]));
  assert.equal(pages.size, docs.length);
  assert.equal(pages.get('CLI.md'), 'LovelyCarve CLI');
  assert(docs.every(({ page, title }) => page.endsWith('.md') && title.length > 0));
  pass('docs list', '内置页面路径唯一，含 CLI 手册');

  const hits = json(['docs', 'search', '输出与退出码']);
  assert(hits.length <= 5 && hits.every(({ page }: any) => pages.has(page)));
  const hit = hits.find(
    ({ page, section }: any) => page === 'CLI.md' && section === '输出与退出码',
  );
  assert(hit?.description);
  assert.deepEqual(json(['docs', 'search', absent]), []);
  pass('docs search', '章节命中关联目录页面，无匹配为空');

  const full = ok(['docs', 'get', hit.page]).toString();
  const section = ok(['docs', 'get', hit.page, '--section', hit.section]).toString();
  assert.match(section, /^## 输出与退出码\r?\n/);
  assert(full.includes(section.trimEnd()));
  assert(section.length < full.length);
  rejected(['docs', 'get', 'absent.md'], /没有文档页面 absent\.md/);
  pass('docs get', 'Markdown 整页与命中章节对照、未知页面拒绝');

  const emptyRegistry = { sessions: [], total: 0 };
  assert.deepEqual(json(['sessions', 'list']), emptyRegistry);
  rejected(['sessions', 'get', name], /未启动/);
  rejected(['sessions', 'open', '../invalid'], /会话名/);
  closeNeeded = true;
  const opened = json(['sessions', 'open', name]);
  assert.equal(opened.name, name);
  assert.equal(opened.running, true);
  assert.equal(opened.workingDirectory, work);
  assert(Number.isInteger(opened.pid) && opened.pid > 0);
  assert.deepEqual(json(['sessions', 'open', name]), opened);
  const serveArgv = readFileSync(`/proc/${opened.pid}/cmdline`, 'utf8').split('\0');
  assert.deepEqual(serveArgv.slice(-4), ['sessions', 'serve', name, '']);
  pass('sessions open', '真实后台会话、非法名称拒绝、重复打开复用 PID');

  rejected(resident('files', 'search', needle), /未指定检材/);
  const used = get('context', 'use', source);
  assert.equal(used.image.path, source);
  assert.equal(used.image.sourceFormat, 'folder');
  assert.equal(get('context', 'use', used.image.id).image.id, used.image.id);
  assert.equal(get('images', 'list').length, 1);
  pass('context use', '路径加载只读目录；用已加载 ID 切换而不重复登记');
  rejected(resident('files', 'search', needle), /案件/);
  // Reopen the source with the case active so its automatic volume index is case-owned.
  ok(resident('images', 'close', used.image.id));
  const openedCase = get('cases', 'create', join(work, 'case'), '--name', 'SYNTHETIC LC NATIVE');
  const active = get('context', 'use', source);
  assert.equal(active.case.id, openedCase.id);
  assert.equal(ok(resident('tasks', 'wait')).length, 0);
  const indexes = get('indexes', 'list');
  assert(
    indexes.some(
      (row: any) =>
        row.imageId === active.image.id &&
        row.volumeKey === 'root' &&
        row.indexed &&
        row.entryCount === 4 &&
        !row.truncated,
    ),
    JSON.stringify(indexes),
  );
  pass('tasks wait', '等待自动索引后核对同检材卷的成功发布；wait 自身不返回任务结果');

  const dir = '/evidence/nested';
  const context = get('context', 'set', '--dir', dir);
  assert.equal(context.dir, dir);
  assert(context.nodeId);
  rejected(resident('context', 'set', '--dir', '/missing'), /找不到路径/);
  assert.deepEqual(get('context', 'get'), context);
  assert.equal(context.image.id, active.image.id);
  pass('context set', '进入镜像内子目录；错误路径不改变上下文');
  pass('context get', '跨独立进程读取相同案件、检材及目录节点');

  const current = json(['sessions', 'get', name]);
  assert.equal(current.pid, opened.pid);
  assert.equal(current.context.dir, dir);
  assert.equal(current.context.image.id, active.image.id);
  assert.deepEqual(json(['sessions', 'list']), { sessions: [current], total: 1 });
  pass('sessions get', '命名会话状态与实际检材及当前目录一致，缺失会话拒绝');
  pass('sessions list', '隔离登记簿从空到单会话，并与 get 回包一致');
  assert.equal(ok(['sessions', 'attach', name], 'pwd\nexit\n').toString().trim(), dir);
  assert.equal(json(['sessions', 'get', name]).pid, opened.pid);
  pass('sessions attach', '非 TTY 接入并读到常驻目录；退出接入不关闭服务');

  const tree = get('files', 'tree', 'list', '--path', '/evidence', '--depth', '4');
  assert.deepEqual(tree.items.map((item: any) => item.path).sort(), [
    '/evidence/nested',
    '/evidence/nested/alpha.txt',
    '/evidence/other.txt',
  ]);
  assert.equal(tree.truncated, false);
  const shortTree = get(
    'files',
    'tree',
    'list',
    '--path',
    '/evidence',
    '--depth',
    '4',
    '--limit',
    '1',
  );
  assert.equal(shortTree.items.length, 1);
  assert.equal(shortTree.truncated, true);
  const file = get('files', 'get', 'alpha.txt');
  const row = tree.items.find((item: any) => item.path === `${dir}/alpha.txt`);
  assert.deepEqual(
    [file.nodeId, file.parentId, file.size],
    [row.node.id, context.nodeId, alpha.length],
  );
  rejected(resident('files', 'get', 'missing.txt'), /找不到路径/);
  pass('files tree list', '真实目录路径和节点与合成树、files get 对照；单节点上限明确截断');
  pass('files get', '相对路径解析、父节点及字节数与目录树对照；缺失文件拒绝');

  const bytes = ok(resident('files', 'read', 'alpha.txt', '--offset', '1', '--length', '3'));
  assert.deepEqual(bytes, alpha.subarray(1, 4));
  rejected(resident('files', 'read', 'missing.txt'), /找不到路径/);
  pass('files read', '非 JSON 标准输出按偏移与合成源字节逐字节对照；缺失文件拒绝');

  const strings = get(
    'files',
    'strings',
    'list',
    'alpha.txt',
    '--offset',
    '1',
    '--length',
    String(needle.length),
  );
  assert.deepEqual(strings.strings, [
    { offset: alpha.indexOf(needle), text: needle, truncated: false },
  ]);
  assert.deepEqual(
    [strings.bytesRead, strings.size, strings.truncated],
    [needle.length, alpha.length, true],
  );
  rejected(resident('files', 'strings', 'list', 'missing.txt'), /找不到路径/);
  pass('files strings list', 'ASCII 内容、源字节偏移、范围扫描与截断；缺失文件拒绝');

  const fallback = get('timezones', 'get');
  assert.deepEqual(
    [fallback.policy, fallback.effective.source, fallback.effective.zone],
    ['auto', 'fallback', 'UTC'],
  );
  assert(fallback.effective.warnings.length);
  assert.deepEqual(get('timezones', 'set', '+05:45'), {
    saved: true,
    scope: 'session',
    zone: '+05:45',
  });
  const effective = get('timezones', 'get');
  assert.deepEqual(
    [effective.sessionDefault, effective.effective.source, effective.effective.zone],
    ['+05:45', 'session', '+05:45'],
  );
  const displayed = get('files', 'get', 'alpha.txt');
  const before = file.timestamps.modified as string;
  const after = displayed.timestamps.modified as string;
  assert.equal(displayed.timestampsOriginal.modified, before);
  assert.match(after, /\+05:45$/);
  assert.equal(Date.parse(after), Date.parse(before));
  assert.equal(after.match(/\.\d+/)?.[0], before.match(/\.\d+/)?.[0]);
  rejected(resident('timezones', 'set', '+25:00'), /时区|偏移/);
  assert.deepEqual(get('timezones', 'get'), effective);
  get('timezones', 'set', 'auto');
  assert.deepEqual(get('timezones', 'get'), fallback);
  pass('timezones get', '无检材配置时 UTC 回退及原因；会话覆盖和清除后回读');
  pass('timezones set', '+05:45 改显示且保持时间点和小数精度；非法偏移不生效，auto 清除');

  const search = get('files', 'search', needle, '.');
  assert.deepEqual(
    [search.total, search.truncated, search.summary.filesTotal, search.summary.readErrors],
    [1, false, 1, 0],
  );
  assert.deepEqual(
    search.hits.map((h: any) => [h.nodeId, h.fileName, h.fileOffset, h.matchLen]),
    [[file.nodeId, 'alpha.txt', alpha.indexOf(needle), needle.length]],
  );
  const wholeTree = get('files', 'search', needle, '/evidence');
  assert.deepEqual(wholeTree.hits.map((h: any) => [h.fileName, h.fileOffset]).sort(), [
    ['alpha.txt', alpha.indexOf(needle)],
    ['other.txt', other.indexOf(needle)],
  ]);
  const noHit = get('files', 'search', absent, '.');
  assert.deepEqual([noHit.summary.status, noHit.total, noHit.hits], ['success', 0, []]);
  const saved = get('searches', 'list').find(
    (row: any) => row.searchId === search.summary.searchId,
  );
  assert.equal(saved?.recordCount, 1);
  assert.deepEqual(JSON.parse(saved.scopeJson).treeNodes, [context.nodeId]);
  pass('files search', '子树限定、已知字节命中与偏移、空结果、案件持久化；无案件拒绝');

  assert.deepEqual(json(['sessions', 'close', name]), { closed: true, name });
  closeNeeded = false;
  assert.deepEqual(json(['sessions', 'list']), emptyRegistry);
  rejected(['sessions', 'get', name], /未启动/);
  pass('sessions close', '关闭后会话从登记簿消失，再查询拒绝');
  pass('sessions serve', '由 sessions open 间接执行并覆盖服务生命周期；未直接启动前台 serve');

  assert.equal(system.platform, 'linux');
  assert.equal(system.commands, catalog.length);
  assert.equal(system.session.protocolVersion, 3);
  assert.equal(system.residentSessions.protocolVersion, 3);
  pass('system get', 'Linux、目录数量、JSONL 与常驻协议版本；与 JSONL 回包一致');

  for (const [i, { path, bytes }] of files.entries()) {
    assert.deepEqual(readFileSync(path), bytes);
    assert.equal(statSync(path, { bigint: true }).mtimeNs, mtime[i]);
  }
  assert.deepEqual([...results.keys()].sort(), nativeCommands.map(({ path }) => path).sort());
  const entries = nativeCommands.map(({ path }, i) => ({
    id: `LC-NATIVE-${String(i + 1).padStart(3, '0')}`,
    command: path,
    outcome: path === 'sessions serve' ? 'indirect' : 'passed',
    scope: results.get(path),
  }));
  const receipt = join(root, 'result.json');
  writeFileSync(
    receipt,
    JSON.stringify({ platform: process.platform, binary, version, entries, trace }, null, 2) + '\n',
  );
  console.log(JSON.stringify({ receipt, passed: entries.length - 1, indirect: 1 }));
} finally {
  let cleanupFailed = false;
  if (closeNeeded) {
    const close = run(['sessions', 'close', name]);
    cleanupFailed = close.status !== 0 && !/未启动/.test(close.diagnostics);
    if (cleanupFailed) console.error(`会话清理未确认：${close.diagnostics}`);
  }
  if (cleanupFailed) {
    console.error(`保留隔离会话目录供清理：${work}`);
  } else {
    for (const dir of [source, join(source, 'nested')]) {
      if (existsSync(dir)) chmodSync(dir, 0o755);
    }
    rmSync(source, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
}
