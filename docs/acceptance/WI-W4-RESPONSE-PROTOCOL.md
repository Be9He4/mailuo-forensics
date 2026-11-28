# WI W4：现场处置授权、审计与原生协议

**W4-2A 当前进度：生产只读入口与 Electron 合成闭环通过，原生确认动作未完成。** 正式 Windows 包的「现场处置」独立页面可核对主机和锁定程序；在原生端提供真正的目标签发、预检与执行之前，页面不会启用动作。WI14 19 项真机矩阵全部留待 VM-3B。

## 三模式与授权

| 模式 | 可用入口 |
| --- | --- |
| 只读案件（默认） | 通过现有案件路径浏览报告、W3 研判和重导出；禁止 `response.*`，返回 `WI_RESPONSE_MODE_FORBIDDEN`。 |
| 现场采集 | 独立 Worker 保持原协议及 `responseActions: false`。可显式使用 `response.readAudit` 读取既有审计，不允许获取处置目标或派发动作。 |
| 现场处置 | 由主进程维护会话，不接受调用方自报模式。生产当前只配置无写的主机检查；合成端口由测试入口注入。 |

应用服务和 Electron IPC 均检查模式。退出处置、导航切换以及关闭或归档案件时撤销会话；应用退出等待正在处理的处置请求及审计收口。没有从离线报告到本机目标的转换。

### 从主机核对到审计

[`wininspect-response.ts`](../../packages/contracts/src/wininspect-response.ts) 定义严格传输契约。[`ResponseApproval`](../../packages/modules/response/src/approval.ts) 在主进程约束顺序：

1. 操作者确认主机、令牌及锁定 EXE 摘要；进入会话时重查，任何字段不符即拒绝。
2. 预检只接收会话 ID、动作和后端签发的目标引用。显示影响、权限、可逆性、计划备份、有效期及前状态。
3. 操作者通过弹窗核对指纹。执行请求只提交会话 ID、预检 ID 和指纹；同一快照只派发一次，并发、过期或指纹不符不派发。
4. 执行端口须复核目标身份，然后回读实际状态。终态为 `no_change`、`requested`、`succeeded`、`partial`、`failed` 或 `unconfirmed`。派发后若未取得匹配回执，记为 `unconfirmed`，不重试。

Explorer 定位会启动本机进程，Regedit 定位还会修改 HKCU `LastKey`，均归入需确认动作。原生动作接入时须遵循 [WI14 身份与补救矩阵](WI-INVENTORY-0.10.0.md#wi14动作身份恢复与部分成功)；不要重用只凭 PID、路径或显示名直接执行的旧 GUI 调用。

### 审计文件

处置记录保存在工作区固定的 `response-audit.jsonl`，不变更 SQLite schema v10。每行含 `runId`、模式、预检及动作回执；主机、前后状态、原始时间、备份摘要及残留项在结构化字段中。文件适配器拒绝重解析点及硬链接，串行追加完整行并同步文件；审计写失败返回 `auditPersisted: false`，独立于动作终态。

`response.readAudit` 支持按 `runId` 查询或读取已有记录。界面显示来源文件、主机和结构核验状态。文件缺失与末行不完整、无效 JSON、记录不匹配或重复 ID 分开报告。结构核验检查的是记录格式和预检／回执配对，不提供外部签名或防篡改证明。

## 独立原生 Console PE

`LovelyWinInspectResponse.exe` 由第 26 份补丁新增，通过 `cargo build --release --locked --no-default-features --bin LovelyWinInspectResponse` 构建。不注册到采集 Worker 或旧 GUI。Windows 生产构建在 `MAILUO_WI_REQUIRE_NATIVE=1` 时验证并复制锁定产物到 `dist/native/win32-x64/`；原生适配器每次调用前按锁值验证，固定参数数组且 `shell: false`。

| 已实现命令 | 返回 |
| --- | --- |
| `--describe` | 单行 JSON：协议 `wininspect-response-json` 1.0.0、上游提交、平台、子系统与实际能力。当前 `confirmedActions: []`。 |
| `inspect` | 主机名、主机 ID、用户 SID、令牌完整性／提权状态、自身 SHA-256。 |
| `sha256 <文件>` | 同一句柄流式计算、文件 ID 和卷序列号；2 GiB 上限，拒绝重解析点及读中变化。应用适配器另排除登记证据、工作区、程序和桌面配置路径。 |
| `blockable-ip <地址>` | 规范 IP 或不可操作；IPv4 映射的回环同样拒绝。 |
| `quarantine-list <目录>` | 区分缺失索引、格式损坏、正常索引和孤立／缺失副本。只核对索引与目录成员，对副本字节返回 `contentVerified: false`。 |

非法命令或参数个数退出 2 且没有 stdout；读取或核验失败退出 1。原生 `targets`、`blocked-ips`、15 个确认动作的 `preflight`／`execute`、对象级回读和相应 Rust 测试仍未实现；生产动作因此保持关闭。

## 验证记录

[W4-2A 验证索引](../../.work/w4-2a-20261128/w4-2a-result.json) 汇总独立 PE、无写探针、补丁回放、生产拒绝与 Electron 45.0.0 合成闭环。合成路径覆盖主机核对、目标选择、无写预检、二次确认、`partial`、审计落盘及故障分报、采集模式只读回看；未变更真实 Windows 处置对象。
