# P0／P1 子项复核清单

日期：2026-10-28。结论：0.9.1 交付摘要范围通过本机验收；P0／P1 **总体门槛仍未全部满足**。以下四种状态互不替代：已盘点、合成验证、当前主机验收、未验收。旧版本证据明确列版本，不冒充本轮重跑。源码包恢复后可按同名脚本复现；公共验证文件在独立验证包 artifacts/ 中。

## P0 基线与可行性

| 子项 | 入口与实现 | 验证证据与状态 | 剩余缺口 |
| --- | --- | --- | --- |
| P0-01 固定源码／许可／子模块 | baseline.lock.json；bootstrap_upstream.py；THIRD_PARTY_NOTICES.md | patch-0.9.1-verification.json：两固定提交、14 补丁／33 文件逐阶段 SHA 与 CRLF 重放通过；已盘点 | 获取及重放不等于全部原程序功能运行 |
| P0-02 LC 153 注册入口与 CLI 映射 | lib.rs／commands.toml；docs/generated/capabilities.json | p0-p1-0.9.1-review.json：153 注册项与当前固定源码集合相等；174 上游目录／7 替代、27 原生 CLI、7 本地扩展分列；已盘点 | 每入口的全格式矩阵未逐项验收；附录逐条留缺口 |
| P0-03 WI collect／report／actions | src/collect/mod.rs 的十阶段、report.rs、actions.rs；114 个公开函数 | docs/generated/p0-p1-review-0.9.1.json 按源文件／行逐项列入口；与既有盘点一致；已盘点 | 函数计数不等于采集子项或处置动作。动态 UI 回调、权限和全部基线检查需逐项差分 |
| P0-04 两引擎构建及依赖 | BUILD-NATIVE.md；两个 Windows 构建脚本 | 0.9.0：原生采集器 34 单测及未压缩 Release 构建；本轮二进制 SHA 与前版相等；当前主机已验收子集 | 本轮未重建原生；完整可选构建、干净机器及原生 GUI 未验收 |
| P0-05 LC 首条真实链路 | NativeEvidenceAdapter／verify-native-app.ts | native-app-0.9.1-verification.json：实际常驻 CLI，目录／FAT12／NTFS／iOS、2 GiB 文件及失败／取消；合成验证＋当前主机验收 | 全部容器／文件系统、物理设备、写监测未验收 |
| P0-06 WI 真实结构与采集窗口 | CollectionService／WindowsCollector；ScanReport／AcquisitionService | 0.9.0 两次真实桌面采集；本轮 delivery-0.9.1-private.json 只读复用并独立核对；当前主机验收 | 非管理员、一天、无额外 EVTX；各 5 错误／2 缺口不能解释为覆盖完整 |
| P0-07 格式／样本矩阵 | BITLOCKER-COMPATIBILITY.md；IMPLEMENTATION-0.6.3.md | 历史合成 NTFS 4Kn 三算法 × RAW／固定／动态 VHDX 九组合；外部样本分列；合成验证 | Windows 创建真实 4Kn、差分父链、其他凭据／格式未验收；本轮未重跑全部矩阵 |
| P0-08 驱动／权限／系统支持 | baseline 原生依赖；BUILD-NATIVE.md | DLL 文件 SHA 已核对；已盘点 | DLL 存在不等于驱动安装／挂载成功。其他 Windows、Server、管理员、原 GUI、驱动／安装分发未验收 |
| P0-09 性能及规模 | PLAN.md §13 性能目标；现有有界枚举／节点缓存 | 原生 2 GiB 长任务、跨页目录及取消已在相关脚本验证 | 50—200 GB／百万索引、长期资源及干净环境压力测试未验收，不宣称达标 |
| P0-10 采集项／处置子项缺口 | collect 子模块、ui/export.rs、actions.rs | 原报告错误／日志缺口和原生警告保存；已盘点＋当前主机聚合链路验收 | WI 单项权限失败、EVTX、系统改动类动作尚未逐动作验收；未执行现场处置 |

## P1 壳层与契约

