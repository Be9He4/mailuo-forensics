# 脉络智证一体化取证软件完整开发计划

版本：1.0
编制日期：2026 年 10 月 25 日
文档用途：产品范围、架构决策、开发拆解、后端复现验收及 Codex 执行依据。
状态：开发前计划，尚未实施、编译或完成兼容性验证。

## 1 项目结论与设计约束

建设一款 Windows 优先的一体化电子数据取证桌面软件。以 LovelyCarve 和 LovelyWinInspect 的固定源码版本为后端能力基线，统一案件、检材、任务、搜索、时间线和报告；重新设计具有独立视觉风格的专业工作台，后续扩展微信、内存及跨检材关联分析。

采用 Electron、Vue 3、TypeScript 和 Node.js 开发主应用。为优先满足完整复现要求，保留并封装原项目的 Rust 解析器、采集器及必要原生组件。这里的 Node.js 路线是主应用和业务层统一，不表示所有底层功能都用纯 JavaScript 重写。

用户原话中的“低内聚、高耦合”与“方便后续改进”的目标冲突。本计划按后者理解，采用**模块内部高内聚、模块之间低耦合**：一个模块负责一组完整业务，模块通过稳定接口协作，可以独立改进和替换。此处是明确的架构解释，不应在实现中反向采用低内聚、高耦合。

### 1.1 必须遵守的要求

1. 完整复现固定版本已存在的后端能力；不能以新界面、部分 CLI 接入或几项演示替代完整交付。
2. 保留原能力的适用范围、输入输出语义和已知限制；不把“格式可识别”写成“全部格式变体完整支持”。
3. 可借鉴页面信息架构，但导航、布局细节、组件、图标、配色、品牌及交互需要独立设计。
4. 主应用使用 TypeScript／Node.js；原生能力通过适配器访问，业务代码不直接依赖某个上游项目的内部类型。
5. 原始检材只读，工作数据和导出结果独立保存；现场采集行为及其系统影响应记录。
6. 全部功能应有实际入口；处置、挂载、OCR 等能力不能因接入较难而静默遗漏。
7. 基础分析离线可用；联网更新、模型下载或外部 AI 服务为单独配置的功能。
8. 优先本地模块化架构，不在第一版引入微服务、消息中间件、Kubernetes 或多机数据库。

### 1.2 “完美复现”的可验收定义

“完美复现”作为目标，落实为：固定基线、逐项盘点、契约一致、差分比对、异常验证和可追溯报告。不能承诺所有未知真实样本上的绝对等价。

| 维度 | 验收要求 |
| --- | --- |
| 能力完整性 | 基线中每项有效能力都有映射、入口、实现方式和验证状态，无无故漏项 |
| 输入语义 | 参数、默认值、编码、时间范围、权限前提及路径解释明确对应 |
| 输出语义 | 文件内容、关键字段、来源范围、计数、时间角色和不完整标识不丢失 |
| 行为一致性 | 取消、暂停、恢复、会话卸载、锁定、资源释放和导出策略分别核对 |
| 错误一致性 | 权限不足、损坏、短读、缺段、缺依赖等有明确结果，不伪装为成功 |
| 复现证据 | 每项有测试编号、样本哈希、运行环境、结果差异和验收记录 |

上游路线图里的未实现功能不计入既有能力。原项目缺陷不必照搬；修复时保留原行为记录、变更理由及对照结果。原生原始数据保留，统一层可以增加字段，不能无说明地改写其含义。

## 2 源码基线与核查范围

### 2.1 本次锁定的上游版本

| 项目 | 固定提交 | 核查入口 |
| --- | --- | --- |
| LovelyCarve | `cf727b2bb09002e2513762cf3989cd3bccf0d8f8` | README、后端注册入口、CLI 目录、格式说明、插件协议 |
| LovelyWinInspect | `525087c48a96967705936ed2de3c736385e69931` | README、main.rs、model.rs、actions.rs；另参考研判与旧系统规划 |

本次已通过 Git 远端查询确认提交，并读取固定提交下的核心资料。没有进行源码全量审计、构建、运行、所有依赖核验或逐格式测试。后续开工必须获取固定提交的完整源码，读取仓库约定，再补齐构建与验证记录。

LovelyCarve 固定提交的 `src-tauri/src/lib.rs` 包含 **153 个 `commands::` 后端注册入口**；CLI `commands.toml` 包含 **174 项命令目录条目及 7 项 superseded 映射**。两者统计口径不同，不能相加得到功能数量，也不能直接当作测试通过数量。附录列出 153 个入口及 CLI 映射。

### 2.2 开工必须冻结的材料

- 两个上游主仓库的提交、源码归档哈希、许可文本和本地补丁。
- LovelyCarve 插件子模块在该提交中的准确 gitlink；本次尚未解析该 gitlink，不能用子模块最新 main 代替。
- Cargo.lock、前端锁文件、vendor 补丁、OCR 模型与可选运行库。
- Electron／内置 Node／构建工具／原生插件 ABI 对应关系；开发 CLI 所用 Node 版本单独记录。
- 原项目标准构建与完整可选功能构建的配置区别。
- Dokany 等驱动依赖、所需权限和目标系统版本。

上述材料记录在 `baseline.lock.json` 和 `third-party/`。文档中的 main 链接仅便于阅读，验收以固定提交为准。

## 3 产品边界与版本策略

### 3.1 最终产品范围

最终产品包含案件管理、现场采集、磁盘与逻辑检材分析、恢复、应用数据分析、统一时间线、关联分析、调查笔记、报告及扩展管理。采集程序可在目标 Windows 独立运行，生成证据包后导入分析端。

### 3.2 三类交付版本

| 版本 | 目标 | 不能宣称的内容 |
| --- | --- | --- |
| 技术验证版 | 确认 Electron 与两个原生引擎的通信、会话、结果导入和打包 | 不宣称完整复现 |
| 竞赛演示版 | 形成完整案件流程和若干特色场景，可清楚展示已有与未完成能力 | 不把演示闭环冒充全量后端完成 |
| 完整复现版 | 固定基线全部有效能力接入并满足功能矩阵的验证要求 | 不宣称超出原格式限制的支持能力 |

后续增强版在完整复现能力上增加微信专项、跨检材关联、智能编排和新插件。增强与复现分开编号，避免新增功能掩盖基线缺口。

### 3.3 首期系统支持

Windows 11 x64 为主，Windows 10 x64 作为兼容目标，具体最低构建版本由 P0 实测冻结。Windows Server 单独列入矩阵。Linux／macOS 不属于首期桌面验收范围；某 CLI 可跨平台不代表整体产品已跨平台。

LovelyWinInspect 当前无界面模式仍存在编译依赖和操作系统 API 边界，不能把“无窗口”理解成“已兼容旧 Windows”。旧系统支持作为独立工程项评估。

## 4 全量功能矩阵

优先级决定实施顺序，不决定是否从完整复现版删除。下表是功能族；P0 必须继续展开到具体命令、格式变体、采集项、处置动作和测试场景。

### 4.1 LovelyCarve 能力族

| 编号 | 能力族 | 复现范围及关键验收点 |
| --- | --- | --- |
| LC01 | 案件管理 | 创建、打开、关闭、登记、锁定、移除、检材关联、索引复用、源缺失状态及审计；明确移除登记与删除数据的区别 |
| LC02 | 镜像容器 | RAW／分段 RAW、E01／Ex01、AD1、VMDK、VHD／VHDX、QCOW2、VDI、PHDI、DMG、PMFX、LDBK、BIN／CUE、HDR1／UBI；按基线限制逐项测试 |
| LC03 | 逻辑检材 | 文件夹、TAR／TAR.GZ、ZIP、7z、Android／小米备份、Docker／OCI、iOS 本地备份、BCP；保留容器与逻辑文件身份 |
| LC04 | 分区与卷 | GPT、MBR／EBR、APM、BSD、LVM2；边界、校验、主备信息和多卷身份 |
| LC05 | RAID | mdadm、Intel IMSM、SNIA DDF；基线中的阵列级别、手工组装、自动识别、降级与成员缺失处理 |
| LC06 | 文件系统 | NTFS、ext2/3/4、FAT、exFAT、APFS、HFS+／HFSX、Btrfs、ZFS、XFS、ReFS、UFS、SquashFS、ISO 9660；分别保留支持边界 |
| LC07 | 加密及快照 | BitLocker、LUKS、VeraCrypt、FileVault 2、加密 iOS 备份、VSS；元数据、解锁、派生视图和清理 |
| LC08 | 浏览及来源 | 树、分页、排序、筛选、递归、目录统计、删除项、流、符号链接、元数据节点、逻辑与物理来源映射 |
| LC09 | 文件读取预览 | 完整、流式、范围读取；文本、十六进制、图片、音视频、PDF、Office、归档等；大文件及临时文件生命周期 |
| LC10 | 结构化预览 | SQLite／WAL／删除记录、Realm、PE／ELF／Mach-O／GGUF、CSV、ZIP 成员、Vim swap 等注册能力 |
| LC11 | 搜索 | 多编码、关键词、正则、删除项及未分配空间、命中偏移、上下文、去重、历史和导出 |
| LC12 | 时间线与日志 | 文件时间、插件事件、NTFS USN、已注册 ext4 journal 能力；范围、分页、导出及原始时间语义 |
| LC13 | 恢复 | 基线支持的删除文件恢复、丢失分区识别、14 种签名雕刻、扫描历史、暂停、继续、取消、来源及哈希报告 |
| LC14 | 校验及导出 | MD5、SHA-1、SHA-256、SM3、E01 采集哈希；文件／目录／ZIP／RAW／解密镜像导出，坏区、短读、覆盖策略 |
| LC15 | 只读挂载 | 挂载、卸载、挂载点、相关共享入口；依赖、权限、并发读取、只读语义和异常退出清理 |
| LC16 | 插件系统 | `.lcpkg` 安装／卸载、LPP v2、C ABI v1、独立宿主、schema 检查、结果与运行审计、现有 linuxinfo 插件 |
| LC17 | 调度及分析 | 系统识别、自动任务、任务创建／取消／重启、结果树、分页记录、详情及旧记录只读查看 |
| LC18 | CLI 与会话 | 174 项目录条目、7 项替代映射、原始字节输出、JSONL／常驻会话、命令发现、文档查询及错误语义 |
| LC19 | 可选能力 | OCR、二维码及其依赖、CPU 回退或基线对应行为；轻量构建的禁用结果和完整构建的启用结果分别测试 |
| LC20 | 配置及时区 | 案件／检材／会话显示设置、IANA／固定偏移、原始 TZif、未知时区和冲突回退；不改写证据原始时间 |

