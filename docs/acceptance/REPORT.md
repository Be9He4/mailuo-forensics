# 当前总体验收登记

0／22项整项门槛通过。
已登记的父项场景覆盖为 0／77，按父项分别计数。22 项父项中有 19 项的完整定义待完成，分母仅覆盖已登记场景。
登记条目中 36 项有已接入记录，3 项单列独立CLI或传输证据，143 项已登记补充盘点或限定证据，418 项尚无以上登记。
历史保留：61 份回执、3 份候选构建记录；不计当前覆盖。 [口径与恢复条件](README.md) · [复现与外部阻断](../PARITY-REPORT.md)

已核对并编排22个父项、600条固定条目及129处UI引用，形成61个可执行子场景。通过覆盖仅依据下表实际回执。[执行计划](SCENARIO-PLAN.md)

| 门槛 | 状态 | 已登记场景覆盖 | 定义 | 证据 | 剩余工作 |
| --- | --- | --- | --- | --- | --- |
| P0-01 固定来源／许可／子模块 | unaccepted | 0/3 | complete | p0-01-source-baseline（历史）、p0-01-patch-replay-linux-20261130（历史）、p0-01-patch-replay-windows-20261202 | 历史通过；当前 30 份补丁已在 Linux 重放。需用当前来源锁和完整原程序／候选产物，复验原三场景并重绑。 |
| P0-02 LC映射 | unaccepted | 0/11 | pending | p0-02-lc-mapping（历史）、p0-02-lc-core（历史）、native-app-0.9.2-verification（历史）、search-0.10.0-verification（历史）、source-hash-0.10.0-native（历史）、logical-hash-0.10.0-native（历史）、batch-0.10.0-native（历史）、directory-0.10.0-native（历史）、p0-02-lc-superseded（历史）、p0-02-lc-automatic-index-cancel（历史）、search-0.10.0-index-cancel-regression（历史）、p0-02-lc-protocol（历史）、p0-02-lc-entry-evidence（历史）、p0-02-lc-untraced-cli（历史）、p0-02-lc-residual-audit（历史）、p0-02-lc-forensic-fixtures（历史）、p0-02-lc-usn-window（历史）、lc-usn-candidate-verification（历史） | 143行补充盘点中仍有78行缺运行或替代证据。固定CLI大USN窗口漏标截断；隔离候选修复实测通过。完整契约、桌面接入和环境矩阵待验收。 |
| P0-03 WI子项 | unaccepted | 0/3 | pending | wi-offline-evtx（历史）、wi-offline-report（历史）、wi-offline-desktop（历史） | 三个保存EVTX的文件读取与应用诊断已验证。辅助函数／回调不是独立功能数；其他数据源、循环分支和失败传播仍未完整差分；合成投影不是Windows源查询验收 |
| P0-04 构建／原程序 | unaccepted | 0/2 | pending | p0-04-wi-release（历史）、p0-04-lc-release（历史） | 本机LovelyWinInspect及LovelyCarve轻量CLI的x64锁定Release通过。完整可选构建、原GUI、依赖分发及干净机器待验。 |
| P0-05 首条真实链路 | unaccepted | 0/4 | pending | p0-05-core-evidence-chain（历史） | 本机固定CLI及生产Electron通过目录、FAT12、NTFS非驻留文件和iOS明文备份四条核心链路。其他容器、真实物理设备、独立写监测、源变化与设备短读矩阵及原GUI流程待验。 |
| P0-06 WI真实结构 | unaccepted | 0/3 | pending | wi-offline-evtx（历史）、wi-offline-report（历史）、wi-offline-desktop（历史） | 三个保存EVTX的文件读取与应用诊断已验证。采集仍为partial；未提权，原5错误／2缺口保留；13条其余事件未做EVTX字段差分，9条单向匹配不证明完整性；不能再采集来绕过旧失败 |
| P0-07 格式／样本 | unaccepted | 0/2 | pending | p0-02-lc-forensic-fixtures（历史）、p0-02-lc-usn-window（历史） | 自有NTFS含稀疏非驻留USN V3、结构预览、加密卷和线性RAID已有限定证据。真实Windows创建4Kn、其他凭据／父链和其余格式待验收。 |
| P0-08 系统／驱动／EVTX | unaccepted | 未登记场景 | pending | 待关联 | 其他Windows／Server、管理员、7未导出通道、驱动安装／挂载均未验收；需专用环境，不擅自提升本机权限 |
| P0-09 性能 | unaccepted | 0/10 | pending | p0-09-source-scale-50gib（历史）、p0-09-index-scale-1000000（历史）、p0-09-index-scale-visible-results（历史）、p0-09-source-scale-100gib（历史）、p0-09-sequential-reads（历史）、p0-09-soak-linux-20261130 | 50／100 GiB、百万FAT32页面P95及同卷限流通过。八小时重跑已完成240轮，功能、取消、退出和清理通过；私有内存长期稳定性待确认，长时场景未计通过。200 GiB、跨卷、异盘、复合存储、自动建索引、冷启动及干净环境仍待验。 |
| P0-10 采集／处置 | unaccepted | 0/4 | pending | wi-offline-evtx（历史）、wi-offline-report（历史）、wi-offline-desktop（历史）、p0-10-wi-failure-20261117（历史）、p0-10-collector-import-linux-20261130 | 保存EVTX、固定／候选失败与BITS差分、取消／缺输出及生产桌面报告已验。固定版本已知差异继续保留；真实数据源和逐项处置待验。 |
| P1-01 壳层设计 | unaccepted | 未登记场景 | pending | 待关联 | 完整页面、无障碍、其他系统及真实数据原GUI全流程仍未验收 |
| P1-02 桥接 | unaccepted | 0/4 | complete | p1-02-bridge-desktop（历史）、p1-02-bridge-protocol（历史） | 历史四场景通过；当前缺版本 30 桥接原回执和构建，需按原范围复验生产 Electron 与协议负例。 |
| P1-03 会话 | unaccepted | 0/4 | pending | p1-03-case-gate（历史） | 当前Windows 10.0.26100四个场景已验证。其他目标系统仍需验证进程退出、句柄释放和异常退出后的锁重取。 |
| P1-04 案件／存储 | unaccepted | 未登记场景 | pending | p1-04-case-rename-20261118（历史）、p1-04-case-archive-trial-20261118（历史）、p1-04-case-archive-crash-20261118（历史）、p1-04-evidence-boundaries-20261118（历史） | 限定桌面证据：[案件改名](CASE-RENAME-0.10.0.md)跨关案、重开和重启，原生案件 ID、检材归属及历史不变；[Windows x64 试用包复验](../../artifacts/mailuo-forensics-0.10.0-case-archive-win-x64-trial-verification.json)验证同路径双案件仅移除目标检材登记，归档跨重启可查看只读摘要，恢复活动案件和原检材 ID 后时间线与操作历史保留，原始字节不变。[归档／恢复提交边界](CASE-ARCHIVE-CRASH-0.10.0.md)四个应用进程强退场景已通过：提交前保留原状态，提交后保留新状态；归属、历史和原生 ID 保持，重试成功。[五个新增强退场景](CASE-ARCHIVE-CRASH-0.10.0.md#v9-检材登记与原生会话释放)覆盖移除／恢复登记各自提交前后，以及归档收到原生关案响应、尚未完成进程释放时退出。跨引擎一致性、其他释放阶段与断电待验。 |
| P1-05 来源／精度 | unaccepted | 0/3 | pending | wi-offline-evtx（历史）、wi-offline-report（历史）、wi-offline-desktop（历史） | 三个保存EVTX的文件读取与应用诊断已验证。所有数据库字段／恢复非连续来源SourceRef仍未覆盖；元数据指纹不是内容哈希 |
| P1-06 浏览／预览 | unaccepted | 0/5 | pending | p1-06-structured-preview（历史） | 当前Windows五个结构化预览场景通过。SQLite恢复仍有6个已知标记缺失，带盐原始密钥恢复不支持，Realm缺独立解析器，CSV保留已知末行限制。Office／媒体／归档完整变体、租约及其他环境待验。 |
| P1-07 报告 | unaccepted | 0/3 | pending | wi-offline-evtx（历史）、wi-offline-report（历史）、wi-offline-desktop（历史）、p0-10-wi-failure-20261117（历史） | 三个保存EVTX的文件读取与应用诊断已验证。顶层与已知字段投影不等于全部嵌套模型严格schema；9条来源支持不证明全部事件完整性；离线诊断保留、错误页、部分摘要与旧报告未知已复验；固定版读取失败与错误过滤仍有缺口。 |
| P1-08 任务 | unaccepted | 0/3 | pending | p1-08-evidence-hash-crash（历史） | 整检材哈希中断、提交保护和生产任务中心已验。通用持久队列、实际checkpoint续跑及其他任务族的提交边界仍待验。 |
| P1-09 输出／异常 | unaccepted | 0/3 | pending | p1-09-output-boundary（历史） | 本机检材路径、引用报告／附件目录及同名输出三场景通过。真实磁盘满、短写、容器句柄身份绑定及旧报告来源缺失仍待验。 |
| P1-10 隔离／迟到响应 | unaccepted | 0/4 | pending | p1-10-production-isolation（历史）、p1-10-visible-case-selection（历史） | 当前生产Electron的显式归属、反序摘要、切换及迟到关闭、同名案件可见标识四场景通过。其余预览／查询、窗口生命周期及授权跨案件关联待验。 |
| P1-11 交付摘要 | unaccepted | 0/4 | complete | p1-11-delivery-gate（历史） | 历史四场景通过；当前缺版本 30 回执及私有历史摘要证据，需按原范围受控复验，不重新开展现场采集。 |
| P1-12 可复现交付 | unaccepted | 0/2 | pending | p1-12-archive-candidate（历史）、p1-12-search-long-path-candidate（历史） | 深路径搜索在独立0.10.0修复候选通过短／深路径离线重建及桌面回放，固定CLI默认未切换。签名安装器、完整原生依赖分发、干净环境与正式冻结仍待验。 |

## 批次顺序

1. 核对全部父项及未评审入口，展开可执行子场景
2. 独立WI事件失败传播与BITS修复候选
3. 逐入口实现、持久恢复及来源一致性
4. Release完整构建、原GUI及独立格式样本
5. 专用系统权限驱动、真实4Kn及规模测试
6. 冻结、干净环境及封包
