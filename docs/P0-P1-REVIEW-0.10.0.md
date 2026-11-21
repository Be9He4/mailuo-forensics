# 全项目验收增量：0.10.0开发阶段

2026-10-30。用户已明确全项目全部P0／P1能力与环境验收。原22项门槛全部保留，本表只记录当前增加的实际接入与证据，不以当前阶段结束全目标。

| 子项 | 固定来源与实际入口 | 现状及证据 | 未完成范围 |
| --- | --- | --- | --- |
| P1-12 可复现候选归档 | 固定源码范围、候选打包、全新解包及离线锁定依赖 | 两个 ZIP 独立清单核对、确定性重封、短路径离线重建及四类桌面核心链路通过。 | 深层路径搜索、正式冻结、签名安装器、完整分发和干净目标机待验。[候选归档](acceptance/ARCHIVE-CANDIDATE-0.10.0.md) |
| P1-06 结构化预览 | 固定 CLI、生产 Electron、SQLite 及 Python 夹具 | SQLite WAL、恢复及 SQLCipher、Realm、BCP、CSV／TSV 五场景复验。SQLite 125 行逐格核对。 | 恢复仍缺6个已知标记，Realm 缺独立解析器，其他格式、变体和环境待验。[结构化预览验收](acceptance/STRUCTURED-PREVIEW-GATE-0.10.0.md) |
| P0-05 核心检材链路 | 固定 CLI、生产 Electron、独立 SQLite 及 TSK | 目录、FAT12、NTFS 非驻留及 iOS 明文的登记、读取、搜索定位、哈希、导出和关闭通过。 | 其他容器、物理设备、写监测及原生 GUI 待验。[核心检材链路](acceptance/CORE-EVIDENCE-CHAIN-0.10.0.md) |
| P1-10 案件隔离 | 生产 Electron、固定 CLI、真实 IPC 反序和独立 SQLite | 同名菜单按 ID 可区分，五次选择由摘要 ID 核对。双案归属、反序摘要、后台任务留原案及旧关闭回复复验通过。 | 其余预览／查询和授权跨案件关联待验。[案件隔离](acceptance/CASE-ISOLATION-0.10.0.md) |
| P1-09 输出边界 | 固定 CLI、应用文件／批次／目录导出、报告与附件导入及摘要导出 | 当前 Windows 三场景通过，核对源条目及 SHA、失败终态、既有输出和 schema v7。 | 真实磁盘满、短写、容器句柄及旧来源缺失待验。[输出边界](acceptance/OUTPUT-BOUNDARY-GATE-0.10.0.md) |
| P0-04 固定 Release | 锁定 Cargo、独立源码副本和 MSVC 构建 | LovelyWinInspect 及 LovelyCarve 轻量 CLI 的 x64 构建及 PE 核对通过。前者验证版本／帮助，后者验证 JSONL v3 及精确字节。 | 完整可选构建、原 GUI、依赖分发和干净机器待验。[原生 Release](acceptance/NATIVE-RELEASE-0.10.0.md) |
| P1-08 整检材哈希中断恢复 | `evidence.hash`、持久登记、`evidence.operations`、生产任务中心 | 实际物理读取中断和逻辑哈希提交后退出均通过。活进程保持原状态，重启中断记录原 ID，重试获得新 ID。 | 其他任务族、通用持久队列和断点续跑仍待验。[整检材哈希恢复](acceptance/HASH-RESTART-0.10.0.md) |
| P0-09 生产桌面长时负载 | 固定 CLI、生产 Electron 正常 IPC、独立进程及文件采样 | 三轮试跑中核对24项任务终态，旧租约失效、原生子进程退出和缓存清理均通过。 | 正式八小时结果、冷缓存启动及其他环境待验证。[长时验证](acceptance/DESKTOP-SOAK-0.10.0.md) |
| P0-09 同磁盘重读取 | `evidence.hash`、内容搜索和 SQLite 恢复，经 Windows 分区路径识别磁盘 | 两个案件同卷争用、关闭释放和配置上限 2 通过。同盘跨卷、异盘和未知身份有单测。 | 同盘跨卷、异盘和复合存储仍需实机核对。[同磁盘重读取验收](acceptance/SEQUENTIAL-READS-0.10.0.md) |
| P0-09 百万文件索引 | 固定 CLI、生产 Electron 桥和搜索面板、独立 SQLite | 100 万个样本文件及父目录核对。文件名查询短时检查任务完成状态后，当前页面筛选两次 P95 均低于 300 ms。 | 其他文件系统和环境仍待验。[百万索引验证](acceptance/INDEX-SCALE-0.10.0.md) |
| P0-09 物理源哈希规模 | 固定 CLI 登记、`evidence.hash`／`tasks.cancel`、独立 SQLite 查询 | 实际分配的 50／100 GiB RAW 完整哈希和进行中取消通过。同卷不同检材可同时读到字节，复现默认限流缺口。 | 200 GiB 需可写空间，冷启动、同盘限流、八小时和干净环境待验。[规模验证](acceptance/SOURCE-SCALE-0.10.0.md) |
| P1-03 案件会话 | `cases.runtime`／`open`／`close`／`nativeOpen`／`nativeLock`、固定 CLI 及生产 Electron | 当前 Windows 四场景已登记。关闭时实际 CLI 进程已退出，旧租约失效，可重取进程锁。异常退出与故障重试通过。 | 其他目标系统的句柄释放和锁重取仍需验证。[会话验收](acceptance/CASE-SESSION-GATE-0.10.0.md) |
| P1-02 桥接 | 生产 Electron preload／IPC、应用契约及固定 CLI 会话 | 四场景通过。两类越权调用拒绝、真实CLI v3和范围字节对照、10项协议正反例及模块边界 | 启动路径来自受信本地配置。其他Windows和安装分发由各自门槛验收。[桥接验收](acceptance/BRIDGE-GATE-0.10.0.md) |
| P0-02／P0-07 USN读取窗口 | 固定CLI与隔离候选分页差分 | 非驻留稀疏V3通过，固定CLI越界漏标复现，候选正确标注截断，恰达上限与既有分页保持一致 | 固定版缺陷保留，候选未切换默认程序。真实大型日志、桌面接入及环境矩阵待验收。[窗口验证](acceptance/LC-USN-WINDOW-0.10.0.md) |
| P0-02／P0-07 自有样本实测 | 27条固定CLI命令，28行登记 | 25条限定差分、2条拒绝路径。三条USN原字段、ADS、结构预览、雕刻、FAT12、RAID、四份加密容器及会话通过 | 78行仍无运行或替代证据。桌面接入和环境矩阵待验收。[自有样本验证](acceptance/LC-FORENSIC-FIXTURES-0.10.0.md) |
| P0-02 剩余入口复核 | 143行固定CLI与桌面替代流程 | 25条合成差分，1条仅验证拒绝，21行关联应用替代，2行关联上一批替代CLI。类别有交叉 | 该批记录103行缺运行或替代证据，后续实测见上一行。[剩余入口复核](acceptance/LC-RESIDUAL-0.10.0.md) |
| P1-11 交付摘要 | delivery.prepare／page／export | 27项快照、失败及独立审计测试，新合成案件经实际CLI和生产Electron分别对照22条记录。旧私有回执覆盖29条、两次采集各5错误／2缺口 | 批次未保存项继续显示未知。交付范围为摘要与引用。[门槛验收](acceptance/DELIVERY-GATE-0.10.0.md) |
| P0-02 逐入口证据及CLI协议 | 19行应用调用、1行JSONL传输、2行独立CLI | 22行关联14份回执。181条命令发现、四种Shell补全输出、12次JSONL请求实测；当前CLI复测iOS及合成4Kn固定VHDX | Shell交互集成、完整协议及格式／环境矩阵待验收。[逐入口证据](acceptance/LC-ENTRY-EVIDENCE-0.10.0.md) |
| P0-02 替代CLI及索引取消 | 固定CLI七替代映射及搜索适配器 | 真实自动任务取消后显式构建与命中通过。七替代入口限定样本通过，181自有／23登记及CLI／Electron回归通过 | 旧接口完整等价、含记录USN、首次自然取消触发点及余下矩阵待验收。见acceptance/LC-SUPERSEDED-0.10.0.md |
| P0-02 原生入口复核首批 | 187行固定目录与适配器对照，实际CLI核心轨迹 | 44行定位源码引用，17命令真实调用。目录／FAT12、搜索定位、三类哈希、导出及失败边界通过，历史取消与批量／目录证据关联 | 7替代入口逐项等价、索引准备偶发取消、143行入口或替代流程及完整变体待复核。见acceptance/LC-CORE-REVIEW-0.10.0.md |
| P0-01 固定来源／许可／子模块 | 固定Git对象、来源锁、补丁重放和源码试包 | 三树2,732文件、gitlink、14补丁／33文件、两候选补丁、421文件试包清单／SHA／CRC通过。要求版本4登记三个必需场景，见acceptance/SOURCE-BASELINE-0.10.0.md | 本项通过。原生发布构建及安装分发分别由P0-04／P1-12验收 |
| P0-03／06／10、P1-05／07 离线事件子场景 | 独立WI候选文件XPath入口及报告诊断概览 | 真实Windows文件API与.NET逐条核对三个保存EVTX共27,482条。17项诊断、5条错误进入实际应用和partial摘要。验收校验器按独立要求及场景回执判定，22项测试通过 | 实时通道、其他系统、管理员、驱动及独立解析器待验收，父项定义仍待完成。见acceptance/OFFLINE-EVTX-0.10.0.md |
| LC-088，P0-02／P1-05／06 CSV子项 | files csv get → files.csv → 工作台CSV／TSV模式 | 13新合成来源，8个Python兼容子集内容对照、实际CLI和生产Electron；125行50／50／25、分隔符／引号换行／空值／宽列／大整数、50000行及16MiB截断、迟到与关闭；32文件178测试／1跳过，见CSV-ACCEPTANCE-0.10.0.md | 固定UTF-8 lossy、宽松引号及空引号末行丢失；计数仅读取窗口、16MiB传输限制，其他编码／大文件／真实案件／环境未验收 |
| LC-001／002，P0-02／P1-05／06 BCP子项 | bcp tables list／bcp rows list → bcp.catalog／bcp.rows → 工作台BCP面板 | 登记目录原始视图；实际CLI与Python预期、生产Electron通过205行跨文件100／100／5、GBK105行、大整数、异常输入、游标／源变化／迟到响应；31文件175测试／1跳过，见BCP-ACCEPTANCE-0.10.0.md | 元数据快照非冻结内容；无索引扫描、8MiB单行及16MiB协议限制、编码替换未知、同编码表拒绝，其他变体／来源／环境未验收 |
| P1-06／09／10 音视频与归档资源子项 | 租约URL原生video／audio，64MiB内SDK兼容入口，密码表单及取消提示 | 13新合成文件：72.5MiB真实VP8载荷800帧独立解码、首尾定位、MP4／WebM／大PDF、AES／ZipCrypto／嵌套／上限、准备取消／B案租约保留、受控I/O故障及源SHA／时间／schema核对；30文件172自有测试／1跳过及相关回归通过，见MEDIA-ARCHIVE-ACCEPTANCE-0.10.0.md | 真实磁盘满／断电、其他编码封装／复杂文档／深层分卷归档、多GiB／长期资源及其他环境仍未验收；不把映射扩展当全格式完成 |
| P1-03／04／08／09／10 案件会话子项 | cases.runtime／open／close／nativeOpen／nativeLock → 概览会话面板及原生端口 | 已接入逐检材归属／原生锁／关闭屏障与任务等待／资源释放失败及重试；双合成案件CLI＋独立SQLite＋真实进程异常退出＋生产Electron通过，29文件170自有测试／1跳过；见CASE-LIFECYCLE-ACCEPTANCE-0.10.0.md | 逻辑锁仍允许设置写入；整体只读锁、删除／改名、通用持久恢复、跨引擎幂等及其他环境未完成；不宣称整行门槛通过 |
| LC-079，P0-02／P1-06 | fs_sqlite_preview → files sqlite get → files.sqliteSchema → 检材分析／SQLite／读取结构 | implemented；实际固定CLI、应用API及生产Electron读125行WAL合成库，结构／视图／实际WAL／来源／逐表错误与截断字段保留；sqlite-0.10.0-native.json／desktop.json | SQLCipher v3／v4／raw64的合成夹具与raw96读表边界已有实际证据；其他配置、虚表／大库、真实案件及更多容器组合未验收 |
| LC-081，P0-02／P1-05／06 | fs_sqlite_table_rows → files sqlite rows list → files.sqliteRows → 表选择／分页／排序 | implemented；50／25／0行分页、i64上下界、NULL／BLOB长度及无效排序语义验证；原生静默忽略无效列，适配层报错 | 原始BLOB字节／长文本不是该接口输出；数据原文仍由源文件保留；SQLite全变体未验收 |
| P1-01／02／10 | SqlitePreview.vue → 明确bridge请求；契约限制key／页数／i64偏移 | 160自有测试／1跳过，类型／边界／生产构建；Electron真实CLI、密钥内存清理与迟到响应通过。表区域限高滚动，分页独立显示 | 无障碍／其他系统／全页面矩阵仍未全部验收 |
| LC-080，P1-05／06 | fs_sqlite_deleted_records → files sqlite deleted-records list → files.sqliteRecovery → 读取恢复候选 | implemented；140个已知删除标记恢复134个，50条UI分页，notes／omitted／归属／置信度／WAL帧／溢出链保留；SQLCipher限定矩阵及8项RustCrypto原生对照通过 | 未覆盖组合见SQLITE-ACCEPTANCE-0.10.0.md；不把候选当删除事实，不承诺完整恢复 |
| LC-082／083，P1-05／06 | Realm结构／行 → files.realmSchema／files.realmRows → Realm视图 | implemented；固定官方三文件8表321行13页传输差分、原生时间／关系／错误／截断与Electron分页／迟到响应通过 | 同一解析器的不同接入路径；独立Realm解析器、其他样本／资源矩阵仍缺，见REALM-ACCEPTANCE-0.10.0.md |
| P1-06原类型预览子项 | 固定3.1.2 SDK／异步原生核验副本 → files.richPrepare／richRelease → 原类型 | 11文件限定矩阵：DOCX／XLSX／PPTX／PDF／TXT／CSV／RTF、PNG像素、ZIP包内正文、WAV解码播放、损坏DOCX错误；Range／撤销／取消、迟到准备换文件／案件、非持久session、真实进程退出后缓存回收通过，27文件165自有测试／1跳过；见RICH-PREVIEW-ACCEPTANCE-0.10.0.md | 其他格式／复杂文档／编解码／大文件／导出中断电／旧无标记缓存／独立差分及环境仍待逐项验收，不能以11文件完成P1-06 |
| P1-09／12 原样与可复现 | 旧0.9.5封存包、原CLI／DLL／采集器SHA对照 | 本轮核对原产物及归档不变；主库／WAL／SHM读取前后SHA一致，未新采集 | 0.10.0尚未封存最终包，不是干净环境／安装分发验收 |
| P1-04／08任务终态 | TaskService → workspace.get → 任务中心；实际合成附件导入 | 修复partial／interrupted被归failed及结果隐藏问题；sourceState与unknown明确；28文件167自有测试／1跳过、真实CLI110文件及Electron部分成功／迟到／重启、22记录摘要核对通过，见TASK-OUTCOME-REVIEW-0.10.0.md | 通用持久队列／checkpoint恢复／跨引擎幂等提交、原生案件锁定／移除完整映射仍未完成；未新采集 |

原生SQLite为进程内VFS缓存：WAL导入失败可能只能反映在原生诊断，sidecars为空不能证明没有WAL；界面保留未知解释。表刷新不重新读取源，重新读取须释放并重开检材。现有来源身份绑定及其他容器／文件变化门槛继续有效，不将缓存解释为外部源的实时状态。

当前SQLite三入口已接入；继续完整SQLite恢复矩阵及其余类型与全部22项门槛；其他Windows／Server、管理员、驱动和Windows真实4Kn仍需专用环境／样本。当前主机不再采集、不提权、不处置。