LC06 的格式名只代表纳入复现核对，不代表完整支持全部特性。例如 APFS 加密和历史浏览、文件系统孤儿扫描等以原专题的边界为准。原时间线投影与增强时间线分开保留，不无说明地改变原结果。

### 4.2 LovelyWinInspect 能力族

| 编号 | 能力族 | 复现范围及关键验收点 |
| --- | --- | --- |
| WI01 | 主机及采集上下文 | 系统、启动时间、时区、网卡、域、管理员状态、采集开始结束和阶段状态 |
| WI02 | 进程及模块 | PID、父子关系、路径、命令行、用户、启动时间、风险依据、模块及签名检查 |
| WI03 | 网络 | TCP／UDP、IPv4／IPv6、监听与外联、进程关联、DNS 缓存、ARP／邻居表、网关异常提示 |
| WI04 | 持久化 | 基线中的 25+ 类位置，含 Run、服务、任务、WMI、COM、LSA、根证书等；每个子项独立盘点 |
| WI05 | 账户及会话 | 账户、RID、组、隐藏账户、当前会话、登录来源和暴力破解聚合 |
| WI06 | 事件日志 | Security、System、RDP、PowerShell、Defender、任务、WMI、BITS、WinRM 等已实现事件范围 |
| WI07 | 文件活动 | 新增可执行文件／脚本、Web 变更、Prefetch、BAM、最近访问、软件、USB、Hosts、PowerShell 历史、ADS |
| WI08 | 注册表取证 | UserAssist、ShimCache、MuiCache、MRU、网络、共享、Office、工具及敏感变更等实际实现项 |
| WI09 | 基线核查 | 已实现的 100+ 项账户、审计、日志、安全选项、网络服务和系统防护检查，保留未知与不适用状态 |
| WI10 | 研判引擎 | 风险等级、理由、发现、ATT&CK 战术映射、聚合和时间线；保留基线规则版本 |
| WI11 | 文件管理及预览 | 隐藏／系统文件、搜索、文本／十六进制／PE 预览、熵及导入信息；需继续检查是否位于 UI 内部 |
| WI12 | 导出及标注 | HTML、JSON、CSV、EVTX、文本证据、SHA256 清单、标签、备注、采集不完整提示和处置日志 |
| WI13 | 无界面及配置 | `--json`、`--days`、`--export`、`--evtx`、报告生成、设置和更新查询等有效能力 |
| WI14 | 处置 | 结束进程、恢复隐藏属性、禁用启动项、服务／任务操作、防火墙封禁与解除、隔离与还原、定位及哈希；按 actions.rs 和 UI 调用点补全 |

注意：`--json` 能采集和导出，不代表 WI14 全部动作已提供 CLI；`--page`、`--tab`、`--open` 等旧窗口路由在新界面提供等价导航，但不要求保留旧窗口。离线 JSON 导入及多主机汇总若属于上游路线图，应列为本项目新增功能，不能算作上游已有实现。

### 4.3 自主扩展模块

| 编号 | 模块 | 实施范围 |
| --- | --- | --- |
| EX01 | 微信专项 | 明确支持的版本、账号识别、密钥提取接入、数据库副本解密、联系人／聊天／附件解析与来源定位 |
| EX02 | 跨检材关联 | 文件哈希、账号、路径、时间等多种关联；保留关联依据、歧义和冲突 |
| EX03 | 调查工作区 | 调查篮、证据引用、笔记、标签、关系图、工作区恢复 |
| EX04 | 自动工作流 | Windows 快速取证、微信专项、文件恢复等模板；依赖、错误和取消可见 |
| EX05 | 内存分析 | 通过适配器接入内存采集／离线分析能力；不能用进程快照替代完整内存取证 |
| EX06 | 智能辅助 | 本地或可选外部模型做候选提取、任务建议和报告草稿，保留证据引用与人工复核 |

## 5 总体技术架构

### 5.1 主架构

采用**模块化主应用加独立引擎进程**。领域模块在本地协作，底层解析与采集进程承担重任务及原生调用。

```mermaid
flowchart TD
    UI["Vue 工作台"] --> BR["Electron 受控桥接"]
    BR --> APP["Node.js 应用服务"]
    APP --> DOMAIN["案件 检材 任务 分析模块"]
    DOMAIN --> PORT["版本化端口与适配器"]
    PORT --> LC["LovelyCarve 固定版本引擎"]
    PORT --> WI["Windows 采集与处置引擎"]
    PORT --> EX["新增应用及内存插件"]
    DOMAIN --> DATA["应用库 来源引用 派生结果"]
```

图中每个节点代表职责边界，不要求每个节点都是一个服务或操作系统进程。

### 5.2 技术选型

| 层次 | 选择 | 决策理由 |
| --- | --- | --- |
| 桌面 | Electron | 统一桌面运行时、窗口、文件选择和进程管理 |
| 前端 | Vue 3、TypeScript、Vite | 沿用熟悉的组件开发方式，独立实现视觉及交互 |
| 状态 | Pinia | 管理视图状态，结果大表通过查询获取，避免全量常驻状态 |
| 样式 | CSS variables、设计令牌、自有组件 | 可替换主题，避免各模块自行堆样式 |
| 应用层 | Node.js、TypeScript | 案件用例、任务编排、结果归一化、导出协调 |
| 运行校验 | JSON Schema 及统一验证器 | 接口在进程边界实际验证，不能只靠 TS 类型 |
| 应用数据库 | SQLite，访问经 Repository | 本地部署、事务、分页和索引；驱动在 P0 核验 Electron ABI |
| 搜索 | SQLite FTS5 配合专用证据搜索引擎 | 应用记录与证据原始字节搜索分层处理 |
| 原生接入 | CLI／JSONL／专用 worker 优先 | 保留隔离与重用；仅在实测必要时评估 Node-API |
| 单仓库 | pnpm workspace | 统一依赖、边界和检查，暂不引入额外构建编排平台 |
| 自动验证 | Vitest、契约测试、原生测试、桌面端到端测试 | 优先验证数据正确性和真实流程 |

具体版本在 P0 选择受支持版本并锁定。Electron 使用其内置 Node，不能假定与开发机单独安装的 Node 完全相同。Cytoscape.js／ECharts 等可作为图分析组件候选，待原型验证后冻结，不作为必须依赖。

### 5.3 两种“全部 Node.js”路径的决策

本计划选择 TypeScript 主应用＋原生引擎。若后续要求所有自有业务代码均为 TS，可以遵守；但上游 Rust 代码、驱动及系统 API 桥接仍是依赖。

若进一步要求彻底移除 Rust 并纯 JS 重写两个后端，应另开“引擎重实现”项目：逐格式移植、性能与字节级差分验证、系统 API 和驱动桥接重新评估。该工作不纳入本计划工期，也不能同时承诺沿用本计划的完整复现进度。

## 6 模块边界与依赖规则

### 6.1 模块划分

