# 验收登记与独立候选

要求版本27登记 0.10.0 源码与验证候选包的归档核对和同主机离线重建。签名安装器、完整原生分发和干净目标机待验。[候选归档](ARCHIVE-CANDIDATE-0.10.0.md)

要求版本26登记 SQLite／WAL、限定恢复与 SQLCipher、Realm、BCP、CSV／TSV 五个当前 Windows 结构化预览场景。[结构化预览验收](STRUCTURED-PREVIEW-GATE-0.10.0.md)

要求版本25登记 P0-05 的目录、FAT12、NTFS 非驻留及 iOS 明文四条核心链路。[核心检材链路](CORE-EVIDENCE-CHAIN-0.10.0.md)

要求版本24登记同名案件可见标识，复验绑定新生产构建的桥接、会话、任务恢复、摘要、隔离和百万索引回执。[案件隔离](CASE-ISOLATION-0.10.0.md) · [百万索引](INDEX-SCALE-0.10.0.md)

要求版本23登记 P1-10 的三个生产桌面场景，覆盖显式归属、反序摘要响应和后台任务及迟到关闭。完整定义仍待完成。[案件隔离](CASE-ISOLATION-0.10.0.md)

要求版本22登记 LovelyCarve x64 轻量 Release CLI。固定源码构建、独立 JSONL v3 和合成精确范围读取通过，完整 P0-04 定义待完成。[原生 Release](NATIVE-RELEASE-0.10.0.md)

要求版本21登记 P1-09 当前 Windows 输出边界三个场景和 P0-04 的 LovelyWinInspect x64 Release 场景。两项完整定义仍待完成。[输出边界](OUTPUT-BOUNDARY-GATE-0.10.0.md) · [原生 Release](NATIVE-RELEASE-0.10.0.md)

要求版本20登记P1-08的整检材哈希中断、提交边界及生产任务中心三个场景。[整检材哈希恢复](HASH-RESTART-0.10.0.md)

要求版本19绑定八小时生产桌面混合负载的执行配方。三轮试跑通过，正式运行的全部轮次和退出回执待核对。[长时验证](DESKTOP-SOAK-0.10.0.md)

要求版本18登记当前Windows同卷重读取默认限制及配置场景。实机跨卷和异盘仍需验证。[同磁盘重读取验收](SEQUENTIAL-READS-0.10.0.md)

