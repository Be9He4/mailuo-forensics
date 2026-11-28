# WI W4：现场处置授权、审计与原生协议

**W4-2B：15 个原生确认动作与生产端口开发及合成验证完成，已具备 VM-3B 隔离提权真机验收条件。** 默认仍为只读案件模式。本阶段未提权、未调整 VM 共享盘，也未执行真实 Windows 处置；WI14 真机写矩阵为 **0／19，未运行**。

## 三模式与授权

| 模式 | 可用入口 |
| --- | --- |
| 只读案件（默认） | 通过现有案件路径浏览报告、W3 研判和重导出；禁止 `response.*`，返回 `WI_RESPONSE_MODE_FORBIDDEN`。 |
| 现场采集 | 独立 Worker 保持原协议及 `responseActions: false`。可显式使用 `response.readAudit` 读取既有审计，不允许获取处置目标或派发动作。 |
| 现场处置 | 主进程用锁定的 `LovelyWinInspectResponse.exe` 核对主机、令牌及程序摘要，再开放本机会话。不接受调用方自报模式；合成端口只由测试入口注入。 |

应用服务和 Electron IPC 均检查模式。退出处置、导航切换以及关闭或归档案件时撤销会话；应用退出等待正在处理的处置请求及审计收口。没有从离线报告到本机目标的转换。

### 从主机核对到审计

[`wininspect-response.ts`](../../packages/contracts/src/wininspect-response.ts) 定义严格传输契约。[`ResponseApproval`](../../packages/modules/response/src/approval.ts) 在主进程约束顺序：

1. 操作者确认主机、令牌及锁定 EXE 摘要；进入会话时重查，任何字段不符即拒绝。
2. 从实时目标库存选择，或用「选择本机文件」打开系统文件选择器。主进程和原生程序各自核验文件；登记证据、工作区、程序和桌面配置目标不可处置。预检只接收会话 ID、动作和原生签发的引用，显示影响、权限、可逆性、备份、有效期及前状态。
3. 操作者通过弹窗核对指纹。执行请求只提交会话 ID、预检 ID 和指纹；同一快照只派发一次，并发、过期或指纹不符不派发。
4. 执行端口须复核目标身份，然后回读实际状态。终态为 `no_change`、`requested`、`succeeded`、`partial`、`failed` 或 `unconfirmed`。派发后若未取得匹配回执，记为 `unconfirmed`，不重试。

