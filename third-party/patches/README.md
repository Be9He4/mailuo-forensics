# 固定上游的本地补丁

LovelyCarve 始终固定为 cf727b2bb09002e2513762cf3989cd3bccf0d8f8；依次应用下列 18 份补丁。baseline.lock.json 记录补丁及 76 份不同文件的逐阶段／最终 LF SHA-256，bootstrap 和盘点脚本会核验；重叠文件按最后生效阶段核验工作树。

1. lovelycarve-folder-boundary.patch：0.1.4 的目录、实际根身份和 iOS blob 读取修复，0.2.1 未修改。SHA-256：22a6f7afe566d34b58403a89ac307b91b03dc35016c9376521cfb201576ddae2。
2. lovelycarve-file-jobs.patch：原生单文件后台任务；0.2.1 在 export 模式增加 expectedParent（path、device、fileId），创建暂存前核对并固定 Windows 目录路径至发布结束。SHA-256：776fecbf6c25cf5e3e4ad9c35c3b90f219e8aca2ea8f87f0ae26a780ff5a81b5。

3. lovelycarve-search-jobs.patch：0.3.0 薄异步搜索启动、预注册取消及离线案件搜索记录读取；SHA-256：8bd4e70b484311cfbc8fcd247d58f45def578db84be066f0fe2d1fc2b0c81336。原始 searches create 等待语义保留，命中序号通过 afterSeq 定位。

应用导出和搜索需要匹配的重新构建 CLI。原 files hash/export 保持兼容。原始命令盘点仍为 174，本地扩展按 baseline.lock.json 单列；以下保留历史阶段说明；当前 7 条本地扩展，实际 CLI 为 181。

定向配方：just test file_jobs、just test folder_image、just test core::common::export。应用复现入口：pnpm test:output-boundary、pnpm test:release-ui。原生测试后按 scripts/build-native-windows.ps1 重新构建，再对最终二进制做应用验收。

搜索定向配方 just test global_search；应用入口 pnpm test:search、pnpm test:search:desktop。python scripts/verify-patches.py 在干净 CRLF 基线逐步核验补丁阶段及最终哈希。

实际结果与平台边界见 docs/REPAIRS-0.2.1.md 及 docs/IMPLEMENTATION-0.3.0.md。保留上游及 vendored 组件的原许可和署名。

4. lovelycarve-checked-open.patch：0.3.1 审核修复。searches sources open 在发布镜像和启动案件索引前检查 reader 捕获的根身份；目录索引指纹加入实际根路径、设备号及文件 ID，注册前同步淘汰不同指纹的派生卷索引。前三补丁字节不变，第四补丁及七个阶段文件哈希见 baseline.lock.json。应用仍在返回后核对指纹；刷新失败关闭所属代次，无自动重试。

定向配方 just test checked_source，根替换及旧错误索引恢复入口 pnpm test:search:identity；最终验收见 docs/IMPLEMENTATION-0.3.1.md。新增 searches sources open 单列为第四条本地扩展。

5. lovelycarve-search-repairs.patch：0.3.2 目录条目上限完整性修复，覆盖 Host 扫描与备份展开；目录快照及分页合并 reader 截断状态，目录派生指纹升级 v2 以淘汰旧索引。第五补丁修改五个文件，最终共 21 个不同文件；阶段哈希见 baseline.lock.json。定向配方 just test folder_limit，真实 CLI 兼容入口 pnpm test:search:completeness。

6. lovelycarve-ios-unlock-jobs.patch：0.4.0。增加 ios-backups jobs create，复用原解密器并为新任务单列 IosBackupUnlockJob；子视图稳定身份、实际根／父会话核验、案件登记及任务结果先于成功终态发布。原同步 unlock 的默认随机子 ID、等待语义和隐藏任务类型保留；清单不可读行／未解析大小进入投影 truncated。第六补丁 12 个阶段文件，前五补丁不变，阶段及最终哈希见 baseline.lock.json。当前六补丁共 23 个不同文件，实际 CLI 为 179 条。定向配方 just test folder_image::ios_tests，应用真实验证入口 pnpm test:ios、pnpm test:ios:races、pnpm test:ios:desktop。

7. lovelycarve-bitlocker-jobs.patch：0.5.0 的恢复密码异步任务、准备与提交分离、源元数据／会话检查、分区索引刷新和 BitLocker NTFS 打开错误传播。涉及九个阶段文件，前六补丁不变；哈希以 baseline.lock.json 为准。旧同步解锁接口不变，原始 174 条 CLI 加六条本地扩展，当前共 180 条。

