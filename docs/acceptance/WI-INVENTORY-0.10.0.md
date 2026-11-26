# LovelyWinInspect WI01～WI14 源码盘点与实施计划

2026-11-26 · 固定上游 `525087c48a96967705936ed2de3c736385e69931`（0.1.1），叠加 `baseline.lock.json` 的 **3 份**锁定补丁。本轮只读源码和既有材料，不运行采集、GPU/更新探测或处置，不改变默认产物、登记表、要求文件及子模块。

**建议：先拆出独立 Windows 控制台采集 worker，沿用原采集和投影代码；处置另设可独立封锁的执行入口。** 现有 `--json` 是由 GPUI 可执行文件承载的一次性模式，已经能接入生产桌面；它没有结构化阶段覆盖、按需模块/预览或任何 WI14 CLI。打开或导入一份报告不会授予访问分析机的权限。

## 总表

[机器清单](../generated/wi-inventory-0.10.0.json)列出每个子项的输入、字段、源符号与行号（锁定补丁行与原提交行分列）、API、权限前提、GPUI／UI 状态、`--json` 入口覆盖、验收依据和实施路径。状态按 [PLAN §13.1](../PLAN.md#131-复现登记表)；统计单位是**可分别验收的行为**，如实时查询与合成投影、同一生产者的不同源分支、导出与导入，各自走不同验收。旧 413 条词法索引、129 处 UI 引用及 114 个公开函数作为反查索引，不叠加为覆盖率；例如旧 28 个持久化引用中一处只是读取 `PersistKind::Service`，实际种类为 27。

- `verified` 只指 **47 条固定源码合成事件投影 + 1 个历史 Windows 离线候选场景**。没有将它们计为当前生产 Windows 验收。
- `implemented` 指已有应用入口，包括报告字段/附件的导入与读取，不表示生成端或现场权限矩阵通过；`mapped` 指已给出方案但未接入。`blocked` 指当前缺 Windows、样本或对应负证据，不能据此排除。
- `excluded-with-reason` 仅用于 **2 个旧窗口壳入口**（GPUI 图形启动诊断/回退壳、旧窗口路由），不排除被它们触发的读取或独立导出。没有停留在只登记名称的 `inventoried` 行。

**合计 401 项：** `inventoried` 0 · `mapped` 40 · `implemented` 36 · `verified` 48 · `blocked` 275 · `excluded-with-reason` 2.

| 族 | 子项 | 具体范围 | 现有接入与缺口 |
| --- | ---: | --- | --- |
| WI01 主机与采集上下文 | 8 | 主机名/域、系统/启动/时区、网卡、令牌、AV、阶段 | 历史报告/阶段；真实字段和权限待验 |
| WI02 进程与模块 | 6 | 进程快照、所有者/命令行、签名、按需模块 | 报告进程已可浏览；模块没有 JSON/应用等价入口 |
| WI03 网络 | 9 | 4 个 TCP/UDP×IP 表、DNS/域名、ARP/邻居/网关提示 | 报告字段可浏览；无实时分源验收 |
| WI04 持久化 | 34 | 27 种输出类别，另拆机器/用户 Run、任务 XML/隐藏分支 | 报告可浏览；需各来源与权限矩阵 |
| WI05 账户与会话 | 5 | 账户/RID、组、SAM 对照、WTS/SMB | 报告可浏览；SAM 与 SMB 受权限约束 |
| WI06 事件日志 | 65 | 16 现场查询、47 个 ID 投影、错误分支、离线候选 | 投影和候选限定 verified；现场通道 blocked |
| WI07 文件活动 | 14 | 12 类 FileArtifact，另列 Zone.Identifier、VSS | 快照可浏览；NTFS/CIM 等实源需验 |
| WI08 注册表 | 25 | 12 类 RegItem、10 个敏感位置、Office 分支及报告视图 | 仅已加载 hive；原文查看不触发本机 Regedit |
| WI09 基线检查 | 116 | 116 逻辑 ID；日志容量和审计子类别循环展开 | 历史 102 个输出 ID 不代表 116 个都执行；固定状态不含独立 N/A |
| WI10 研判与映射 | 32 | 进程/网络/账户、聚合、发现、时间线、战术与技术 | 已保存结果可读；规则时钟与离线重跑未接 |
| WI11 文件管理与预览 | 13 | 目录/隐藏、限额搜索、文本/十六进制/PE/熵/导入项、剪贴板 | 旧 GUI 只试用短文本；LC 预览不算 WI 等价 |
| WI12 导出、附件、标注 | 40 | 13 张 CSV、10 个整通道 EVTX、JSON/HTML/文本/清单/标注及妥善导入 | 已有目录包；未提供全部上游生成器或 WI 标注写入 |
| WI13 无界面及配置 | 15 | 参数/默认、探测、设置、更新和旧窗口路由 | 已有固定 CLI 包装；没有去 GPUI 的生产 worker |
| WI14 处置 | 19 | 目标动作、现场只读定位、隔离/封禁索引及日志 | 当前应用无独立处置入口；全部待安全与 Windows 验收 |

## 对账：既有产物与现场能力不可互换

| 当时证据 | 已覆盖入口与实际范围 | 不能外推 |
| --- | --- | --- |
| 2026-10-28 [0.8.0 原程序试用](../IMPLEMENTATION-0.8.0.md)、[0.9.0 桌面采集](../IMPLEMENTATION-0.9.0.md)；历史回执 `artifacts/final-0.9.0-verification.json` | `acquisition.collect / collection / collections / collectionLogs` → `CollectionService` → `WindowsCollector` 固定程序；普通权限、一天，仅 JSON 和普通附件各一次桌面闭环；均 10 阶段、5 原生错误、2 日志缺口 | 不是当前 x64 运行证明；阶段 Done 和退出 0 不证明数据完整 |
| 2026-10-28 [0.8.1 报告浏览](../IMPLEMENTATION-0.8.1.md)；历史回执 `artifacts/final-0.8.1-verification.json` | `ReportFileAdapter` 有界 32 MiB，`AcquisitionService` 保存原文及身份，`ReportReader` 提供 overview/summary、分页、行和原文；宽整数不四舍五入，未知值不补造 | 报告有某个字段或空数组，不证明对应来源读取成功；不能向本机查证报告里的路径、PID 或注册表 |
| 2026-10-28 [0.8.2 证据包](../IMPLEMENTATION-0.8.2.md)；历史回执 `artifacts/final-0.8.2-verification.json` | `acquisition.importBundle` 目录导入、原生目录会话、工作区副本和清单大小/哈希；警告、缺失、未知、已保留但不一致分别记录 | 不是 ZIP 或附件解析；不执行 HTML/附件。0.9.1 [交付摘要](../IMPLEMENTATION-0.9.1.md)是应用派生快照，并非上游 HTML 渲染等价 |
| 2026-10-29 [0.9.2 部分 EVTX](../IMPLEMENTATION-0.9.2.md)和[上游 GUI](../GUI-ACCEPTANCE-0.9.2.md) | 历史普通权限一次：System、Application、Windows PowerShell **3/10** 通道有效、7 警告。上游 GUI 关闭自动扫描/更新后仅验导航、32 B UTF-8 文本预览 | 未覆盖其余通道、模块枚举、全部预览变体、管理员或处置 |
| 2026-10-30 [查询分支](../REVIEW-WI-QUERY-BRANCHES-20261030.md)、[事件投影](../REVIEW-WI-EVENT-PROJECTION-20261030.md)、[保存字段差分](../REVIEW-WI-SAVED-EVENT-FIELDS-20261030.md) | 合成查询失败分支；固定源码抽取的 55 项（47 个事件 ID 正例），不调 Windows API；保存的 22 条记录中只有 9 条 System 可与原投影作字段和重复数对照 | 原版 EvtNext/渲染/解析失败及上限可留下空/部分成功；缺失通道可能被过滤。BITS 固定版按 URL 子串过滤；候选不替换基线 |
| 2026-11-09／17 [离线 EVTX](OFFLINE-EVTX-0.10.0.md)、[错误传播复验](WI-FAILURE-0.10.0.md) | **独立候选** `wi-offline-event-file` 使用 Windows `EvtQueryFilePath`，三份保存副本 **27,482** 条与 .NET 路径逐条核对，两者共用 Windows 底层；17 项诊断、5 条错误经应用／生产桌面保留。见历史 `artifacts/wi-offline-evtx.json`、`wi-offline-report.json`、`wi-offline-desktop.json` 与 `p0-10-wi-failure-20261117.json` | 不代表默认程序支持离线解析，不代表实时通道、独立解析器或其他样本得到验证；已移出当前工作树的回执以链接文档为历史索引 |
| 2026-11-11／17 [Release 验证](NATIVE-RELEASE-0.10.0.md) | 历史 x64 Release/PE 与版本探测；当前 `collector-probe.ts` 只做平台、锁定产物及版本检查 | 不用版本响应或程序在磁盘上存在推断现场在线状态 |

`ScanReport` 的源定义为 [model.rs:621–654](../../third-party/LovelyWinInspect/src/model.rs#L621-L654)。其中工具/采集时间/回溯天数、`host`、进程、连接、DNS、邻居、持久化、账户/组/会话、事件、文件、注册表、卷影、基线、发现、时间线、阶段、错误、日志缺口和标注分列。旧报告的缺失、`null`、空集合和结构异常应分别保留；尤其 `shadow_copies: None` 与空数组不同。模块、PE 预览、隔离状态不因固定报告可读取而随报告获得。源时间、实际采集时间与显示时间不能混用。

## WI14：动作、身份、恢复与部分成功

下表的身份和前后核对是**拟实施要求**，不是上游已经提供的保护。上游的进程/文件动作主要以 PID 或路径入参；菜单对启动项和任务的下标/名称检查并不构成现场身份核对。任务建议、基线修复文字、复制字段不当成动作。共 **13 个直接写操作**，另有 Regedit 定位（写自身 LastKey）、4 个只读定位／辅助入口，以及审计日志。

| 动作与固定源码 | 最少权限／API | 目标身份门槛 | 可逆性／备份 | 部分成功与失败语义 | 受控验证对象 |
| --- | --- | --- | --- | --- | --- |
| 结束进程 · [kill_process](../../third-party/LovelyWinInspect/src/actions.rs#L53-L74) | PROCESS_TERMINATE；保护进程可拒绝；OpenProcess／TerminateProcess | 主机＋PID＋启动时间，复核同一进程句柄 | 不可逆；重启进程不是还原 | 仅返回终止请求结果，未等待确认终态 | 自有睡眠子进程；已退出及 PID 重用拒绝 |
| 清除隐藏／系统属性 · [clear_hidden](../../third-party/LovelyWinInspect/src/actions.rs#L79-L112) | 属性读取与写入权；GetFileAttributesW／SetFileAttributesW | 根、句柄最终路径＋卷 ID/文件 ID＋内容哈希 | 可逆；保存原属性位，固定版无独立撤销 | 属性已清为 no-change；回读确认仅目标位改变 | 带隐藏和系统属性的临时文件；只读/权限异常 |
| 禁用 Run 项 · [disable_run_key](../../third-party/LovelyWinInspect/src/actions.rs#L539-L570) | 对应 hive Key 写入；HKLM/其他用户通常需授权；winreg／StartupApproved | 绑定 hive、用户 SID、32/64 视图、确切值名与原值快照 | 可逆；上游可在任务管理器恢复，未保存旧批准值；建议备份值类型/字节含不存在状态 | 支持集合不保证所有 RunKey 子类都能正确映射；写后复核，不对 RunOnce／策略 Run 外推 | 隔离用户 hive 的无害 Run 样本；原生/WOW 与错误类型负例 |
| 禁用服务启动 · [disable_startup](../../third-party/LovelyWinInspect/src/actions.rs#L184-L202) | SERVICE_CHANGE_CONFIG；SCM／sc.exe | 当前主机＋SCM 服务名＋映像、启动配置及身份快照 | 可逆；记录原启动类型/延迟状态；上游启用只设手动 | 当前运行实例不停止，配置变更和运行态分列 | 可丢弃 VM 中哑服务，自动／延迟／手动配置 |
| 立即停止服务 · [stop_service](../../third-party/LovelyWinInspect/src/actions.rs#L254-L261) | SERVICE_STOP 及查询权；SCM／sc.exe | 服务内部身份＋配置/映像＋当前实例状态 | 可启动但不可恢复运行态；记录依赖与前状态 | 仅发送停止指令；pending/已停/失败分列 | 自有 VM 哑服务、依赖服务和超时 |
| 启用服务（设手动） · [enable_service](../../third-party/LovelyWinInspect/src/actions.rs#L264-L271) | SERVICE_CHANGE_CONFIG；SCM／sc.exe | 服务内部身份＋原配置及映像快照 | 配置可回退；手动不等于恢复原自动／延迟 | 配置成功与服务实际启动分列；上游不启动服务 | 自有 VM 哑服务和拒绝配置 ACL |
| 禁用计划任务 · [disable_startup](../../third-party/LovelyWinInspect/src/actions.rs#L184-L202) | 任务读取与写入权；Task Scheduler／schtasks.exe | 任务完整路径＋XML/登记身份＋启用状态 | 可逆；保存前启用状态 | 禁用不等于结束运行中的实例 | 专属任务目录的无害任务；同名异目录 |
| 启用计划任务 · [enable_task](../../third-party/LovelyWinInspect/src/actions.rs#L279-L286) | 任务写入权；Task Scheduler／schtasks.exe | 任务完整路径＋XML/登记身份＋启用状态 | 可逆；保存前启用状态 | 设置已启用不表示触发或执行成功 | 同一哑任务；任务移除或身份变化 |
| 备份并删除任务 · [delete_task](../../third-party/LovelyWinInspect/src/actions.rs#L290-L319) | 读取/删除任务及备份目录写权；Task Scheduler／schtasks.exe／文件系统 | Task Scheduler full path 与当前 XML/身份及 ACL；不信报告中的备份源路径 | 固定版先备份 XML、失败拒绝删除；外部恢复不承诺凭据、ACL、运行历史 | 备份已写、删除失败单列；重新登记和任务可执行性另验 | 哑任务；备份失败、备份成功但删除拒绝、可恢复后复读定义 |
| 双向封禁 IP · [block_ip](../../third-party/LovelyWinInspect/src/actions.rs#L352-L366) | 本机防火墙管理权；Windows Firewall／netsh.exe | 规范 IP、计划规则唯一标识、方向、配置文件及所有者；不按同名覆盖 | 可逆；保存原规则与本工具新建规则 ID | 首条成功次条失败产生单向残留；本地 blocked 列表写入可被吞；须逐方向核对 | 隔离 VM 虚拟网段的自有端点；断网快照和第二方向失败 |
| 解除 IP 封禁 · [unblock_ip](../../third-party/LovelyWinInspect/src/actions.rs#L368-L379) | 本机防火墙管理权；Windows Firewall／netsh.exe | 核对规则所有者、ID、规范 IP 与方向，不按显示名批删不属于本次的规则 | 可恢复仅经核对的原自有规则；预先保留快照 | 原版删除失败也移除本地缓存；系统实际规则与缓存分别记账 | 仅清理测试创建的规则；同名异所有者与删除失败 |
| 隔离文件 · [quarantine_file / quarantine_into](../../third-party/LovelyWinInspect/src/actions.rs#L461-L499) | 目标读取/属性/删除及隔离区写权限；文件读取、属性修改、删除／SHA-256／隔离区索引 | 句柄最终路径＋卷/文件身份＋全文件 SHA-256；拒绝证据根、重解析和审批后替换 | 当前只备份主数据与属性并作简单编码；验证备份持久化再动源；ACL、ADS 等不由上游还原 | 删除源后索引写失败会有孤立副本；回滚属性及清理错误不能抹除 | 可恢复 VM 的无害文件，模拟占用、身份替换、索引写失败 |
| 还原隔离文件 · [restore_quarantine / restore_from](../../third-party/LovelyWinInspect/src/actions.rs#L502-L536) | 隔离对象读及受控目标目录写权；文件系统／SHA-256／隔离区索引 | 隔离记录 ID＋存储身份／完整校验＋目标父目录身份，拒绝覆盖 | 主数据与属性可恢复；先验字节再提交，旧版不能保证原 ACL、ADS、时间 | 上游检查 exists 有竞态；属性写、隔离副本删除可静默失败，索引保存也可在文件写后失败 | 含异名占用、损坏副本、重解析父路径以及属性/清理失败的无害样本 |
| 在资源管理器中定位 · [reveal_in_explorer](../../third-party/LovelyWinInspect/src/actions.rs#L115-L126) | 交互用户及路径访问；Explorer／文件元数据 | 主机＋句柄最终路径/卷/文件 ID；离线记录仅提供文本来源 | 只读定位，无对象回滚；本机 Shell 启动留交互壳 | spawn 错误被忽略；不能把已发送请求写成已打开 | 临时目录、失效路径与案外路径拒绝 |
| 在 Regedit 中定位 · [open_regedit / full_reg_path](../../third-party/LovelyWinInspect/src/actions.rs#L131-L173) | 交互用户；HKCU LastKey 写权；winreg／regedit.exe | 主机＋完整 hive/SID/视图/键；不将省略路径当真实键 | 上游会写 HKCU Regedit LastKey；可备份旧值，还原不是注册表取证 | 启动编辑器失败仍可留下 LastKey 更改；定位状态与设置写分列 | 一次性用户配置；模拟启动失败与省略路径 |
| 计算文件 SHA-256（菜单） · [sha256](../../third-party/LovelyWinInspect/src/actions.rs#L574-L581) | 读权限；std::fs／SHA-256 | 最终路径＋卷/文件 ID；同一只读句柄，核对读中变化 | 只读，不需回滚；检材哈希走现有只读文件接口 | 不可读或超过限额返回失败；对象变化拒绝发布摘要 | 已知字节、读取失败和限额测试；不读取宿主来源 |
| 查看隔离区记录 · [quarantine_list / list_in](../../third-party/LovelyWinInspect/src/actions.rs#L397-L413) | 隔离根受限读权；文件系统／serde_json | 持有对应主机和隔离根；记录 ID 与实际副本核对 | 只读；区分缺失、损坏、不完整，原版均可为空 | 索引与存储失配不当空隔离区 | 合成完整及孤立副本、畸形索引 |
| 工具封禁缓存、IP 可操作性 · [blocked_ips / blockable_ip](../../third-party/LovelyWinInspect/src/actions.rs#L323-L349) | 本机配置读权；文件系统／IP parse | 规范 IP；缓存只作线索，核对防火墙实际规则 ID | 只读，不需回滚 | 缓存缺失/损坏≠无规则；回环等不可用 | 失配缓存、回环/无效地址及测试规则快照 |
| 现场处置日志 · [log_path / record / done](../../third-party/LovelyWinInspect/src/actions.rs#L13-L47) | 工作区/本机配置目录写权；文件系统／chrono／log | 绑定 runId、主机、用户、目标与授权前后状态 | 追加原日志；新审计需区分动作和落盘失败 | 上游日志失败可静默；动作成功不是审计成功 | 只用合成日志及只读/满磁盘注入，不触发真实处置 |

### 模式与授权（PLAN §7.3）

1. **只读案件：** 允许浏览报告、独立派生研判、导出或复制已显示字段；文件预览与哈希只能针对已登记只读检材。禁止从报告的 PID、路径、注册表位置、IP 或任务名启动本机 shell、重新解析为本机目标或调用处置端口。
2. **现场采集：** 明示当前 Windows 目标与采集身份，可用配置限定读源与工作目录。采集 worker 不注册 WI14 路由，也不承接 GUI 自动采集、自动更新、UAC 重启或图形失败回退；若要读已有处置日志，须显式授权读且标明来源。
3. **现场处置：** 独立入口/进程和权限，不默认启用。只有当前目标在线重核、操作者显式确认、目标绑定及合适的备份路径均成立才可进入执行；禁止原证据根。请求用已绑定目标引用，不接收任意 shell 命令或把离线提示直接转动作。执行后按项核对实际状态，区分无变化、已请求、完整成功、部分成功、失败及不可确认；回执记录主机、身份、前后状态、备份、未清理项和审计落盘结果。恢复是独立操作，不能用一条成功提示覆盖失败或残留。

## Worker 拆分与协议（PLAN §7.2）

| 耦合点 | 固定源码 | 最小拆分 |
| --- | --- | --- |
| 单 binary／无条件 GPUI | `Cargo.toml` 的 `[[bin]]`／`gpui=0.2.2`；`main.rs:1–15,134–217`（补丁后）含 GUI 子系统、显式 GPUI 初始化、启动前探测及 GUI 失败回退 | 保留原 bin 和默认 GUI 行为；可选 `gui` 管 GPUI、theme、窗口和 UI；增 console 入口调用共享 library，不靠运行时 `--json` 跳过链接 |
| `assets`／资源编译 | `assets.rs:90–115`，`report.rs:317–327` 读小 logo；`build.rs:3–19` 同时设 `has_logo` 和编译 Windows EXE 图标 | 将报告 logo 字节/可选资源搬到 GPUI 无关模块，保留 HTML 渲染语义；图形图标资源只在 GUI 构建编译 |
| `fallback` 混合采集和窗口 | `fallback.rs:26–125` DXGI/D3D，`129–146` 阶段循环，`148–228` 控制台/消息框/ShellExecute 打开浏览器 | 只提取阶段循环及进度 sink；壳留交互回退和浏览器；`--report` 单独兼容，不能作为 worker 的离线入口 |
| `settings` 与启动顺序 | `settings.rs:27–91` 用 `report::ExportOptions`、APPDATA、默认自动扫描/更新；`main.rs:171–177` 在 headless 前读 settings，但 `headless` 自己默认 30 天 | 分离运行参数、用户 GUI 偏好、路径解析；固定兼容适配器继续指定自己的默认一天，不改变旧 CLI 30 天行为 |
| `report` 同时有纯投影和宿主读 | `report.rs:48–162,201–267,317–444`；`actions::log_path` 依赖 settings，文本/任务 XML 与 EVTX 仍读现场 | 纯 HTML/CSV/JSON 渲染只接受快照，收集附件走显式现场端口；用注入日志输入标明来源，避免为复制日志而链接动作执行 |
| `analysis` 和采集时钟 | `analysis.rs:156–157,535–648` 用当前时间构造回溯；`collect/mod.rs:26–27` 每阶段计算窗口 | W1 保持现有解析/过滤语义；W3 给离线研判绑定原报告参考时钟和规则版本，另存派生结果，不在本机重跑 `baseline::run` |
| 平台与动态 UI | `collect/fsbrowse.rs`（Windows 元数据及 ToolHelp）、`ui/extras.rs:54–100`（预览/模块异步）、`ui/fileman.rs:351–447`、`ui/menu.rs:166–265`；`update.rs:63–128` 是外部版本查询 | 动态能力经独立、显式的只读或处置端口拆分；网络更新留旧壳/另行授权；Windows 平台 API/Provider 依赖不会因不链接 GPUI 自动消失 |

**判断：可用 Cargo features＋新增入口为主，但不能只改清单和加一个 `main`。** 还要切出混合模块、移除报告对图形 assets 的直接引用，并隔离配置／报告的宿主读取与动作依赖。先用最薄补丁保持解析、阈值和模型投影，另列诊断与安全边界的有意差异。WinTrust 编录、WDK、WinEvent、CIM、ACL 和 Windows 最低版本仍需校验；不承诺旧 Server。当前 Linux 只有 Linux Rust target：可做源控、纯解析/规则合成、契约/适配器进程夹具、报告快照差分；若准备 Windows target 和匹配的 MSVC/SDK 链接工具，可加只编译/PE 依赖核对，仍不能替代 Windows 加载、链接产物运行和现场验证。本轮没有进行交叉构建。

**选用“结果文件权威 + 专用进度流”。** 现有 `--json` stdout 混阶段文字和完成提示，`collector.ts` 跨块识别，正式内容读取独立 JSON。W1 保留旧路径；新 console worker 在受控 runDir 发布完整结果文件与版本化诊断旁车（不入源目录），stdout 只输出单行结构化进度/终态引用，stderr 留诊断；旧日志保留原字节。事件信封建议包含 `protocolVersion, runId, seq, stage, kind, elapsedMs` 和可选计数；终态带结果文件相对路径、大小/摘要及 `complete/partial/failed/cancelled`。只有关联正确且文件回读成功才登记结果；非零且有可信报告可为部分，缺报告或序列错误不能冒充成功，取消不得自动导入残留。逐源区分无记录、访问拒绝、通道不存在、截断和解析失败，不把 Done 或整数计数解释为覆盖百分比。

## 分批实施与阻塞条件

| 批次 | 入口与产物 | Linux 可先做／Windows 必验 |
| --- | --- | --- |
| **W1 骨架和结构化输出** | 独立 console binary、无采集版本/能力入口；共享实采入口、独立结果文件和诊断流；旧 `CollectorPort` 启用兼容适配器，不换默认产物直到通过 | 源分层、纯契约、JSON/分帧/半文件/非零/取消/进程退出的合成 IPC；Windows x64 MSVC/SDK、原 GUI 与 console 的 Release/依赖/实际标准流及自身子进程关闭 |
| **W2 逐源采集** | WI01–WI09、WI11 的受限只读源；按源返回已读取、不可读、未知、不适用/截断；UI 动态查询绑定现场身份或已登记检材 | 合成 XML、注册表/权限诊断夹具、PE、解析和源投影差分；Windows 检查普通/提升令牌，授权 SYSTEM 场景单列；Security/Defender/WMI/Task/etc. 实际通道、不同版本、访问拒绝证据；模块宽度/reparse/ADS/文件时间及真实 provider |
| **W3 研判和导出** | 规则版本与原报告参考时刻、独立派生研判、只读重导出；W2 现场附件及 EVTX 分项结果 | 固定时钟，正/负阈值、重复和时间线，CSV/HTML 及不可信输入；Windows 在隔离测试机验文本、任务 XML、整通道 EVTX 及写失败；保存 EVTX 与独立参照另验 |
| **W4 独立处置** | 三模式隔离、授权确认、无写预检、逐对象结果和恢复记录；按进程、配置、任务、防火墙、文件分步启用 | Linux 仅验证协议、授权拒绝和合成端口，不执行处置；Windows **可重置 VM** 上用专属无害对象及预先核验的快照，验证错对象、权限拒绝、部分成功、回退失败/恢复和日志落盘 |

**需要提供：** 一台可复位的 Windows x64 测试 VM（可提供普通/管理员令牌，若纳入 SAM 等覆盖则提供明确授权、隔离的 SYSTEM 测试条件），以及可用的构建工具链、代表目标系统（客户端／Server、域或非域按范围）的合成数据。需要脱敏或合成的 EVTX/XML 与事件启用/禁用样本、WMI/任务/策略/PE/ADS/卷影夹具；WI14 使用可恢复 VM 中的自有进程、服务、任务、注册表值、私有网段规则和无害文件。缺失条件保持 `blocked`，不从用户原始案件取样或在生产机验证。

## 登记与核查

此清单独立采用现有 `register.json` 字段形状；`status`、源范围和 `evidenceRefs` 作为计划扩展，`evidence` 仅复用已有引用 ID。没有改动 `register.json`、`requirements.json`、政策锁或固定 600 条验收登记。若后续纳入发布门禁，应另行审定 ID 对照及每条场景的样本、平台、产物身份和证据级别，再通过政策版本迁移；不能直接把本表状态导入为发布验收。