要求版本17登记100 GiB RAW完整物理哈希与取消，复验50 GiB。已复现同卷不同检材可并行读取，200 GiB仍需可写空间。[规模验证](SOURCE-SCALE-0.10.0.md#版本-17-复验)

要求版本16登记当前Windows百万FAT32样本的页面筛选与翻页延迟。两次P95均低于300毫秒，规模门槛仍需其他容量和长时负载证据。[百万索引复验](INDEX-SCALE-0.10.0.md#版本-16-复验)

要求版本15登记P0-09的百万FAT32索引、应用桥分页和页面显示。页面筛选延迟超过300毫秒，性能门槛继续待验收。[百万索引验证](INDEX-SCALE-0.10.0.md)

要求版本14登记P0-09两个场景。实际分配50 GiB的RAW通过完整物理哈希和进行中取消，规模门槛继续追踪索引、其他容量及长期负载。[规模验证](SOURCE-SCALE-0.10.0.md)

要求版本13登记P1-03的四个当前Windows场景。验收总表显示整项通过数、已登记场景覆盖和仍待完成的父项定义。其他目标系统的句柄及锁释放行为仍需验证。[案件会话验收](CASE-SESSION-GATE-0.10.0.md)

要求版本12完成P1-02桥接的四个正式场景，复验本次构建的交付摘要，并更新受源码变更影响的既有LC回执。[桥接验收](BRIDGE-GATE-0.10.0.md)

要求版本11锁定22个父项、600条固定条目和129处WI界面引用的执行计划。运行 `python scripts/plan-acceptance.py` 可重核源码及生成结果。`--gate P0-08` 或 `--entry LC-024` 查看具体场景和当前回执引用。[可执行验收计划](SCENARIO-PLAN.md)

要求版本10分别登记固定CLI稀疏V3读取和隔离候选的64MiB窗口修复证据。固定版漏报截断保留为开放缺陷。[USN读取窗口](LC-USN-WINDOW-0.10.0.md)

要求版本9将固定CLI自有取证样本差分登记为P0-02与P0-07的限定场景，覆盖USN、ADS、结构预览、恢复、加密卷及会话。[自有样本验证](LC-FORENSIC-FIXTURES-0.10.0.md)

要求版本8登记余下143行LC盘点和固定CLI差分，P0-02的8个限定场景均有证据，完整定义待完成。P1-11的4个既定摘要场景通过。[LC剩余入口复核](LC-RESIDUAL-0.10.0.md) · [交付摘要验收](DELIVERY-GATE-0.10.0.md)

要求版本7登记固定CLI协议实测和22行证据复核。已定义的6个P0-02限定场景均有证据，完整定义保持待完成。[逐入口证据及限制](LC-ENTRY-EVIDENCE-0.10.0.md)

要求版本6登记替代CLI和自动索引取消两个新增场景。七项限定实测、修复与剩余差异见[专项复核](LC-SUPERSEDED-0.10.0.md)。

要求版本5登记 P0-02 两个限定场景。187行入口复核、核心实测及后续优先级见[核心链路复核](LC-CORE-REVIEW-0.10.0.md)。

要求版本4完成 P0-01 固定来源、许可和子模块定义。三个场景通过，发布检查继续按剩余门槛判定。[源码基线验收](SOURCE-BASELINE-0.10.0.md)

2026-11-09的独立要求版本3和离线文件场景现已登记。发布判定、复现命令及候选实际证据见[发布校验与离线EVTX验证](OFFLINE-EVTX-0.10.0.md)。下方2026-10-31记录保留上一候选的历史范围。

2026-10-31。register.json保留22门槛和600盘点条目（153注册、27原生CLI、7本地扩展、413 WI子项）。它是收敛起点，未将全部条目补成完整场景。`unreviewed`表示尚无已接入记录，补充盘点、原生实测及替代流程在登记中单列。来源清单保持原盘点状态。

运行 `pnpm acceptance:check`核对登记和证据哈希；`pnpm acceptance:report`生成REPORT.md；`pnpm acceptance:release`在全部门槛通过前以退出码2拒绝发布。`pnpm test:acceptance`执行校验负例。过往审核保留，当前已完成的限定实现参见0.10.0增量，旧文件中的“未接入”不代表当前实现状态。

原生候选：`python scripts/prepare-wi-candidate.py`在新.work副本应用独立补丁；`python scripts/verify-wi-candidate-branches.py`原样提取候选查询，执行合成API分支及BITS测试；`pwsh -File scripts/build-wi-candidate.ps1`在独立target执行原生测试／Release构建，仅运行--version，不采集。补丁位于third-party/candidate-patches，不应用到固定上游工作树。候选未切换为应用默认。

查询候选保留返回事件及各阶段问题、显式正常结束和上限标记；报告增加event_query_diagnostics，错误不再按文本删除。BITS只按主机边界匹配，无法识别时保留，标题不推断域名所有权。原记录不回填诊断。

后续按执行计划补齐逐入口运行证据、原版／候选完整差分、真实Windows通道和其余专用环境。合成分支的证据范围限于实际覆盖。证据结果被后续重跑替换时，校验会拒绝旧SHA，须复核并更新引用。

本轮不更改schema v7，不启动新采集、提权、驱动或处置。真实资料及截图继续私有；公开封包应排除.work和含身份／路径的原始artifact。整体验收仍未完成。

本轮实际结果：10项登记测试、10项合成分支、35项原生单测通过；独立Release构建及--version退出码探测通过，Cargo.lock不变，产物见artifacts/wi-candidate-build.json。候选形状合成报告经真实应用／SQLite保留原始诊断，错误页与partial摘要验证通过。自有178测试／1跳过；案件关闭、搜索、物理／逻辑哈希、批量／目录导出、SQLite／Realm和摘要回归通过。候选没有真实通道验收或切换为默认。构建有proc-macro-error2未来兼容警告，尚非本轮编译失败。
