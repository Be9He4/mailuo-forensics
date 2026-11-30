# LovelyWinInspect Console Worker · Wire Spec 1.0.0

只有以 `complete` 或 `partial` 结束的采集，才可导入**通过回读核验的报告文件**。stdout 只传进度和终态引用，stderr 只留诊断。VM-1B 后，Windows 生产桌面默认使用固定 Console Worker；旧版 `LovelyWinInspect.exe --json` 通过显式回滚设置保留。

运行时 schema 和阶段键以 [wininspect-worker.ts](../../packages/contracts/src/wininspect-worker.ts) 为准。以下命令、字段和退出规则用于实现独立 Windows console binary。

## 命令行

```text
LovelyWinInspectWorker.exe --describe
LovelyWinInspectWorker.exe collect --run-id <uuid> --run-dir <absDir> --days <u32> [--attachments] [--evtx]
```

- `--describe`：向 stdout 写一个 UTF-8 JSON 对象（可带一个 LF 或 CRLF），退出 **0**。不读采集源、不加载 GUI 设置、不访问网络检查更新或探测 DXGI、不执行处置。主应用校验 Windows 平台和独立固定产物 SHA-256 后才运行；默认超时 15 秒、每条标准流限 64 KiB。`available` 要求 `capabilities.collect: true` 且至少声明一个阶段；否则返回 `unavailable` / `WI_WORKER_PROTOCOL`。握手通过后，各采集源仍需单独验收。
- `collect`：主应用传入不重复的 UUID 和受控的绝对目录，用参数数组启动（`shell: false`）。`days` 为 **1–4294967295**，`--evtx` 只可与 `--attachments` 同用。使用调用者权限，不自动提权；全部输出（含临时文件和附件）只写入 `runDir`，不写已登记证据源。进程退出前必须归拢自己的子进程，不脱离进程树后台写文件或持有标准流。

## 能力描述

| 字段 | 值 |
| --- | --- |
| `protocol` / `protocolVersion` | `wininspect-worker-jsonl` / `1.0.0` |
| `worker` | `{name, version, upstreamCommit, subsystem:"console"}`；提交为 40 位小写 Git hex |
| `platform` | Windows worker 返回 `win32`，必须与启动平台匹配 |
| `capabilities` | 必填布尔值：`collect`、`attachments`、`evtx`、`structuredProgress`、`diagnosticsSidecar`；`evtx` 依赖 `attachments`。另必填 `responseActions: false` |
| `stages` | 无重复的 `{key, label}` 数组，按支持范围声明下列阶段；标签使用固定原文 |

schema 拒绝未知字段，不注册 WI14 处置路由。W3 增加唯一一个可选能力子对象，见下文。上游 `Stage::ALL` 与 wire 对照：

| 键 | 标签 | 键 | 标签 |
| --- | --- | --- | --- |
| `host` | 主机信息 | `account` | 账户信息 |
| `registry` | 注册表痕迹 | `event_log` | 系统日志 |
| `process` | 进程信息 | `file` | 文件痕迹 |
| `network` | 网络连接 | `baseline` | 基线核查 |
| `persistence` | 持久化项 | `analysis` | 研判还原 |

## 采集标准流

stdout 每行一个 UTF-8 JSON 对象，无 BOM、空行或非协议正文；每帧以 LF 或 CRLF 结束。每行最多 1 MiB（不计 LF）。首帧必须是唯一的 `started`，随后零到多条 `stage`，最后恰好一条 `terminal`；没有换行的尾部或终态后的任何输出均非法。stderr 可独立写入日志；主应用原字节保存两条流至 `stdout.log` / `stderr.log`。

日志分页不调用扩展钩子；非 Windows 用 `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` 只读打开并核对文件身份，适配器每页接受 1–1048576 字节。

每帧必填 `protocolVersion:"1.0.0"`、与命令行一致的 `runId`、从 1 连续递增的安全整数 `seq`、带时区的 ISO-8601 `timestamp`、非负 `elapsedMs` 和 `kind`。宽整数使用 u64 十进制字符串；兼容的整数 JSON 字面量会无损归一为字符串，数值字面量不使用小数或指数。短文本（如 summary、源标签和错误码）须非空且不超过 1024 个 UTF-16 代码单元。