| 模块 | 内部负责 | 对外提供 | 不应承担 |
| --- | --- | --- | --- |
| cases | 案件生命周期、工作区策略、锁 | 案件上下文、案件查询 | 解析 E01、采集进程 |
| evidence | 检材身份、会话、卷、派生视图 | 检材句柄、来源描述 | UI 导航、风险评分 |
| filesystem | 文件树、元数据、流、读取 | 文件查询与范围读取端口 | 聊天关系推断 |
| acquisition | 现场采集方案与证据包 | 采集任务与快照 | 未经区分的系统处置 |
| response | 现场处置、目标核验、结果审计 | 受控处置用例 | 对离线证据执行动作 |
| analysis | 规则、结果、来源、运行版本 | 分析记录查询 | 直接调用 Windows 命令 |
| search | 查询、命中、历史及导出 | 统一查询接口 | 接管所有索引数据写入 |
| timeline | 时间角色、投影、过滤及导出 | 时间线查询 | 擅自补齐未知时区 |
| recovery | 扫描、候选、恢复输出 | 恢复任务和候选查询 | 覆盖源检材 |
| applications | 微信等应用解析 | 结构化记录及附件引用 | 直接依赖某个页面组件 |
| investigation | 调查篮、标注、关联与笔记 | 调查对象查询 | 修改原始解析记录 |
| reports | 模板、引用、导出及清单 | 报告任务 | 直接扫描所有模块表 |
| tasks | 排队、状态、资源、日志、取消 | 统一任务生命周期 | 理解所有解析器业务细节 |
| extensions | 插件发现、版本、能力和运行边界 | 插件注册与调度 | 将插件视为天然安全沙箱 |

### 6.2 依赖约束

1. 前端只能调用显式桥接 API，不能直接访问文件系统、SQLite、引擎进程或 Windows API。
2. 领域逻辑不导入 Electron、Vue、上游 Rust 类型或具体数据库驱动。
3. 业务模块依赖 contracts 和所需端口；具体适配器由组合根注入。
4. 一个模块只能写自己负责的表；跨模块数据通过服务或只读投影获取，不交叉直写。
5. 引擎私有缓存和数据库由该引擎管理，Node 不直接修改其内部表。
6. 公共包仅放稳定标识、时间、分页、错误和来源类型；不把所有逻辑塞进 utils 或 common。
7. 对必须立即返回结果的操作使用明确调用；持久事件用于任务和投影，不用事件总线隐藏所有调用关系。
8. 允许受控组合查询；分析运行使用固定输入快照，避免数据变动导致一次分析内部不一致。

通过导入规则、循环依赖检查和模块公开入口检查自动约束。新增应用解析器原则上只修改应用模块、插件注册与对应视图；需要修改多个基础模块时先提交接口设计说明。

## 7 原项目后端复现与接入方案

### 7.1 LovelyCarve

优先调用固定版本 `lovelycarve-cli`，利用其既有会话与 JSONL 能力。不是每次点击都启动一个新进程：按案件工作区维护会话，串行处理会改变会话的命令，只对文档允许的只读操作并发查询。

步骤：

1. 构建标准版和完整可选能力版，记录能力发现结果。
2. 读取注册入口及 CLI 目录，生成后端适配映射与缺失清单。
3. 建立案件、检材、卷、节点的运行时 ID 映射；不能把重启后可能改变的上游 UUID 当作长期身份。
4. 原 JSON／字节结果原样保留，适配层输出稳定 DTO；仅做有记录的字段和编码转换。
5. stdout 协议、stderr 日志、原始字节流分别处理；原始字节不混入 JSON 解析通道。
6. 验证会话销毁、检材卸载、解密视图、预览文件、挂载及插件子进程的联动清理。
7. 某能力被 CLI 替代映射覆盖时验证等价性；确无合适入口时增加最薄的固定版本 worker 适配，不修改解析语义。

不得直接把“CLI 覆盖全部后端”的说明视为本应用已实现全部功能。每项仍要验证参数、会话状态、结果和错误。

### 7.2 LovelyWinInspect

第一步可使用既有 `--json` 和导出包，完成采集数据导入。当前无界面路径的 stdout 包含阶段性文本，正式结果应从指定 JSON 文件读取；不能默认其 stdout 已是稳定 JSONL 协议。

第二步从完整源码提取采集、模型、分析、报告和处置逻辑，增加专用无界面 worker。当前 main 与 GPUI 等存在联系，拆分需要处理 assets、fallback、settings、report 等依赖；先核对原构建，再逐步调整 Cargo features 和入口。

第三步对 UI 内部或动态触发能力逐项盘点，例如模块加载、注册表视图、文件预览、隔离及处置，避免只接一次 `ScanReport` 就宣称全部覆盖。

第四步区分三种输入：

- 现场采集：以实际采集时间为准，逐阶段记录状态、权限和错误。
- 离线包查看：保留原开始／结束时间，不用当前分析机时间重新解释原扫描窗口。
- 离线重新研判：固定原数据、标注规则版本并另建分析运行，不覆盖原发现。

最终提供独立采集程序，优先分发只含必要原生依赖的采集端，无需在目标机器安装完整 Electron 工作台。

### 7.3 处置能力

完整复现保留 WI14，但与分析路径分开：

- 只读案件模式：查看、分析、导出；离线报告内的 PID、服务名、路径不能触发分析机动作。
- 现场采集模式：面向当前目标主机采集，并记录主机身份。
- 现场处置模式：由用户明确执行，核对主机及对象当前身份，展示影响，记录前后状态和结果。

进程动作核对 PID＋启动时间等标识，防止 PID 重用；隔离核对路径、文件身份及哈希；任务删除等保留原有备份能力。失败及部分成功不能统一记作成功。处置的完整性测试使用合成对象和可恢复测试主机，不在原证据盘上验证。

这不是减少功能，而是防止跨模式误操作，并维持原证据只读原则。

## 8 接口契约与任务协议

### 8.1 对外能力接口

所有接口均为本项目拟定的抽象，不是声称原项目已提供同名 API。

```ts
interface EnginePort {
  describe(): Promise<EngineDescriptor>;
  openEvidence(input: OpenEvidenceInput): Promise<EvidenceSession>;
  execute(input: OperationRequest): AsyncIterable<EngineEvent>;
  cancel(input: CancelRequest): Promise<CancelReceipt>;
  close(input: CloseSessionInput): Promise<void>;
}

interface OperationRequest {
  protocolVersion: string;
  requestId: string;
  taskId: string;
  caseId: string;
  sessionId: string;
  operation: string;
  parameters: Record<string, unknown>;
  outputRoot: string;
}
```

描述信息至少包含引擎版本、上游提交、构建功能、平台、支持操作、参数 schema、权限需求，以及取消、暂停和续跑的真实支持情况。TypeScript 接口必须配套运行时 schema。

### 8.2 通信规范

- 初期本地进程采用结构化消息；复用原 CLI 协议时在适配器内转换，不把上游协议直接暴露给 UI。
- JSON 消息携带版本、请求 ID、任务 ID、序号、类型及时间；处理半行、UTF-8 边界和超限行。
- 大体积结果写入受控输出目录或数据库，消息仅传引用、计数和分页游标。
- 结果文件先写临时文件，完成后原子提交；导入前核对目标目录、实际大小和清单。
- 二进制范围读取使用专用流或受控文件引用；不将整盘或大文件 Base64 放进 IPC。
- 对证据内容中出现的路径、链接、命令和 HTML 只作为数据处理。
- Node 调用程序使用 `spawn`／`execFile` 的参数数组，默认不开 shell；命令路径不由证据内容指定。
- worker 子进程退出时记录退出码、stderr 和未完成输出；不能把“进程已启动”当作任务成功。

### 8.3 任务生命周期

状态：`queued → running → succeeded / partial / failed / cancelled`。支持暂停的任务额外具有 `pausing / paused`，支持取消请求确认的任务具有 `cancelling`。

暂停、取消和崩溃恢复是不同能力：

- 暂停由引擎原生提供时使用原生机制，不能通过杀进程伪装暂停。
- 取消需要确认引擎及子进程退出、临时资源处理完成，再进入终态。
- 续跑仅对具有真实 checkpoint 的操作提供；不能恢复的任务明确重新启动。
- 已完成结果采用幂等提交，键包含输入指纹、引擎／规则版本、配置和运行 ID。
- 原始时间线与统一时间线、原生任务与主应用任务分别映射，避免状态互相覆盖。

## 9 数据模型与存储设计

### 9.1 核心实体

| 实体 | 关键内容 |
| --- | --- |
| Case | 案件 ID、名称、工作根目录、默认显示时区、锁、模式 |
| Evidence | 稳定 ID、源 URI、格式、大小、已知哈希、检材指纹及可用状态 |
| Volume／View | 所属检材、分区／卷身份、解密／快照／容器派生关系 |
| Artifact | 类型、所属检材、结构化内容、原始记录引用和 schema 版本 |
| SourceRef | 文件／流／记录／字节范围的可追溯定位，允许多源及不连续范围 |
| Acquisition | 目标身份、权限、采集窗口、模块状态、原始包及工具版本 |
| AnalysisRun | 输入快照、参数、规则／引擎版本、结果及不完整说明 |
| Task | 状态、依赖、资源、日志、进度、checkpoint 和终态原因 |
| Annotation | 人工标签、笔记、作者／操作时间、关联对象和修改历史 |
| Report | 模板版本、证据引用、生成运行、文件清单和哈希 |

### 9.2 来源及时间精度

`SourceRef` 需要能表达镜像→卷→文件→数据库表→记录标识→字段，及文件恢复的非连续来源区间。不存在可确定物理偏移时保存逻辑来源和解析限制，不虚构偏移。