| 子项 | 入口与实现 | 验证证据与状态 | 剩余缺口 |
| --- | --- | --- | --- |
| P1-01 桌面壳与设计 | App.vue／tokens.css／Overview／Collector／EvidenceBrowser | 当前生产 Electron 界面；delivery-0.9.1-synthetic.png 与 offline.png 已人工视检；当前主机验收 | 不等于全部页面／无障碍／其他系统矩阵完成 |
| P1-02 桥接隔离 | preload.ts／main.ts trusted guard；contracts.requestSchema | pnpm check 边界、契约与类型检查；127 自有测试通过／1 平台跳过 | IPC 路径已验证；不宣称操作系统隔离 |
| P1-03 引擎握手／会话 | LovelyCarveSession／NativeEvidenceAdapter | native-app-0.9.1-verification.json：实际执行、分页、释放／重开／重启 | 握手不是所有后端能力通过；其他系统句柄行为未验收 |
| P1-04 案件和 SQLite 所有权 | CaseService／Repository／schema v7 | migration.test.ts；原 v1—v6 快照／回滚／WAL；delivery.test.ts 单读事务释放后并行连接写入 | 原生案件管理全部锁定／移除操作尚未映射；无跨引擎统一事务 |
| P1-05 身份／来源／时间／大整数 | EvidenceRecord／SourceFingerprint／SourceView／parseLosslessJson | 原生来源回归、delivery.test.ts 纳秒源时间与 u64、原记录 SHA、两个整盘范围分列 | SourceRef 尚未覆盖所有数据库表字段／雕刻非连续范围；元数据指纹不是内容哈希 |
| P1-06 原生浏览／预览 | EvidenceBrowser→files.list／preview | native-app-0.9.1-verification.json；本轮实际 CLI 与目录 Electron 回归 | SQLite／Realm／Office／音视频完整原生预览未接入；有界分页与索引上限仍存在 |
| P1-07 WI JSON 导入／浏览 | Acquisition／ReportBrowser／AcquisitionReader | report-0.9.1-api.json、report-0.9.1-desktop.json；原文字节／未知／异常与源时间保留；当前主机验收 | 顶层导入校验与181已知字段投影不等于所有嵌套字段严格 schema |
| P1-08 异步任务／进度／取消 | TaskService／文件任务／CollectionService／DeliveryService | tasks／collection／delivery 单测；实际文件任务取消；交付取消无成功清单 | 运行任务在内存，无持久队列／崩溃续跑；本轮不增加导出历史 |
| P1-09 写入边界／异常语义 | checkedOutputPath／原生导出／DeliveryOutputAdapter | native-app 与 delivery 测试：证据源拒绝、源变更、冲突、写入失败／取消／提交前回读失败 | 未知旧报告来源目录无法重建；摘要显式标缺口。所有容器的持有句柄身份绑定未完成 |
| P1-10 案件隔离／迟到响应 | Store／DeliveryPanel／ReportBrowser | delivery-0.9.1-synthetic-desktop.json：案件切换、重新生成、逆序释放旧页响应；报告 Electron 回归 | 不提供跨案件关联聚合；旧快照 ID 必须刷新 |
| P1-11 案件交付摘要 | 概览→delivery.prepare／page／export | delivery-0.9.1-synthetic.json：22 原记录；private.json：29 原记录、22 附件；两套 Electron 与独立 SQLite 审计；当前主机验收 | 不复制报告／附件；旧字段缺口保留。批次从持久逐文件记录汇总，未保存项未知 |
| P1-12 可复现交付／版本 | package-source.py／package-release-0.9.1.py | delivery-0.9.1.json：文件清单、CRC、SHA、前版及二进制不变、私有排除 | 源码包＋验证包；未提供安装器、签名分发或完整原生能力包 |

机器可读逐入口附录为 [p0-p1-review-0.9.1.json](generated/p0-p1-review-0.9.1.json)。所有逐入口行均保守标为已盘点；运行通过的范围由上表及对应版本证据界定，不能由盘点行数推断完成比例。