Explorer 定位会启动本机进程；Regedit 定位先备份 HKCU `LastKey`，再写入并回读，单列启动结果。两者收到启动回执后标为 `requested`，不据此宣称窗口已定位。其他动作遵循 [WI14 身份与补救矩阵](WI-INVENTORY-0.10.0.md#wi14动作身份恢复与部分成功)。任务 XML、规则及 LastKey 的备份和隔离存储位于工作区 `response-state/`。

### 审计文件

处置记录保存在工作区固定的 `response-audit.jsonl`，不变更 SQLite schema v10。每行含 `runId`、模式、预检及动作回执；主机、前后状态、原始时间、备份摘要及残留项在结构化字段中。文件适配器拒绝重解析点及硬链接，串行追加完整行并同步文件；审计写失败返回 `auditPersisted: false`，独立于动作终态。

`response.readAudit` 支持按 `runId` 查询或读取已有记录。界面显示来源文件、主机和结构核验状态。文件缺失与末行不完整、无效 JSON、记录不匹配或重复 ID 分开报告。结构核验检查的是记录格式和预检／回执配对，不提供外部签名或防篡改证明。

## 独立原生 Console PE

`LovelyWinInspectResponse.exe` 由第 26 份补丁新增、第 27 份补丁扩展，通过 `cargo build --release --locked --no-default-features --bin LovelyWinInspectResponse` 构建。不注册到采集 Worker 或旧 GUI。Windows 生产构建在 `MAILUO_WI_REQUIRE_NATIVE=1` 时验证并复制锁定产物到 `dist/native/win32-x64/`；原生适配器每次调用前检查 EXE 全路径重解析点和锁定 SHA-256，使用固定参数数组、`shell: false` 和严格响应 schema。所有文件动作另用 `file-attributes.exe` 核对目标路径；还原时也核对待创建目标的父路径和隔离副本。

| 已实现命令 | 返回 |
| --- | --- |
| `--describe` | 协议 `wininspect-response-json` 1.0.0、上游提交、平台、子系统、15 个 `confirmedActions` 和 5 个 `readActions`。 |
| `inspect` | 主机名、主机 ID、用户 SID、令牌完整性／提权状态、自身 SHA-256。 |
| `targets` | 实时进程、服务、任务、支持的 Run 键、TCP 远端 IP、可读取的进程映像与可还原副本；返回 UUID、动作和库存警告。单次 CLI 探针中的引用不能跨进程使用。 |
| `blocked-ips [处置状态目录]` | 独立返回 Windows 防火墙 ActiveStore 和 PersistentStore 的封禁规则，以及当前工作区的本地缓存。规则记录 ID、归属、方向、作用范围及规范单地址；不能归约为一个 IP 的规则保留原范围。缓存只与当前主机及用户的自有持久规则对账，失配分列为 `cacheOnly`／`systemOnly`。无状态目录参数或缓存不可读时，库存仍可读取，对账标为不可用。旧 GUI 的缓存不用于授权或判定规则归属。 |
| `sha256 <文件>` | 同一句柄流式计算、文件 ID 和卷序列号；2 GiB 上限，拒绝重解析点及读中变化。应用适配器另排除登记证据、工作区、程序和桌面配置路径。 |
| `blockable-ip <地址>` | 规范 IP 或不可操作；IPv4 映射的回环同样拒绝。 |
| `quarantine-list <目录>` | 区分缺失索引、格式损坏、正常索引和孤立／缺失副本。只核对索引与目录成员，对副本字节返回 `contentVerified: false`。 |

独立 CLI 只读命令每次输出一行 UTF-8 JSON；非法命令或参数个数退出 2 且没有 stdout，读取或核验失败退出 1。生产用 `--session` 启动独立原生进程，以每请求一行 JSON 的私有管道发送 `targets`、`pick_file`、`preflight` 和 `execute`。原生进程持有带类型的身份快照，刷新库存撤销旧引用，预检有效期 90 秒，确认消耗本次预检。只有系统选中的文件路径能作为发现线索交给原生进程；预检和执行均不接收对象选择器或命令文本。

进程、文件、注册表和服务使用 Windows 句柄或键；计划任务和防火墙通过随 EXE 编译的固定 Windows provider 调用，不执行操作员提供的命令。Run 目标限 HKLM 32／64 视图和当前用户的显式 Run 键，不将 RunOnce 或策略 Run 映射到 StartupApproved。防火墙按自有规则 ID 和所有者标志逐方向复核，仅移除匹配的自有规则。隔离与还原核对主数据摘要，保留属性，不恢复 ACL、ADS 或时间。

## 验证记录

[W4-2B 验证回执](../../.work/w4-2b-20261128/w4-2b-result.json) 汇总第 27 份补丁、锁定程序、27 项 Rust 单元／合成测试、只读原生探针和 Electron 45.0.0 验证。Rust 合成矩阵覆盖 15 个动作的授权、身份漂移拒绝和回执配对；动作专项测试另覆盖备份失败、规则所有权及单向残留、缓存对账、服务停止回读、Run 键范围和隔离文件检查。生产端口实测取得实时库存、任务 XML 身份和无写预检指纹，并在确认窗口取消；合成端口验证回执显示、`partial`、审计故障单列和采集模式只读回看。三个桌面探针均为 0 个页面错误；离线报告无处置快捷入口。

**VM-3B 部分验证（2026-11-28，`main` 的 `22af121`）：** 强制原生构建的 Electron 45.0.0 在只读案件模式拦截了 10 个处置 IPC 请求，合成离线报告 SHA-256 前后一致，未暴露报告处置快捷入口。合成端口通过三模式门禁、二次确认、`partial`、审计失败分报和采集模式审计回看；两个桌面探针均无页面异常。强制原生 `pnpm check`（609 通过、3 跳过）、固定上游校验及 27 份补丁 CRLF 回放均通过。执行端仍为普通令牌，`net use` 仍列出不可用的 VMware `Z:` 映射；管理员处置闭环和 WI14 真机矩阵未运行（0／19），未创建真实处置哑对象。 [回执和截图索引](../../.work/vm-wi-w4-response-20261128/vm-3b-200020831/vm-3-acceptance.json)

VM-3B 操作者应在可回滚、未挂载宿主共享的隔离 VM 中，用提升的令牌核对同一锁定 EXE；按 WI14 矩阵使用专属测试对象，逐项保留前后状态、备份、回执和回滚证据。W4-2A 历史证据见[原验证索引](../../.work/w4-2a-20261128/w4-2a-result.json)。