所有文件大小、偏移和高精度时间在 TS 内部使用适当的 BigInt 或无损表示；JSON 传输使用十进制字符串，避免超过 `Number.MAX_SAFE_INTEGER` 后损失精度。

时间保存原值、单位、角色、精度、原始时区依据、规范化值及是否可转换。未知本地时区不强行标 UTC。显示时区与证据时间分离，纳秒字段不能仅依赖 JS Date 保存。

### 9.3 存储所有权

- `workspace.sqlite`：主应用元数据、标注、任务、报告引用和必要投影。
- 引擎原生案件目录：原生引擎独占管理；通过 API 查询，不直接写内部数据库。
- `raw/`：导入的采集原始包、原始 JSON／EVTX 等，保存哈希。
- `derived/`：解密副本、恢复输出、转换及中间分析产物。
- `exports/`：用户导出和报告。
- `cache/`：可重建预览及查询缓存，设容量上限与淘汰策略。

这些是案件目录的逻辑分区，不要求复制原始镜像到案件目录。外部证据路径可登记引用。缺少源检材时仍可浏览已保存元数据，但清楚标出哪些读取或分析不可执行。

若部署到用户现有环境，允许将宿主 I:\ 设为只读证据根、E:\ 设为工作根；VM 的 Z:\Evidence 映射需现场核验。路径属于配置，不能硬编码，也不应因本计划自动移动任何现有检材。

### 9.4 一致性与迁移

主应用写入经事务和明确的写入所有者完成；长结果按批次提交。应用不把所有大索引复制一遍。跨引擎结果采用内容引用和投影。

数据库迁移前备份并检查可用空间，保存迁移版本与恢复方式。导入旧案件优先采用只读解析或副本迁移，禁止直接对唯一原件做不可逆升级。

审计哈希链用于发现记录被更改的迹象，不宣称单靠哈希链即可证明采集内容真实或具备司法效力。

## 10 独立界面与高级感设计

### 10.1 视觉方向

采用精密仪器式工作台：石墨灰、雾白和低饱和青蓝，强调内容密度、层次和一致性。红色表示风险或错误，橙色表示待核查，颜色同时搭配文字或图标。

建议初始令牌：浅色背景 `#F4F6F8`、表面 `#FFFFFF`、文字 `#17212F`、强调 `#168C9E`；深色背景 `#10151D`、表面 `#18212C`。这只是设计起点，需实际验证对比度与长时间阅读体验。

- 中文使用清晰系统字体；路径、哈希、时间、偏移使用等宽字体。
- 统一 4／8 像素间距体系、紧凑与舒适两种密度。
- 表格、菜单、抽屉、弹窗、空状态、错误状态使用同一套组件。
- 动效约 120—180 ms 作为初始建议，支持减少动效；不影响键盘及任务操作。
- 以 1440×900、1920×1080 和 Windows 125%／150% 缩放验证，窄窗口收起次要面板。

### 10.2 信息架构

| 页面 | 主要内容 | 特色交互 |
| --- | --- | --- |
| 案件首页 | 最近案件、进行中任务、采集包导入、创建案件 | 从任务恢复工作 |
| 案件概览 | 检材、完整性、工具运行、调查线索与待办 | 按调查阶段进入 |
| 现场采集 | 主机信息、采集范围、进度、失败及导出包 | 清楚显示目标和采集窗口 |
| 检材分析 | 检材树、多标签文件／数据库／聊天／预览 | 可拖动分栏、来源定位 |
| 综合研判 | 时间线、关系、规则发现、跨检材搜索 | 对象联动和冲突提示 |
| 调查与报告 | 调查篮、笔记、证据引用、模板 | 从引用跳回原始记录 |
| 扩展及设置 | 引擎、插件、能力、版本、路径、主题 | 显示真实可用能力 |

中央工作区＋可折叠上下文面板＋底部任务抽屉；主导航与证据内容分层。新增业务页面不复制自己的任务栏、筛选器和来源面板。

### 10.3 独立设计的验收

第一批交付案件首页、检材分析、现场采集、综合研判四个高保真页面，覆盖浅深主题。原创设计稿、令牌、组件和交互说明独立保存。

可以沿用树、表格、多标签等通用工作台范式，但不得复制原项目具体 CSS、装饰、图标、品牌、完整布局组合后只换色。相似性审查关注整体组合和用户路径，不要求改变合理的专业操作习惯。

先用明确标记的合成数据验证视觉；每个页面接入真实引擎后再计为功能完成。交付空壳菜单和静态数字不计后端复现。

## 11 大检材性能与资源计划

目标场景是 50—200 GB 检材、多卷、多任务和百万级索引记录。以下是工程目标，需 P0 测得基线后调整，不是已达到的性能。

| 项目 | 初始目标及测量条件 |
| --- | --- |
| 常规交互 | 索引已就绪时，排序／筛选反馈 P95 目标小于 300 ms，重查询显示任务状态 |
| 桌面启动 | 指定 NVMe 环境下冷启动目标 5 秒内进入可交互壳层，不等待完整索引 |
| 表格 | 百万级结果由分页＋虚拟列表展示，单页默认 100—500 条 |
| 内存 | 禁止镜像整体载入；应用侧缓存有上限，1—2 GB 可作为初始缓存预算，不含所有引擎进程 |
| 顺序任务 | 同盘整盘哈希、扫描和恢复默认限制为 1 个重顺序读任务，可配置 |
| CPU 任务 | 按主机／VM 实际可用资源分配工作线程与引擎，保留界面和系统余量 |
| 稳定性 | 8 小时混合任务目标，无无界增长、僵尸进程、遗留挂载或临时文件泄漏 |
| 取消 | UI 立即反馈取消请求，真实终态以引擎确认及资源清理为准 |

实施要点：

1. 范围读取、流式哈希和流式导出；不能对整盘使用 readFile 后再处理。
2. CPU 密集 JS 放 worker；原生扫描在引擎进程；Electron 主进程只做轻量协调。
3. 根据证据所在物理介质限制并发；不能因为主机有 24 核就同时发起 24 个整盘扫描。
4. 缓存键包含输入指纹、卷、视图、引擎版本、参数与 schema 版本，避免跨案件污染。
5. 大量命中不整批跨 IPC 发送；查询使用索引、分页和稳定排序。
6. 基准分别记录冷缓存／热缓存、样本、介质、权限、版本和 CPU／内存；比较相同环境。
7. 首期目标是保留引擎能力并控制封装开销，不承诺 Node 版本天然比 Rust 引擎更快。

## 12 证据保护与运行边界

这是取证软件本身的正确性要求，不额外扩展为账户或凭据安全治理项目。

- 只读路径白名单与输出根隔离；创建导出目录前处理规范化路径、符号链接及 junction。
- 防止镜像内路径逃逸到宿主目录，压缩导出处理路径穿越、重复名及大小边界。
- SQL、HTML、脚本、Office 内容视为证据数据；预览禁用主动执行和默认外网访问。
- Electron 开启上下文隔离，渲染端不开 Node，桥接只暴露明确用例并校验调用者。
- 挂载和采集所需权限由对应 worker 获取，常规工作台不长期整体提权。
- 插件采用独立进程获得故障隔离，但进程隔离不等于权限沙箱；原生插件按可信代码管理。
- 读取失败、坏区、补零、缺段及采集不完整必须可见并进入报告。
- 真正的原始证据完整性测试采用写入监测和受控样本前后校验，不能只检查 UI 上的只读标记。
- 对用户现有大检材避免为每个小改动重复全盘哈希；完整校验纳入明确任务并保存结果。

## 13 验证体系与完整复现验收

### 13.1 复现登记表

每条记录包含：`featureId`、上游仓库／提交／文件／符号、CLI 映射、输入 schema、输出 schema、前提、限制、实现策略、UI／自动化入口、样本、测试编号、差异及状态。

状态使用：`inventoried`、`mapped`、`implemented`、`verified`、`blocked`、`excluded-with-reason`。本次附录仅为入口盘点，不标记为 implemented 或 verified。

排除只适用于纯旧窗口壳能力、已被明确替代的重复入口或不属于平台范围的分支，并有书面解释。因样本、依赖或开发时间不足，状态应为 blocked，不能改成 excluded 来提高覆盖率。

### 13.2 测试层次

| 层次 | 验证内容 | 实施时机 |
| --- | --- | --- |
| 原生回归 | 上游要求的构建、单元及相关样本测试 | 固定版本初次构建、补丁、升级时 |
| 契约 | 参数校验、无损转换、错误、消息分帧、版本兼容 | 每次接口改动 |
| 差分 | 同输入下原程序结果与新程序结果比对 | 每项能力接入及修改 |
| 独立正确性 | 使用已知内容、公开标准或独立解析结果验证 | 关键读取、恢复、解密和校验 |
| 集成 | 案件、会话、任务、导出、迁移、进程退出及恢复 | 相关模块变化 |
| 桌面流程 | 导入→浏览→搜索→标注→报告及现场采集流程 | 关键路径变动及发布 |
| 性能稳定性 | 50／100／200 GB、百万记录、长任务、并发取消 | 阶段里程碑和发布 |