8. lovelycarve-bitlocker-vhdx.patch：0.6.0。异步恢复密码任务允许 RAW／无父链 VHDX；已解锁 BitLocker 的搜索 worker 共享原会话，避免重新打开容器丢失内存解锁状态。复用原读取器的同步，不转储 RAW、不改变原始镜像和分区身份。前七份补丁字节不变，新增两个阶段文件，最终 26 个不同文件、180 条 CLI；阶段及补丁哈希见 baseline.lock.json。真实 CLI／应用／Electron 验证入口见 docs/IMPLEMENTATION-0.6.0.md。

9. lovelycarve-ntfs-4kn-repairs.patch：0.6.1。目录索引残留条目的 deleted 取对应 MFT 记录 IN_USE 标志，避免被硬编码的未删除状态掩盖；保留原元数据及读取能力。Windows 索引只读 URI 保留规范路径的扩展前缀，修复长路径无法打开；两项均有实际复现和定向回归。前八补丁不变，最终 28 个不同原生文件、180 条 CLI；哈希以 baseline.lock.json 为准。

10. lovelycarve-store-stamp-snapshot.patch：0.6.3。检材数据库的 application_id／user_version 通过单条 SQL 从同一读快照读取，避免首次建库提交夹在两次 PRAGMA 之间时拼出错误版本；新增并发复现，保留版本拒绝规则，不增加重试。前九补丁不变，最终 29 个不同原生文件、180 条 CLI；哈希以 baseline.lock.json 为准。

11. lovelycarve-logical-disk-hash-job.patch：0.7.3。原同步 image_hash_compute 与新 images hash-jobs create 共用原始逻辑磁盘哈希管线；新任务固定严格读取／SHA-256，预登记、结构化故障报告和结果先于终态发布。仅接入单文件 RAW／无父链 VHDX，拒绝派生明文和分段集，不改变原同步接口或其他算法。前十补丁不变，6 个阶段文件，最终 31 个不同文件、181 条 CLI。定向配方 just test hash；实际对照与桌面入口 pnpm test:logical-hash、pnpm test:logical-hash:desktop；阶段哈希以 baseline.lock.json 为准。

12. lovelycarve-search-long-path.patch：Windows SQLite search.db 及 WAL 保留扩展路径前缀；建库失败在任务终态保留原始错误（5 个阶段文件）。
13. lovelycarve-ntfs-time-source.patch：区分 NTFS 目录索引与 MFT 的 `$FILE_NAME` 修改时间来源，不以同值推断来源（32 个阶段文件）。
14. lovelycarve-usn-window.patch：USN 视图的 64 MiB 窗口留有未读数据时标记截断，总数未知（3 个阶段文件）。
15. lovelycarve-ntfs-timeline.patch：在第 14 项之上区分日志缺失与截断；文件时间线及 CSV 保留原始时间、时间来源与源记录标识（5 个阶段文件）。
16. lovelycarve-ntfs-recovery-allocation.patch：审计删除 NTFS 文件的簇分配，区分未见复用、已分配及未知；位图只说明采集时的分配状态（6 个阶段文件）。
17. lovelycarve-case-workflow.patch：在第 13 项之上修复普通目录快照缺省时间来源的二进制编码，快照 schema 升至 4（2 个阶段文件）。

第 12–17 份与验收登记使用的候选原件逐字节相同，原件保留在 `third-party/candidate-patches/`。新阶段不增加 CLI 命令；当前仍为 181 条（174 条上游命令和 7 条本地扩展）。

18. `lovelycarve-windows-cli-data-home.patch`：Windows 的系统 Known Folder 查询忽略 `XDG_DATA_HOME`。独立 CLI 显式接受绝对目录 `LOVELYCARVE_CLI_DATA_HOME`，让应用把案件登记簿和已安装插件放在工作区；给出非绝对目录时不回落到系统目录。未指定时保留上游默认行为，Linux 和 Tauri 桌面宿主不变。新能力通过 `system get` 宣告，不增加命令。前 17 份补丁、固定提交和 Cargo.lock 不变。

## LovelyWinInspect

固定提交 525087c48a96967705936ed2de3c736385e69931；一项独立补丁 wininspect-headless-exit-code.patch。0.8.0 仅修复 JSON 序列化／写入失败的进程退出码，主程序区分未选 headless、成功和失败，保留原采集流程／格式和原生 0.1.1。三个合成单测、真实 Release 写入失败退出 1、当前权限一天采集及报告导入通过。SHA-256：2170b14288ac883c586a28084cb7be6d4f1e63a104bcb41548fcbf3f32f6d798。详见 baseline.lock.json、IMPLEMENTATION-0.8.0.md；多来源重放独立核验 WI 与 LC，不修改 LC 既有十一补丁。