| `kind` | 该帧的额外字段 |
| --- | --- |
| `started` | `days`、`attachments`、`evtx` 必填且必须与启动请求相同；可选 `elevated: boolean \| null` |
| `stage` | `stage` 为上表键；`status` 为 `running / done / partial / failed / skipped`；必填短 `summary`，可选 `counts`（键到 u64 的映射）和 u64 `sourceIssues` |
| `terminal` | `outcome: complete / partial / failed / cancelled`；`complete` 或 `partial` 必带 `report`，其他终态可省略；可选 `diagnostics`、`bundle:{relativePath}`（仅请求附件时）及 `summary`、`errorCode`、`errorMessage`；`failed` 或 `cancelled` 中的引用只随终态保留，不读取、不导入 |

`report` 和 `diagnostics` 均为 `{relativePath, sizeBytes, sha256}`，`sizeBytes` 必须为 u64 十进制**字符串**，`sha256` 为文件实际字节的 64 位小写 hex。示例进度帧：

```json
{"protocolVersion":"1.0.0","runId":"11223344-1234-4567-8123-112233445566","seq":2,"timestamp":"2026-11-26T09:01:04.123456789+08:00","elapsedMs":"287","kind":"stage","stage":"event_log","status":"partial","summary":"部分日志通道不可读","sourceIssues":"1"}
```

`done`、计数及已完成阶段的数量均是**过程观测**，不代表覆盖率。

## 诊断旁车

`diagnostics` 引用 UTF-8 JSON 对象，顶层为 `{ protocolVersion, runId, generatedAt, sources }`。版本和运行 ID 与当前运行一致，`generatedAt` 为带时区的 ISO-8601。每个源包含 `stage`、`sourceId`、`label`、`status`；可选 u64 `recordCount`、布尔值 `truncated`、`code`、`detail`。例如：

```json
{
  "protocolVersion": "1.0.0",
  "runId": "11223344-1234-4567-8123-112233445566",
  "generatedAt": "2026-11-26T09:01:04.123456789+08:00",
  "sources": [
    {"stage":"event_log","sourceId":"System","label":"系统日志","status":"empty","recordCount":"0"},
    {"stage":"event_log","sourceId":"Security","label":"安全日志","status":"access-denied","code":"E_ACCESS"}
  ]
}
```

`ok` 表示实际读取到记录，`empty` 表示**成功读取但无记录**（或实际查询确认可选位置未配置）。访问被拒绝、日志通道不存在或未启用、读不全、数据格式不符、无法执行或确认的读取及其他故障，分别使用 `access-denied / channel-missing / truncated / parse-failed / unsupported / error`；记录实际原因，不用零条记录替代状态。任何非 `ok` / `empty` 状态或 `truncated: true` 都令有权威报告的运行成为 `partial`。

W2 的事件源按通道及查询区分。条数是该查询成功解析的事件数（报告进一步筛选、归并之前），不是全通道计数。同一查询可因不同故障生成多行。Win32 错误码以十进制字符串保留，无法拆出 Win32 编码的 HRESULT 保留十六进制。Wire 1.0.0 用 `unsupported` 配合 `CHECK_UNKNOWN` 或 `NOT_APPLICABLE` 表达基线未知或已确认不适用，未扩展状态枚举。Worker 的阶段终结帧 `sourceIssues` 按该阶段旁车中的受限行计数；若请求附件，事件和研判阶段先发 `running`，等 EVTX／附件结果确定后再发终结帧。

### 第 2 批：阶段如何记录读取结果