使用同一原生引擎做差分主要证明适配器未损失语义，不能独立证明解析器本身正确；关键路径需已知字节内容或独立参照。测试按改动影响运行，低影响样式修改不重复完整镜像扫描。

### 13.3 关键样本矩阵

- 容器：分段／缺段／截断／损坏／父链缺失／多轨／加密与错误密码。
- 文件系统：多卷、删除、稀疏、压缩、命名流、符号链接、硬链接、非 ASCII 名称、长路径。
- 读取：完整、流式、范围在相同逻辑内容上的字节一致；跨块、EOF 和短读。
- 数值时间：大偏移、纳秒、夏令时、未知偏移、冲突 TZif、零值和无效值。
- RAID：成员顺序、缺失、陈旧元数据、受支持降级方式及明确拒绝的组合。
- 插件：合法包、schema 不匹配、崩溃、超限、取消、旧结果、子进程清理。
- Windows：普通用户／管理员、日志未开启、无法读取、正常与恶意样式模拟项、快照时间变化。
- 处置：目标变化、PID 重用、权限失败、部分成功、隔离还原与审计；使用可恢复测试对象。
- 导出：同名、无空间、取消、无权限、路径穿越、源改变、原子提交和清单校验。

### 13.4 发布门槛

1. 全量登记覆盖基线有效能力，全部有映射及状态，不能有未解释遗漏。
2. 完整复现版要求所有有效能力达到 verified；无样本或不可用依赖导致的 blocked 必须公开，存在时不得无条件宣称全部完成。
3. 已知内容的读取、哈希和导出字节必须一致；不接受以少量误差解释证据字节差异。
4. 静态元数据在明确规范化规则后比较；保留空值、未知、不适用和采集失败的区别。
5. 现场快照用回放或可控环境验证，不能拿两个不同时刻进程表要求逐条完全相同。
6. 无破坏原证据、无跨主机误处置、无未处理高优先级数据错误。
7. 打包后在无开发工具的干净 Windows 环境运行；完整构建验证 OCR、挂载、插件和独立采集端。
8. 出具复现报告、已知限制、样本清单、性能结果及版本清单。

## 14 仓库与工程组织

建议目录如下。以下路径为拟定仓库结构，不表示当前已经创建软件源码。

```text
apps/desktop/                 Electron 主进程 preload 和 Vue
apps/collector/               独立采集端包装与构建入口
packages/contracts/           版本化 schema DTO 与错误
packages/domain/              稳定实体 时间与来源类型
packages/modules/cases/       案件模块
packages/modules/evidence/    检材与会话
packages/modules/acquisition/ 采集
packages/modules/response/    处置
packages/modules/analysis/    分析运行与结果
packages/modules/search/      查询
packages/modules/timeline/    时间线
packages/modules/recovery/    恢复
packages/modules/applications/应用解析
packages/modules/investigation/调查与关联
packages/modules/reports/     报告
packages/modules/tasks/       调度
packages/modules/extensions/  插件
packages/adapters/            两个上游及数据库适配器
packages/ui/                  设计令牌与通用组件
engines/                      受控引擎构建与薄桥接
third-party/                  来源许可补丁及构建说明
tests/contracts/              协议与参数
tests/parity/                 复现与差分
tests/e2e/                    真实桌面流程
tests/fixtures/               可公开最小合成样本及清单
docs/                         计划 决策 接口 功能矩阵 验收
scripts/                      构建生成和检查
```

上游可用固定子模块或明确快照管理，开工择一并记录；不能在日常构建中浮动下载 main。自有补丁单独记录，原引擎尽量可单独构建和运行。

`packages/domain` 只收真正跨模块稳定概念，模块特有逻辑留在各模块内。目录规范通过工具检查，不依赖文档自觉。

## 15 分阶段开发与交付门槛

### 15.1 团队和时间假设

以下按 2—3 名具备 Windows、TS 和 Rust 能力的开发者持续投入估算，初步 **24—36 周**，稀有格式样本、驱动、旧系统和完整处置验证可能成为主要延期项。P0 后重估。若单人兼学兼做，应按 **9—18 个月**级别规划并根据实际投入调整，不能承诺几周内完整复现两个项目。

竞赛演示闭环可以争取 6—8 周，但范围和标识必须与完整复现版区分。各阶段周数是计划区间，可重叠，不能机械累加当作确定发布日期。

| 阶段 | 参考周期 | 主要交付 | 阶段门槛 |
| --- | --- | --- | --- |
| P0 基线与可行性 | 第 1—2 周 | 固定完整源码、构建、153 入口映射、174 CLI 盘点、WI 子项、样本与依赖风险 | 两个原程序在目标系统可运行；缺口可解释 |
| P1 壳层与契约 | 第 3—4 周 | 设计稿、桌面壳、桥接、任务模型、引擎握手、首条真实链路 | 从 UI 打开检材并读取真实文件；WI JSON 可导入 |
| P2 核心取证闭环 | 第 5—8 周 | 案件、文件浏览、预览、搜索、哈希、导出、现场采集与调查篮 | 完成代表性演示流程，公开未完成矩阵 |
| P3 全量后端接入 | 第 9—18 周 | 剩余格式、加密、RAID、恢复、挂载、可选能力、WI 完整 worker 及处置 | 全部能力有实现和入口；阻塞项明确 |
| P4 综合能力 | 第 15—22 周 | 统一时间线、关联、报告、独立采集端、微信专项最小版本 | 多来源可追溯流程及新旧结果区分 |
| P5 完整验证 | 第 19—30 周 | 差分、独立样本、长任务、异常、干净环境、性能及兼容 | 全量有效能力 verified 后才称完整复现 |
| P6 稳定发布 | 第 28—36 周 | 安装包、便携包、完整能力包、文档、复现报告、回退方案 | 发布门槛全部通过，版本冻结 |

### 15.2 前两周具体任务

1. 获取固定源码及子模块，读取仓库约定；保留已有文件，不直接改上游 main。
2. 在用户实际 Windows 环境构建两个原项目，保存工具链、依赖和失败记录。
3. 生成命令／方法盘点；继续阅读 WI collect、report、UI 回调及动态功能。
4. 运行最小原始流程，核对 CLI 会话和 WI JSON 的真实结构。
5. 设计稳定身份、SourceRef、时间和 BigInt 传输契约。
6. 做 Electron 薄原型：打开案件、调用 CLI、显示真实文件及来源；导入一次真实合成采集包。
7. 评审四个原创页面和组件规范，禁止在验证前先铺大量静态页面。
8. 确认缺失样本、驱动、完整构建和处置的验证条件，给出重估。

### 15.3 每阶段交付物

必须同时包含可运行产物、功能矩阵更新、相关测试结果、已知问题和下一阶段依赖。提交次数、页面数量和代码行数不作为完成标准。

## 16 Codex 开发执行规则

本节可直接写入未来仓库的 AGENTS.md，并结合实际路径调整。它是建议规则，当前文档不修改用户现有 Codex 配置。

1. 先读仓库约定、架构决策和该任务涉及的上游固定版本代码。
2. 每次围绕一条实际功能链路实施；不得用 mock、硬编码成功结果或空实现冒充后端接入。
3. 维持 renderer→bridge→application→port→adapter 的调用边界。
4. 引擎行为变更必须说明上游差异；不顺手重构整套解析器。
5. 类型和 schema 同步变更；新增字段说明版本兼容和迁移。
6. 路径、时间、64 位整数、空值和错误状态不能为前端方便而丢失信息。
7. 只运行相关构建、契约和最小有意义测试；通过后无新疑点不重复全套大检材测试。
8. 需要 Windows、管理员或驱动而当前不可验证时，明确标为待验证，不报告通过。
9. 每次完成更新功能矩阵：实现入口、验证条件、通过结果、限制和后续项。
10. 不修改原检材；输出位于配置的工作目录。不要为了测试删除或移动用户现有案件。
11. 不自行增加外部发送、在线上传、云依赖或密码破解服务；扩展需对应明确产品需求。
12. 任务结束说明改了什么、如何验证、仍有什么限制，避免仅报“已完成”。

建议任务单模板：

```yaml
id: LC08-FILES-PAGE
goal: 在新工作台分页浏览真实检材目录
baseline: cf727b2bb09002e2513762cf3989cd3bccf0d8f8
upstream: fs_children_page
scope:
  - 契约和适配器
  - 文件查询应用服务
  - 文件表格与来源面板
acceptance:
  - 与原引擎同输入的关键字段和排序一致
  - 中文文件名及大整数不丢失
  - 缺失源 权限失败和空目录明确区分
  - 关闭案件后旧会话不可继续访问
validation:
  - 最小合成镜像契约与差分
  - 一条真实桌面浏览流程
```

## 17 风险与应对

