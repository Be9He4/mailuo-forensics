# 任务终态与案件映射复核：0.10.0开发中

2026-10-30。对应P1-04／08及异常可见性子项；不是持久任务队列或全项目验收完成记录。

## 本轮明确修复

原`TaskService.startCollection`和`startBundle`仅保留成功与取消，其余返回状态均写成failed，造成源模块的partial／interrupted在任务中心混淆。任务中心的结果与错误互为条件分支，存在已保留报告时，附件核验问题说明可能不显示。

现在保留partial、interrupted、failed、cancelled；完整附件complete映射为任务succeeded，采集succeeded仍为succeeded，其他非预期返回状态明确为unknown。新增sourceState保留原状态原文，不将未知状态猜测成失败或成功。任务中心显示中文状态，已保留结果与问题同时展示。文件批次原有“部分失败”计数语义保留；未重写旧记录。

contracts、业务状态投影和renderer显示修改，不增加SQLite表、不迁移版本、不改原生CLI／DLL／采集器。schema v7及旧交付摘要记录保持。

## 实际证据与边界

| 验证 | 结果与证据 | 可证明范围 |
| --- | --- | --- |
| 自有状态分支 | task-outcomes.test.ts覆盖采集与附件的成功／部分成功／中断／失败／取消／未来未知值，保留结果和问题；修复前用例失败记录task-0.10.0-before-fix.log | 业务投影单测；中断／未知的测试输入不冒充当前主机采集验收 |
| 真实CLI附件API | bundle-0.10.0-api.json、task-0.10.0-bundle-api.log；110文件、50条分页、错误包mismatch／missing／unsafe／unlisted，报告保留且任务partial及issues一致，独立SQLite确认schema v7 | 自有合成目录／真实原生核验导出，不进行主机采集 |
| 生产Electron | bundle-0.10.0-desktop.json、task-0.10.0-bundle-desktop.log；partial任务显示“部分成功”，保留报告提示和错误均可见；迟到附件响应隔离及重启后报告保留通过 | 任务中心及附件页面真实流程；截图仅合成数据，位于.work运行目录 |
| 自有检查与摘要回归 | check-0.10.0-development.log：28文件167测试通过、1平台跳过，边界／类型／生产构建通过；task-0.10.0-delivery-regression.log：22记录独立摘要核对通过 | 相关回归，不代表所有任务种类／环境已验收 |

## 案件映射盘点与剩余工作

现有主应用案件在workspace.sqlite管理，原生检索案件通过`nativeCasePath`映射到`native-cases/<caseId>/<evidenceId>`，是每份检材一个派生原生案件，不能称与主应用案件一一对应。NativeSearchAdapter在首次搜索时创建、后续会话按case.db存在性打开；NativeEvidenceAdapter在释放代次时关闭对应子进程，移除会话并等待正在卸载的实例。此次仅核对实现，不把源码路径作为新的锁定／进程锁验收。

通用任务仍在内存；collection_jobs、附件、搜索及文件操作各自已有持久记录，不等于统一队列。尚未提供queued调度、持久任务恢复、真实checkpoint续跑、统一跨引擎幂等提交。保持schema v7及不新增持久交付导出历史的约束，本轮没有通过另建隐式数据库或JSON历史来绕过约束。原生案件逻辑锁／打开关闭／移除与主应用语义的完整映射、跨引擎一致性及全部资源恢复仍须实施和验收。

本轮未新采集、未提权、未处置、未更改旧私有案件记录。其他Windows／管理员／Server／驱动与真实4Kn仍须相应测试环境和样本。