新增来源清单见 [WI W2（第 2 批）](../STATUS.md#wi-w2-batch2)。同一阶段对多个 PID、文件或用户 hive 的重复读取按稳定的来源 ID 汇总；`recordCount` 是读取观测的条数（例如返回的策略值、枚举条目或元数据），不是报告数组长度或不同对象的总数。复合来源可同时保留已读条数和错误；主错误保留原始 Win32 十进制码／不能拆分的十六进制 HRESULT，NT 查询保留十六进制 NTSTATUS，附加失败类型／代码可在说明中给出。API 未提供可靠错误码时不造码。事件通道仍允许同一查询有多行。

基线注册表行使用 `registry/<hive>/<path>/<value>`，HKU 的 SID 用 `<SID>` 聚合；复用已采集来源的行使用 `snapshot/<stage>/<sourceId>`，保留原读取状态。缺少前置结果时不把基线默认值当作读取成功。Worker 不运行会在运行目录外写入的 `secedit`（`CHECK_UNKNOWN`）；按需进程模块不属于此命令（`NOT_APPLICABLE`）。后者与已确认不适用的基线检查一样，仍计作受限项。阶段与终态按**旁车行**计算受限数，截断标记与非成功状态同时出现只计一次。

桌面以同一旁车筛选阶段和状态，再按每页 24 行显示，默认优先查看受限项。分页只影响渲染；完整来源、十进制条数和详情仍经回读校验存入现有 SQLite 任务 JSON。第 28 份补丁验证到源码回放、合成路径和 Worker Windows x64 目标类型检查；Windows Release 构建和真实源权限矩阵仍待验收，现有生产可执行文件锁不变。

## 原子发布与导入判定

1. 报告内容继续使用固定 Rust [`ScanReport`](../../third-party/LovelyWinInspect/src/model.rs) 的顶层格式：`tool`、`started`、`finished`、`lookback_days`、`host`、各源记录数组、`stages`、`errors` 等既有 snake_case 字段，不包进协议事件。保留既有源时间和宽整数精度。先在目标同目录写临时文件，完整写入并关闭，再原子重命名至最终相对路径；诊断旁车同样处理。需要附件时先完成包和清单。终态只引用已发布的产物，引用后不再修改。
2. 结果引用用 `/` 分隔。禁止空路径、绝对路径、空组件、`.`、`..`、设备名、备用数据流、尾随点或空格、链接和任意重解析点；不引用保留日志名。目录准备和产物回读在 Windows 默认调用 `checkReparsePoints(root, parts)`，通过 [`GetFileAttributesW`](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getfileattributesw) 检查根及每一级相对组件；遇到 `FILE_ATTRIBUTE_REPARSE_POINT`（`0x400`）或 `INVALID_FILE_ATTRIBUTES` 即报 `WI_WORKER_PATH`。保留逐级 `lstat` 类型检查、`realpath` 边界和文件身份核验；非 Windows 使用原有 Node 校验。附件引用必须是普通目录。
3. 只读回读报告及任何已声明的诊断：必须是大于 0、不超过 **32 MiB** 的普通文件，核对实际大小、SHA-256、读取前后的文件身份、size 与 mtimeNs，并用严格 UTF-8 和无损 JSON 解码。报告须为 JSON 对象，并通过既有 ScanReport 导入校验；旁车须通过自己的 schema 和 runId 校验。导入使用已核验的报告内容，不从结果路径再读一次。附件包继续按清单导入，包内 `report.json` 必须与权威报告摘要一致才能绑定。
4. 进程退出、标准流和日志收敛后，应用按下表作决定。正常完成输出 `complete`；运行出错但仍有可信、可导入的报告时，必须输出 `partial` 并在终态说明原因。无法提供可信报告则输出 `failed`。应用保留数值退出码、原始日志与通过核验的结构化诊断。

| 终态条件 | 应用结果 |
| --- | --- |
| 无法确认自有进程树已停止 | `failed` / `WI_WORKER_STOP`，即使已请求取消也不导入。停止失败时关闭本端标准流，保留已写入的日志。Windows `taskkill` 返回 128 且主应用已观察到子进程退出时，不覆盖原协议错误或合法取消 |
| 本机取消，或合法的 `cancelled` 终态 | `cancelled`，不导入任何残留。应用发起取消时等待自有进程树及日志收敛 |
| 合法的 `failed` 终态（任意数值退出码） | `failed` / `WI_WORKER_FAILED`；保留终态说明和非零退出码，不读取或导入任何引用，即使文件有效 |
| 无合法终态、协议违例、进程被信号终止、报告或已声明旁车/包引用不合法 | `failed`，不导入 |
| 非零退出，终态为 `complete` 或 `partial`，可信报告和其他已声明引用均通过核验 | `partial`，保留报告和退出码 |
| 退出 0，权威报告和其他已声明引用均通过核验，终态为 `partial` 或 `complete` 带告警 | `partial`，保留报告与原因 |
| 退出 0，`complete`，报告及所需附件核验通过、无告警 | `succeeded` |

已请求附件但未发布可用附件包，或附件清单/包内报告不匹配时，已验证的权威报告仍保留为 `partial`。取消在报告入库前生效：一旦进入提交，任务不再接受取消，等待关联附件核验完成。

附件来源拒读或缺失按项写入旁车及导出警告，从清单中排除未成功发布的文件；不把来源受限当成持久化失败。附件暂存/发布失败时，仍核验并发布权威报告与旁车，输出 `partial / BUNDLE_WRITE`，stderr 保留原因，进程退出 1，且终态不引用未发布的包。EVTX 走整通道导出，独立于 `--days` 查询窗口；仅传入 Windows API 的目标使用扩展绝对路径，清单仍用普通相对路径。

## Windows x64 对接清单

1. 在固定源码上拆出可选 GUI Cargo feature 和 console binary；复用采集、模型、研判和导出逻辑，不链接 GPUI，不串入更新、DXGI、GUI 设置或处置。保留原 GUI / `--json` Release 构建。
2. 构建 Windows x64 console Release，核对 PE 子系统和依赖，锁定独立二进制 SHA-256。主应用组合时把可信绝对路径和摘要交给 `WinInspectWorker` / `probeWinInspectWorker`；现有 `collectorArtifact` 和默认入口保持原样，直到切换验收。
3. **2B 已验证：** [Win32 属性辅助程序](#windows-x64-属性辅助程序)接入默认 Worker 路径检查。Windows x64 用 Junction 和合成标准流／产物验证拒绝、非 ASCII 与长路径、适配器导入和零导入、真实 `taskkill /T /F` 自有进程树停止，以 2A 固定产物只跑真实 `--describe`。
4. **切换前：** 在明确授权的隔离 Windows x64 环境，用同一可控场景对比原 GUI、原 `--json` 与 console `collect` 的输出、退出码和回滚入口；覆盖空源、权限缺失、原子发布、实际标准流与附件导入。核验最终生产包的辅助程序与 Worker 完整性及执行路径；通过后再切换默认采集器。

### Windows 生产构建与回滚

Windows x64 发布构建先设 `$env:MAILUO_WI_REQUIRE_NATIVE='1'` 再运行 `pnpm build`。构建从锁定路径取 Worker 和旧版 EXE；打包机也可用 `MAILUO_WI_WORKER_ARTIFACT`、`MAILUO_WI_LEGACY_ARTIFACT` 提供这两个**完全相同的锁定产物**。构建校验摘要后将两者和 `file-attributes.exe` 放进 `dist/native/win32-x64/`。仅源码的开发构建可以缺 EXE，但不能实采。若使用 ASAR，三个 EXE 都须解包到对应的 `app.asar.unpacked/dist/native/win32-x64/`。

需要回滚现场采集时，关闭应用，在启动应用的同一 PowerShell 设置 `$env:MAILUO_WI_COLLECTOR='legacy'` 后重启。移除此环境变量并重启即可恢复 Worker 默认路径。回滚只影响现场采集；离线派生研判和重导出仍使用固定 Worker。缺失文件、摘要错误和探针失败不会触发自动回滚。

### Windows x64 属性辅助程序

[`file-attributes.c`](../../packages/adapters/native/win32-x64/file-attributes.c) 构建为 3 KiB 的独立 x64 Windows Console PE，只导入 `KERNEL32.dll`，不依赖 Node／Electron ABI、VC 运行库或命令解释器。适配器以绝对路径和 `execFile(..., {shell: false})` 启动，通过 stdin 发送 UTF-16LE 根长和扩展路径（`\\?\C:\…` 或 `\\?\UNC\…`）；不依赖当前工作目录、不经命令行转义。辅助程序从根向下逐级检查，单次调用最多 5 秒。UNC 共享根等 Win32 不返回属性的路径按核对失败处理。

固定的 [`file-attributes.exe`](../../packages/adapters/native/win32-x64/file-attributes.exe) SHA-256 为 `592d0bfd373342485f1556cb7322cc16d5c394d1897ff80641ec1e6304f521cf`。源码运行从适配器的 `native/win32-x64` 读取；Windows x64 生产构建先核对摘要，再复制到 `dist/native/win32-x64/file-attributes.exe`。普通包保留整个 `dist`；使用 ASAR 时须将该文件外置到 `resources/app.asar.unpacked/dist/native/win32-x64/`（`asarUnpack`），不从虚拟 ASAR 路径启动。每次启动前验证普通文件及锁定摘要。构建暂存与安装目录应由可信发布方控制；辅助程序是属性预检，后续仍执行文件身份核验。

重建仅在更新辅助程序时需要。在配置好 MSVC x64 14.51.36231 和 Windows SDK 10.0.26100.0 的开发环境中，从仓库根目录执行（先创建 `.work/wi-w1-2b`）：

```powershell
cl.exe /nologo /W4 /WX /O2 /Fo.work/wi-w1-2b/file-attributes.obj packages/adapters/native/win32-x64/file-attributes.c /link /nologo /NODEFAULTLIB /ENTRY:attributes_entry /SUBSYSTEM:CONSOLE /MACHINE:X64 /Brepro /OUT:.work/wi-w1-2b/file-attributes.exe kernel32.lib
```

核对 PE 架构、导入和 SHA-256 后再替换固定产物及适配器中的摘要；若发布流程修改 PE 字节，须在确定最终字节后锁定摘要。复验 Electron 45 普通包布局：`pnpm build` 后运行 `node --import tsx scripts/verify-wininspect-worker-electron.ts`。真实探针测试使用 2A 默认路径或 `MAILUO_WI_W1_2A_WORKER` 指定的同一摘要产物；发布源码不附带 2A Worker，没有产物且未指定环境变量时只跳过真实探针用例。

## W3：离线快照扩展

`--describe` 在原字段之外可声明 `capabilities.offlineSnapshot: {"version":"1.0.0","analyze":true,"export":true}`。更新后的 schema 严格校验子对象并兼容没有此字段的 W1/W2 描述；`collect` 仍用原 Wire 1.0.0 帧。应用从 `baseline.lock.json` 的 `offlineWorkerArtifact` 查找并验证 W3 Worker，不替换默认采集器。

```text
LovelyWinInspectWorker.exe analyze --input <absReportJson> --out-dir <absDir> [--reference-time <rfc3339>]
LovelyWinInspectWorker.exe export --input <absReportJson> --out-dir <absDir> --format <csv|html|json|all>
```

- **研判**：用显式参考时钟，否则依次用原报告 `finished`、`started`。都没有时返回错误；不会读分析机时钟或重跑基线。事件聚合与时间线的回溯窗口两端包含，长度为 `lookback_days` × 24 小时；无时刻的事件不计入聚合。不凭相同字段推断两行是同一原始事件。发布 `derived-analysis.json`，记录规则版本、UTC 参考时钟、源报告 SHA-256、发现、时间线和汇总；条目显示保留源时间偏移。
- **重导出**：用原报告已保存的内容，不使用派生结果。选定目录下原子发布 `snapshot-export`；每种格式都含 `manifest_sha256.txt`。CSV 的 13 张表始终生成；HTML 为独立摘要，沿用原渲染的筛选和截取；规范 JSON 保留原始字段及宽整数。不会读取 EVTX、任务 XML、宿主文件或处置日志。
- **结果**：成功退出 0，stdout 仅一行 `{version,kind,directory,sourceReportSha256,artifacts}`。其中 `directory` 为 `.` 或 `snapshot-export`，产物项沿用 `{relativePath,sizeBytes,sha256}`；回执含清单自身的 SHA-256。参数错误退出 2，读取、验证或发布失败退出非零，stderr 提供原因。Worker 拒绝畸形 JSON、超出 32 MiB、非普通本地路径、重解析点和目标覆盖。应用另外拒绝写入已登记证据根、工作区及桌面配置目录。

## 按需检视：WI02 进程模块、WI11 本机文件

第 29 份补丁在 `--describe` 中新增可选 `capabilities.liveInspect: {"version":"1.0.0","processModules":true,"fileBrowser":true}`。旧描述仍可解析；`responseActions` 保持 `false`，原 `collect` 的 Wire、阶段和旁车均不变。按需检视不随扫描执行，不从报告中的 PID 或路径启动。

```text
LovelyWinInspectWorker.exe live-host
LovelyWinInspectWorker.exe process-modules --host <confirmedHost> --pid <u32> --start-time <rfc3339>
LovelyWinInspectWorker.exe fs-roots
LovelyWinInspectWorker.exe fs-list --dir <absPath> [--show-hidden]
LovelyWinInspectWorker.exe fs-search --root <absPath> --name <substring|wildcard> [--show-hidden]
LovelyWinInspectWorker.exe fs-preview --path <absPath>
```

- **门禁：** 「现场采集 → 本机只读检视」显式进入，再按按钮探测锁定 Windows x64 Worker。Electron IPC 和应用用例分别检查模式，只有 `live-collection` 允许；失败为 `WI_LIVE_MODE_FORBIDDEN`。切换模式或案件使在途回包失效（`WI_LIVE_STALE`）。
- **身份：** `live-host` 读取 Windows 物理 DNS 主机名。操作员确认该主机，填写从当前本机独立取得的 PID、含偏移及原精度的启动时间。Worker 持有原进程句柄，核对存活与完整 FILETIME，枚举后再核对同一 PID 及主机；不匹配报 `WI_LIVE_IDENTITY`。基址、映像大小、文件大小为十进制字符串；模块文件无法安全核对时大小为 `null`。按需查询不运行 Authenticode 校验。
- **路径：** 应用用 `file-attributes.exe` 预检显式路径，并核对原路径和实际路径。应用在子命令名之后传入 `--exclusions-stdin`，经 stdin 发送最多 1 MiB 的 JSON 路径数组，包含登记检材、导入报告／包、工作区、程序和桌面配置路径；无此参数的独立 CLI 不持有桌面登记表。Worker 在目录层级持有无删除共享的句柄，拒绝重解析、网络盘、设备路径、ADS；预览以只读句柄打开单链接普通文件，不执行或写入文件。受保护或无法校验的子项计入 `skipped`，显式不安全目标为 `WI_LIVE_PATH`。
- **限额：** 文件列举和搜索最多返回 250 项，最多遍历 10,000 项，Worker 每次列举检查 3 秒预算，主进程另设 10 秒子命令超时。模块最多 250 项。达到限额显式返回 `limitReached`。文本最多读取 64 KiB；十六进制最多 4 KiB；只对不超过 8 MiB 的 MZ 文件读取完整 PE，回传节表、熵、高熵节和敏感导入；导入表设全局及单库上限，截断显式标明。不读取 ADS，不把 PE 签名数据标为可信签名。
- **回执：** 成功退出 0，stdout 仅一行严格 UTF-8 JSON。非探针回执均带 `version` 和 `kind`。参数无效退出 2，无 stdout；运行或读取失败退出 1，stderr 含原因，`PATH:`、`IDENTITY:` 有独立应用错误码。主进程拒绝大于 4 MiB、非单行、格式或目标不匹配的回执。

## WI12：案件标注与派生重导出

在「现场采集 → 报告浏览」打开已导入报告后进入只读案件模式。在条目详情中选择「标注此条目」，在「本案研判标注」里查看、按标签或文字筛选、编辑或删除。键 `case:<section>:<原始零基行号>` 在同一不可变报告内稳定，分类和对象由原记录投影，不接受渲染器自填身份。案件、报告和原报告 SHA-256 共同绑定工作区标注，原报告中已有的 `marks` 仍可单独浏览。工作区 `wi-marks-<caseId>-<reportId>.json` 最多 500 条／4 MiB；使用同目录临时文件、同步及原子改名发布。重解析、多链接、损坏或绑定不符会报错，不视为空标注。SQLite schema v10 不变。

`export` 默认继续生成 **纯原始快照**。操作者显式选择**含本案标注的派生导出**时，应用从独立存储取得标注快照，给 Worker 传入受控只读副本：

```text
LovelyWinInspectWorker.exe export --input <absReportJson> --out-dir <absDir> --format <csv|html|json|all> --marks-file <absCaseMarksJson>
```

此路径要求探针另声明 `capabilities.offlineSnapshot.caseMarks: true`；旧 Worker 继续支持纯快照。Worker 检查标注文档的版本、限额和原报告摘要，禁止覆盖或经重解析点打开。CSV 保留原 `marks.csv`，另加 `case_marks.csv`；HTML 另列本案人工标注；JSON 输出 `report-with-case-marks.json`，其 `originalReport`、`caseMarks` 分列。清单、回执及桌面单列 `marksSha256`，摘要覆盖传给 Worker 的标注副本原字节。原始报告及原标注不改写。未声明或不支持此能力时，不静默退回纯快照。

发布时在已配置 MSVC x64 和 Windows SDK 的上游源码目录运行 `cargo build --release --locked --no-default-features --bin LovelyWinInspectWorker`。依本协议核对 `--describe`，锁定最终 EXE 的路径及 SHA-256 到 `offlineWorkerArtifact`，再走原生产打包流程。只部署桌面源码或旧锁定产物不会启用新原生入口。