| 风险 | 对项目的影响 | 应对 |
| --- | --- | --- |
| 把 Node 主应用误解为纯 JS 重写 | 重复实现大量底层能力，工期失控 | 保留原生引擎，重写另立项目 |
| 用 CLI 数量代替功能覆盖 | 丢失可选、动态、会话或处置能力 | 登记命令、格式、子项和状态转换 |
| 原项目文档与行为不一致 | 接口接入后存在隐性差异 | 固定源码、原程序运行及差分验证 |
| 稀有格式缺样本 | 无法证明全部复现 | 尽早收集合成／公开样本，保留 blocked |
| 原生依赖打包失败 | 开发机可用，用户环境不可用 | 干净 Windows 验证、能力发现和依赖包 |
| 会话及资源泄漏 | 重启、卸载、恢复后结果错误 | 所有权、生命周期和崩溃测试 |
| 共享数据库造成模块耦合 | 升级相互破坏 | 模块写入所有权与版本化接口 |
| UI 只换色或拼接 | 缺少独立产品体验 | 自有设计稿、组件和用户路径验收 |
| 新增 AI 抢占基础开发 | 界面好看但取证链路不可靠 | 完整基础任务优先，AI 作为可选增强 |
| 许可及原创边界不清 | 分发、参赛或后续商业化受影响 | 保留 AGPL 及第三方声明，标明复用与自主模块 |

两个项目采用 AGPL，修改和分发需要按适用许可保留声明并提供对应源码等材料。独立进程本身不能自动推导许可义务消失；具体组合和发布模式应结合许可证审查。视觉重设计也不改变复用代码的许可。参赛创新点应据实描述为统一架构、关联分析、应用插件及验证成果，不能将原解析器宣称为全部原创。

## 18 最终交付清单与完成标准

- Windows 桌面安装包、便携包及完整可选功能包。
- 独立现场采集程序及采集包格式说明。
- 固定版本引擎、插件宿主、必要运行库和依赖说明。
- 自主界面设计文件、组件规范、深浅主题及关键流程。
- 完整源码、锁文件、基线、补丁、第三方来源与许可清单。
- 全量功能矩阵、契约 schema、接口与架构决策。
- 合成及许可允许的测试样本清单、哈希与验证脚本。
- 复现报告、异常及兼容测试、性能报告、已知限制。
- 案件备份／迁移／恢复说明，安装升级及回退方案。
- 用户操作手册、开发扩展手册和竞赛演示材料。

完成标准是：新软件以独立界面串联两个固定版本的有效后端能力；结果和来源可复核，功能矩阵有验证证据，模块边界可持续维护。没有验证到的能力明确列出，不能以“基本支持”替代完整复现验收。

## 19 资料来源

原项目事实主要来自以下官方仓库及固定版本源码。性能、工期、界面和架构为本计划的设计建议。