0.8.2 追加第二项独立补丁 `wininspect-export-warnings.patch`：将已有导出 warnings 写入 `export_warnings.json` 并纳入原生清单，警告文件／清单写入失败传播为导出失败，headless 非零退出且仍尝试保存独立 JSON。前一补丁不变；最终 WI 两文件、总计十三补丁／三十三文件，逐阶段哈希以 baseline.lock.json 为准。原生版本仍为 0.1.1，固定提交和 Cargo.lock 不变。合成导出单测不读取主机证据；真实一天／当前权限／不额外导出 EVTX 的附件包另作私有验收。原生未记录的遗漏不由 warnings 为空推断为不存在。


0.9.0 追加第三项 WI 补丁 wininspect-export-root.patch：headless --export-root 接受显式绝对目录且必须伴随 --export，参数错误在采集前返回非零；未传时保持原 CLI 默认目录行为。应用始终传自有目录，避免回退桌面。新增参数单测，原生版本仍 0.1.1。0.9.0 当时合计十四补丁／三十三文件，阶段哈希见 baseline.lock.json（0.9.0 当时 LC 十一补丁与二进制不变）。

4. `wininspect-console-worker.patch`（WI W1 / 2A）：保留默认 `gui` 与 `LovelyWinInspect --json`，新增可用 `--no-default-features --bin LovelyWinInspectWorker` 构建的独立 Windows x64 Console 入口。复用固定报告模型、采集及渲染，新增 Wire Spec 1.0.0、事件查询诊断、受控目录内原子发布和只读附件；不链接 GPUI、DXGI、更新、GUI 配置或处置。仍不能逐源确认的旧采集结果标为部分完成。固定提交、Cargo.lock、原三个 WI 补丁及生产默认采集器均不变。SHA-256：`7f0ef4b6c696c6e496cc59da986c3e4125d63f20cf6c355291c2099c836367bc`；涉及 14 个文件，阶段与最终 LF 哈希见 `baseline.lock.json`。

5. `wininspect-w2-source-diagnostics.patch`（WI W2 第 1 批）：在原采集调用处记录逐源结果，细化事件通道查询、访问权限、原始 Win32 错误码及限额；未插桩子源仍为 `unsupported`。旁车与阶段计数一致，任一受限结果令有报告的运行成为 `partial`。保留旧 GUI／JSON 报告格式及默认采集器；不增加 Cargo 依赖或处置路由。SHA-256：`a39ab62d1139f52ac96a4e405a498e58447f97f6615d04a678c63731f93c1b36`；18 个阶段文件的 LF 哈希见 `baseline.lock.json`，覆盖与验证见 [STATUS](../../docs/STATUS.md#wi-w2第-1-批逐源采集诊断)。

6. `wininspect-w3-offline-analysis-export.patch`（WI W3）：独立 `analyze` / `export` 读取不超过 32 MiB 的 `ScanReport`。规则版本 `1.0.0` 使用原报告时钟；重导出只渲染快照，发布 13 张 CSV、独立 HTML、规范 JSON 和 SHA-256 清单。拒绝重解析点和覆盖；没有现场附件或处置入口。SHA-256：`6909723e15b9515ad6a03cfe0540931dacf274c5abd53f9f582e6087c344bc20`；10 个阶段文件的 LF 哈希及桌面所用 Worker 的路径与摘要见 `baseline.lock.json`。固定提交、前 23 份补丁和 Cargo.lock 不变。

7. `wininspect-w1-switch-fixes.patch`（VM-1B）：补齐现场文本及非 Microsoft 任务原始 XML；普通权限下通过任务计划程序只读发现已可见任务，单文件读取失败进入旁车和导出警告。附件写失败保留权威报告，发出 `partial / BUNDLE_WRITE`、stderr 和非零退出。EVTX 仅在 Worker 使用 Win32 扩展目标路径和不覆盖写入，清单仍用相对路径。SHA-256：`862457a9c79d35b8bdc9f04856a9c073bece77344f213ad93f114c6d2eb9d87e`；7 个阶段文件见 `baseline.lock.json`。两上游合计 25 份锁定补丁／106 个不同文件，固定提交、前 24 份补丁和 Cargo.lock 不变。