1. [LovelyCarve 固定版本说明](https://github.com/LovelyTeams/LovelyCarve/blob/cf727b2bb09002e2513762cf3989cd3bccf0d8f8/README.md)
2. [LovelyCarve 后端注册入口](https://github.com/LovelyTeams/LovelyCarve/blob/cf727b2bb09002e2513762cf3989cd3bccf0d8f8/src-tauri/src/lib.rs)
3. [LovelyCarve CLI 目录](https://github.com/LovelyTeams/LovelyCarve/blob/cf727b2bb09002e2513762cf3989cd3bccf0d8f8/src-tauri/src/cli/commands.toml)
4. [LovelyCarve CLI 手册](https://github.com/LovelyTeams/LovelyCarve/blob/cf727b2bb09002e2513762cf3989cd3bccf0d8f8/docs/CLI.md)
5. [LovelyCarve 格式与限制](https://github.com/LovelyTeams/LovelyCarve/blob/cf727b2bb09002e2513762cf3989cd3bccf0d8f8/docs/formats/README.md)
6. [LovelyCarve 插件协议](https://github.com/LovelyTeams/LovelyCarve/blob/cf727b2bb09002e2513762cf3989cd3bccf0d8f8/docs/PLUGIN_PROTOCOL.md)
7. [LovelyWinInspect 固定版本说明](https://github.com/LovelyTeams/LovelyWinInspect/blob/525087c48a96967705936ed2de3c736385e69931/README.md)
8. [LovelyWinInspect 无界面入口](https://github.com/LovelyTeams/LovelyWinInspect/blob/525087c48a96967705936ed2de3c736385e69931/src/main.rs)
9. [LovelyWinInspect 数据模型](https://github.com/LovelyTeams/LovelyWinInspect/blob/525087c48a96967705936ed2de3c736385e69931/src/model.rs)
10. [LovelyWinInspect 处置实现](https://github.com/LovelyTeams/LovelyWinInspect/blob/525087c48a96967705936ed2de3c736385e69931/src/actions.rs)
11. [Electron 进程模型](https://www.electronjs.org/docs/latest/tutorial/process-model)
12. [Electron 安全与预览边界](https://www.electronjs.org/docs/latest/tutorial/security)
13. [Node.js 子进程](https://nodejs.org/api/child_process.html)
14. [Node.js 工作线程](https://nodejs.org/api/worker_threads.html)
15. [Node-API](https://nodejs.org/api/n-api.html)

## 附录 A 后端入口逐项映射

以下由固定提交的注册入口和 CLI 目录生成。全部仅处于“已盘点、未实现、未验证”状态。这里的技术映射不等于已经通过语义等价测试。完整功能矩阵还必须继续细化每个入口的参数、格式、异常、权限及状态行为。

| 序号 | 后端入口 | CLI 命令或替代入口 | 说明 |
| --- | --- | --- | --- |
| 001 | `commands::analysis::bcp::bcp_catalog` | `bcp tables list` | 列出检材中的 BCP 数据表 |
| 002 | `commands::analysis::bcp::bcp_rows` | `bcp rows list` | 分页列出 BCP 数据表记录 |
| 003 | `commands::evidence::image::image_load` | `images open` | 打开检材 |
| 004 | `commands::evidence::image::image_info` | `images get` | 查看检材信息 |
| 005 | `commands::evidence::image::image_bad_regions` | `images bad-regions list` | 列出补零的坏区域 |
| 006 | `commands::evidence::image::image_unload` | `images close` | 卸载检材 |
| 007 | `commands::evidence::image::image_list` | `images list` | 列出已加载的检材 |
| 008 | `commands::evidence::image::image_export_raw` | `images export` | 导出检材为 RAW |
| 009 | `commands::evidence::image::raid_auto_detect` | `raid detect` | 自动识别并组装 RAID |
| 010 | `commands::evidence::image::raid_manual_assemble` | `raid assemble` | 按指定几何手动组装 RAID |
| 011 | `commands::evidence::image::physical_disks_list` | `disks list` | 列出主机物理磁盘 |
| 012 | `commands::carving::carve::carve_formats` | `carve formats list` | 列出可雕刻的文件格式 |
| 013 | `commands::carving::carve::carve_start` | `carve scans create` | 开始文件恢复扫描 |
| 014 | `commands::carving::carve::carve_scan_status` | `carve scans get` | 查看恢复扫描状态 |
| 015 | `commands::carving::carve::carve_scan_pause` | `carve scans pause` | 暂停恢复扫描 |
| 016 | `commands::carving::carve::carve_scan_resume` | `carve scans resume` | 继续恢复扫描 |
| 017 | `commands::carving::carve::carve_latest_scan` | `carve scans list` | CLI 已归并的入口，必须验证等价行为 |
| 018 | `commands::carving::carve_history::carve_scan_list` | `carve scans list` | 列出检材的恢复扫描 |
| 019 | `commands::carving::carve_history::carve_scan_remove` | `carve scans delete` | 删除已结束的恢复扫描 |
| 020 | `commands::carving::carve::carve_results_page` | `carve artifacts list` | 分页列出雕刻结果 |
| 021 | `commands::carving::carve::carve_preview` | `carve artifacts get` | 读取一个雕刻结果的内容 |
| 022 | `commands::carving::carve_recovery::carve_recover` | `carve scans export` | 导出恢复出的文件 |
| 023 | `commands::carving::carve_filesystem::carve_filesystem_results` | `carve files list` | 列出文件系统恢复结果 |
| 024 | `commands::filesystem::filesystem::fs_children` | `files list` | CLI 已归并的入口，必须验证等价行为 |
| 025 | `commands::filesystem::filesystem::fs_children_page` | `files list` | 分页列出目录的子节点 |
| 026 | `commands::filesystem::filesystem::fs_child_counts` | `files children count` | 统计目录的子节点数 |
| 027 | `commands::filesystem::filedb::filedb_volumes` | `indexes volumes list` | 列出已建索引的卷 |
| 028 | `commands::filesystem::filedb::filedb_query_files` | `indexes files list` | 按条件查询索引中的文件 |
| 029 | `commands::filesystem::filedb::filedb_resolve_meta_addr` | `indexes files lookup` | 按元数据地址查找文件节点 |
| 030 | `commands::filesystem::filesystem::fs_subtree_empty_dirs` | `files empty-dirs list` | 判断哪些目录的子树中没有文件 |
| 031 | `commands::filesystem::filesystem_flat::fs_flat_page` | `files flat list` | 分页平铺列出子树中的文件 |
| 032 | `commands::filesystem::filesystem_flat::fs_flat_ext_counts` | `files extensions count` | 统计子树中的扩展名 |
| 033 | `commands::search::global_search::global_search_start` | `searches create` | 运行全局搜索 |
| 034 | `commands::search::global_search::global_search_hits_page` | `searches hits list` | 分页列出搜索命中 |
| 035 | `commands::search::global_search::global_search_history_list` | `searches list` | 列出搜索历史 |
| 036 | `commands::search::global_search::global_search_history_delete` | `searches delete` | 删除一次搜索及其命中 |
| 037 | `commands::search::global_search::global_search_export` | `searches export` | 导出搜索命中为 CSV |
| 038 | `commands::timeline::timeline::timeline_status` | `timeline get` | 查看时间线状态 |
| 039 | `commands::timeline::timeline::timeline_start` | `timeline build` | 构建时间线 |
| 040 | `commands::timeline::timeline::timeline_types` | `timeline types list` | 列出时间线事件类型 |
| 041 | `commands::timeline::timeline::timeline_count` | `timeline buckets list` | 按时间桶统计事件 |
| 042 | `commands::timeline::timeline::timeline_datas` | `timeline events list` | 分页列出时间线事件 |
| 043 | `commands::timeline::timeline::timeline_range` | `timeline range get` | 查看时间线的时间范围 |
| 044 | `commands::timeline::timeline::timeline_export` | `timeline events export` | 导出时间线事件为 CSV |
| 045 | `commands::filesystem::filesystem::fs_node_locate` | `files ancestors list` | 列出节点的祖先目录链 |
| 046 | `commands::filesystem::filesystem_source::fs_source_locate` | `files lookup` | 按根目录相对路径查找节点 |
| 047 | `commands::filesystem::filesystem_docker::fs_docker_prepare` | `files docker get` ／ `files docker build` | Docker 准备入口的两条 CLI 路径均需覆盖 |
| 048 | `commands::preview::filesystem_preview::fs_read` | `files read` | CLI 已归并的入口，必须验证等价行为 |
| 049 | `commands::preview::filesystem_preview::fs_read_range` | `files read` | CLI 已归并的入口，必须验证等价行为 |
| 050 | `commands::preview::filesystem_preview::fs_read_large` | `files read` | CLI 已归并的入口，必须验证等价行为 |
| 051 | `commands::preview::filesystem_preview::fs_media_temp` | `files media create` | 把媒体文件物化为临时文件 |
| 052 | `commands::preview::filesystem_preview::fs_media_release` | `files media release` | 释放媒体临时文件 |
| 053 | `commands::preview::filesystem_preview::fs_preview` | `files read` | CLI 已归并的入口，必须验证等价行为 |
| 054 | `commands::preview::filesystem_preview::fs_preview_text` | `files text get` | 读取文件文本（自动识别编码） |
| 055 | `commands::preview::filesystem_preview::fs_stat` | `files content get` | 查看文件内容属性 |
| 056 | `commands::filesystem::filesystem_export::fs_export` | `files export` | 导出单个文件 |
| 057 | `commands::filesystem::filesystem_export::fs_export_dir` | `files directories export` | 导出目录（目录树或 ZIP） |
| 058 | `commands::filesystem::filesystem_export::fs_timeline_export` | `files timeline export` | 导出文件系统时间线（mactime 格式） |
| 059 | `commands::filesystem::filesystem_streams::fs_streams` | `files streams list` | 列出 NTFS 命名数据流 |
| 060 | `commands::filesystem::filesystem_streams::fs_stream_preview` | `files streams get` | 读取命名数据流内容 |
| 061 | `commands::filesystem::filesystem_streams::fs_stream_export` | `files streams export` | 导出命名数据流 |
| 062 | `commands::filesystem::filesystem_streams::fs_dir_stats` | `files stats get` | 查看目录统计 |
| 063 | `commands::filesystem::filesystem_analysis::fs_digest` | `files hash` | 计算文件哈希 |
| 064 | `commands::filesystem::filesystem_analysis::fs_identify_type` | `files identify` | 识别文件内容类型 |
| 065 | `commands::filesystem::digests::fs_digest_load` | `images digests list` | 列出案件中保存的文件哈希 |
| 066 | `commands::filesystem::digests::fs_digest_load_nodes` | `images digests get` | 按节点读取保存的文件哈希 |
| 067 | `commands::filesystem::digests::fs_digest_persist` | `images digests edit` | 保存文件哈希到案件 |
| 068 | `commands::filesystem::ftypes::fs_ftype_load` | `images file-types list` | 列出案件中保存的类型识别结果 |
| 069 | `commands::filesystem::ftypes::fs_ftype_load_nodes` | `images file-types get` | 按节点读取保存的类型识别结果 |
| 070 | `commands::filesystem::ftypes::fs_ftype_persist` | `images file-types edit` | 保存类型识别结果到案件 |
| 071 | `commands::casework::tags::fs_tags_load` | `images tags list` | 列出案件中的文件标签 |
| 072 | `commands::casework::tags::fs_tags_load_nodes` | `images tags get` | 按节点读取文件标签 |
| 073 | `commands::casework::tags::fs_tags_apply_changes` | `images tags edit` | 增改或删除部分文件标签 |
| 074 | `commands::casework::tags::fs_tags_save` | `images tags update` | 替换检材的全部文件标签 |
| 075 | `commands::filesystem::filesystem_journal::fs_usn_journal` | `files usn-journal records list` | CLI 已归并的入口，必须验证等价行为 |
| 076 | `commands::filesystem::filesystem_journal::fs_usn_journal_page` | `files usn-journal records list` | 分页列出 NTFS USN 日志记录 |
| 077 | `commands::filesystem::filesystem_journal::fs_ext4_journal` | `files ext4-journal get` | 读取 ext4 jbd2 日志 |
| 078 | `commands::filesystem::filesystem_journal::fs_ext4_journal_blocks_page` | `files ext4-journal blocks list` | 分页列出 ext4 日志块 |
| 079 | `commands::preview::filesystem_native_preview::fs_sqlite_preview` | `files sqlite get` | 查看 SQLite 数据库结构 |
| 080 | `commands::preview::filesystem_native_preview::fs_sqlite_deleted_records` | `files sqlite deleted-records list` | 恢复 SQLite 删除记录 |
| 081 | `commands::preview::filesystem_native_preview::fs_sqlite_table_rows` | `files sqlite rows list` | 分页列出 SQLite 表记录 |
| 082 | `commands::preview::filesystem_native_preview::fs_realm_preview` | `files realm get` | 查看 Realm 数据库结构 |
| 083 | `commands::preview::filesystem_native_preview::fs_realm_table_rows` | `files realm rows list` | 分页列出 Realm 表记录 |
| 084 | `commands::preview::filesystem_native_preview::fs_binary_preview` | `files binary get` | 解析可执行文件结构 |
| 085 | `commands::preview::filesystem_native_preview::fs_gguf_preview` | `files gguf get` | 解析 GGUF 模型文件结构 |
| 086 | `commands::preview::filesystem_native_preview::fs_zip_preview` | `files zip get` | 查看 ZIP 归档结构 |
| 087 | `commands::preview::filesystem_native_preview::fs_zip_member_read` | `files zip members get` | 读取 ZIP 成员内容 |
| 088 | `commands::preview::filesystem_native_preview::fs_csv_preview` | `files csv get` | 解析 CSV 或 TSV 表格 |
| 089 | `commands::preview::filesystem_native_preview::fs_vim_swap_preview` | `files vim-swap get` | 解析 Vim 交换文件 |
| 090 | `commands::system::mount::fs_mount_readonly` | `mounts create` | 只读挂载卷或目录 |
| 091 | `commands::system::mount::fs_unmount_readonly` | `mounts delete` | 卸载挂载 |
| 092 | `commands::system::mount::fs_mounts` | `mounts list` | 列出挂载 |
| 093 | `commands::system::mount::fs_share_mount` | `mounts share` | 以 SMB 共享挂载 |
| 094 | `commands::system::mount::fs_unshare_mount` | `mounts unshare` | 取消挂载的 SMB 共享 |
| 095 | `commands::system::mount::fs_suggest_mount_point` | `mounts points get` | 推荐一个可用挂载点 |
| 096 | `commands::system::mount::fs_available_mount_points` | `mounts points list` | 列出可用挂载点 |
| 097 | `commands::system::mount::fs_create_mount_dir` | `mounts points create` | 创建文件夹挂载点 |
| 098 | `commands::evidence::bitlocker::bitlocker_status` | `bitlocker get` | 查看 BitLocker 卷的锁定状态 |
| 099 | `commands::evidence::bitlocker::bitlocker_metadata` | `bitlocker metadata get` | 查看 BitLocker 元数据 |
| 100 | `commands::evidence::bitlocker::bitlocker_unlock` | `bitlocker unlock` | 解锁 BitLocker 卷 |
| 101 | `commands::evidence::encrypted_volume::encrypted_volume_unlock` | `encrypted-volumes unlock` | 解锁 LUKS、VeraCrypt 或 FileVault 容器 |
| 102 | `commands::evidence::encrypted_volume::filevault_inspect` | `filevault get` | 查看 FileVault 逻辑卷与取证观察 |
| 103 | `commands::evidence::ios_backup::ios_backup_unlock` | `ios-backups unlock` | 解锁加密的 iOS 本地备份 |
| 104 | `commands::evidence::ios_backup::ios_backup_audit` | `ios-backups audit` | 审计 iOS 本地备份 |
| 105 | `commands::evidence::shadow_copy::shadow_copy_list` | `shadow-copies list` | 列出 NTFS 卷影副本 |
| 106 | `commands::evidence::shadow_copy::shadow_copy_open` | `shadow-copies open` | 打开卷影副本为只读检材 |
| 107 | `commands::evidence::bitlocker::bitlocker_scan_memory` | `bitlocker vmks scan` | 在内存镜像中搜索 VMK |
| 108 | `commands::evidence::bitlocker::bitlocker_unlock_with_vmk` | `bitlocker vmks unlock` | 用 VMK 解锁 BitLocker 卷 |
| 109 | `commands::evidence::bitlocker::bitlocker_export_decrypted_image` | `bitlocker export` | 导出解密后的 BitLocker 卷 |
| 110 | `commands::evidence::hash::image_hash_compute` | `images hash` | 计算检材哈希 |
| 111 | `commands::preview::qrcode::qr_scan` | `files qr-codes scan` | 识别图片中的二维码 |
| 112 | `commands::preview::ocr::ocr_scan` | `files ocr scan` | 识别图片中的文字 |
| 113 | `commands::analysis::os_detect::os_detect` | `images os detect` | 识别检材中的操作系统 |
| 114 | `commands::analysis::autodetect::autodetect_evidence` | `images platform detect` | 识别检材平台与类型 |
| 115 | `commands::extensions::plugin::plugin_list` | `plugins list` | 列出插件包 |
| 116 | `commands::extensions::plugin::plugin_restart` | `plugins restart` | 重启插件的共享实例 |
| 117 | `commands::extensions::plugin::plugin_install` | `plugins create` | 安装插件包 |
| 118 | `commands::extensions::plugin::plugin_uninstall` | `plugins delete` | 卸载插件包 |
| 119 | `commands::analysis::analysis_results::analysis_result_tree` | `analysis tree get` | 查看分析结果树 |
| 120 | `commands::analysis::analysis_results::analysis_records_page` | `analysis records list` | 分页列出分析记录 |
| 121 | `commands::analysis::analysis_results::analysis_record_detail` | `analysis records get` | 查看一条分析记录 |
| 122 | `commands::analysis::analysis_results::analysis_run_get` | `analysis runs get` | 查看一次分析运行的审计信息 |
| 123 | `commands::extensions::task_scheduler::sched_task_functions` | `plugins functions list` | 列出插件提供的分析器 |
| 124 | `commands::extensions::task_scheduler::sched_systems_list` | `plugins systems list` | 列出检材上识别出的操作系统 |
| 125 | `commands::extensions::task_scheduler::sched_task_create` | `plugins tasks create` | 创建插件任务 |
| 126 | `commands::extensions::task_scheduler::sched_task_cancel` | `plugins tasks cancel` | 取消插件任务 |
| 127 | `commands::extensions::task_scheduler::sched_task_start` | `plugins tasks start` | 启动插件任务 |
| 128 | `commands::extensions::task_scheduler::sched_task_restart` | `plugins tasks restart` | 重新运行插件任务 |
| 129 | `commands::extensions::task_scheduler::sched_task_remove` | `plugins tasks delete` | 删除插件任务 |
| 130 | `commands::extensions::task_scheduler::sched_evidence_post_actions_set` | `plugins post-actions update` | 设置检材登记后的自动任务 |
| 131 | `commands::analysis::win_drive_letters::win_drive_letters` | `images drive-letters list` | 列出 Windows 原盘符映射 |
| 132 | `commands::system::system::task_cancel` | `tasks cancel` | 取消任务 |
| 133 | `commands::system::system::task_status` | `tasks get` | 查看任务 |
| 134 | `commands::system::system::task_list` | `tasks list` | 列出任务中心的任务 |
| 135 | `commands::system::system::module_summary` | `system modules list` | 列出功能模块 |
| 136 | `commands::system::system::system_path_info` | `system paths get` | 查看主机路径信息 |
| 137 | `commands::system::system::reveal_path` | `system paths reveal` | 在系统文件管理器中显示路径 |
| 138 | `commands::casework::case::case_create` | `cases create` | 创建案件 |
| 139 | `commands::casework::case::case_open` | `cases open` | 打开案件 |
| 140 | `commands::casework::case::case_close` | `cases close` | 关闭当前案件 |
| 141 | `commands::casework::case::case_active` | `cases get` | 查看当前案件 |
| 142 | `commands::casework::case::case_list` | `cases list` | 列出本机登记的案件 |
| 143 | `commands::casework::case::case_remove` | `cases delete` | 删除案件 |
| 144 | `commands::casework::case::case_lock` | `cases lock` | 锁定当前案件 |
| 145 | `commands::casework::case::case_unlock` | `cases unlock` | 解除当前案件的锁定 |
| 146 | `commands::casework::case::case_rename` | `cases edit` | 修改当前案件名称 |
| 147 | `commands::casework::case::case_option_query` | `cases options list` | 列出案件级设置 |
| 148 | `commands::casework::case::case_option_save` | `cases options edit` | 写入案件级设置 |
| 149 | `commands::casework::case::case_evidence_list` | `cases evidence list` | 列出案件中的检材 |
| 150 | `commands::casework::case::case_evidence_remove` | `cases evidence delete` | 从案件中移除检材 |
| 151 | `commands::casework::case_snapshot::snapshot_build` | `indexes create` | 构建卷索引 |
| 152 | `commands::casework::case_snapshot::snapshot_list` | `indexes list` | 列出案件中的卷索引 |
| 153 | `commands::casework::case_snapshot::snapshot_drop` | `indexes delete` | 删除卷索引 |

## 附录 B CLI 独立命令目录

以下为命令目录中未通过 ipc 字段映射到上述注册入口的条目。包括 CLI 原生编排、发现及会话相关能力；仍需逐项接入或说明对应的应用自动化入口。

| 序号 | 命令 | 说明 |
| --- | --- | --- |
| 01 | `schema` | 查看命令的后端请求结构 |
| 02 | `complete` | 生成并处理 shell 补全 |
| 03 | `tools` | 输出 MCP 工具定义 |
| 04 | `session` | 以 JSONL 在一个进程内连续执行命令 |
| 05 | `shell` | 交互式终端 |
| 06 | `cli search` | 按意图搜索全部命令 |
| 07 | `docs search` | 搜索随程序附带的使用文档 |
| 08 | `docs list` | 列出内置文档页面 |
| 09 | `docs get` | 阅读一页内置文档 |
| 10 | `sessions open` | 启动命名常驻会话 |
| 11 | `sessions attach` | 进入常驻会话的普通命令终端 |
| 12 | `sessions get` | 查看常驻会话及当前检材 |
| 13 | `sessions list` | 列出本机当前用户的常驻会话 |
| 14 | `sessions close` | 关闭常驻会话并释放检材 |
| 15 | `sessions serve` | 运行常驻会话服务 |
| 16 | `context use` | 选择当前检材并回到检材根目录 |
| 17 | `context get` | 查看会话上下文 |
| 18 | `context set` | 切换当前检材或镜像内目录 |
| 19 | `timezones get` | 查看有效显示时区、来源及自动识别结果 |
| 20 | `timezones set` | 保存文件时间的显示时区 |
| 21 | `files tree list` | 列出目录内容 |
| 22 | `files get` | 查看文件节点属性 |
| 23 | `files read` | 读取文件内容 |
| 24 | `files search` | 在文件内容中搜索关键词或正则 |
| 25 | `files strings list` | 提取文件中的可打印字符串 |
| 26 | `system get` | 查看版本、构建功能与会话协议 |
| 27 | `tasks wait` | 等待后台任务与插件任务结束 |

## 附录 C Windows 处置模块公开函数盘点

以下为固定版本 actions.rs 的公开函数，其中包含辅助方法，数量不等于处置动作数量。P0 需继续核对 UI 调用点、动态参数和 collect 子项。

| 函数 | 初步职责 |
| --- | --- |
| `log_path` | 处置日志路径 |
| `kill_process` | 结束进程 |
| `clear_hidden` | 恢复隐藏属性 |
| `reveal_in_explorer` | 在资源管理器定位 |
| `open_regedit` | 在注册表编辑器定位 |
| `can_disable` | 启动项是否允许禁用 |
| `disable_startup` | 禁用启动项 |
| `stop_service` | 停止服务 |
| `enable_service` | 启用服务 |
| `enable_task` | 启用任务 |
| `delete_task` | 删除任务及相关备份 |
| `blocked_ips` | 查询已封禁 IP |
| `blockable_ip` | 检查是否可封禁 |
| `block_ip` | 封禁 IP |
| `unblock_ip` | 解除封禁 |
| `quarantine_dir` | 隔离目录 |
| `quarantine_list` | 隔离清单 |
| `quarantine_file` | 隔离文件 |
| `restore_quarantine` | 恢复隔离文件 |
| `sha256` | 文件 SHA256 |
