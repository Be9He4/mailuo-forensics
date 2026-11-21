# LovelyCarve 22行逐入口证据

关联14份回执，覆盖19行应用调用、1行JSONL传输和2行独立CLI辅助命令。
旧引用扫描将`schema`和`complete`的业务字面量计作命令调用，修正后187行中42行有静态引用，另有143行待定位应用入口或替代流程。
iOS及合成4Kn固定VHDX在当前固定CLI复测。其余场景按表关联既有回执，既有九组合BitLocker结果保留其原二进制身份。

| ID | CLI | 应用路径或协议 | 限定证据 | 回执 | 剩余场景 |
| --- | --- | --- | --- | --- | --- |
| LC-001 | bcp tables list | bcp.catalog | 索引／无索引目录、文件及字段原文、精确计数 | bcp-0.10.0-native.json | 其他BCP变体和来源 |
| LC-002 | bcp rows list | bcp.rows | UTF-8／GBK、100／100／5跨文件页、游标归属和源变化 | bcp-0.10.0-native.json | 其他编码、超大页及完整变体 |
| LC-028 | indexes files list | searches.page（文件名模式） | nameContains、分页偏移、双卷及定位 | search-0.10.0-index-cancel-regression.json | CLI其他过滤字段和百万级索引 |
| LC-079 | files sqlite get | files.sqliteSchema | WAL、表和视图结构及来源 | sqlite-0.10.0-native.json | 虚表、大库及其余加密配置 |
| LC-080 | files sqlite deleted-records list | files.sqliteRecovery | 140个已知删除标记识别134个，候选来源及损坏拒绝 | sqlite-0.10.0-recovery-native.json | 余下标记和完整恢复变体 |
| LC-081 | files sqlite rows list | files.sqliteRows | 有界分页、精确整数、降序和无效排序拒绝 | sqlite-0.10.0-native.json | 更多类型、密钥及复杂数据库 |
| LC-082 | files realm get | files.realmSchema | 三份固定样本结构、类型及错误，损坏和不支持明确返回 | realm-0.10.0-native.json | 独立Realm解析器及其他版本 |
| LC-083 | files realm rows list | files.realmRows | 固定样本分页、类型及精确原时间的传输差分 | realm-0.10.0-native.json | 独立行内容对照和其他版本 |
| LC-088 | files csv get | files.csv | 分隔符、文本值、行及字节截断、已知空引号限制 | csv-0.10.0-native.json | 其他编码及更大资源场景 |
| LC-098 | bitlocker get | bitlocker.status | 合成4Kn固定VHDX状态及释放后重新锁定 | bitlocker-0.10.0-4kn-fixed-vhdx.json | 真实Windows创建的4Kn及其他凭据 |
| LC-099 | bitlocker metadata get | bitlocker.status | 当前固定VHDX状态链调用及既有算法矩阵 | bitlocker-0.10.0-4kn-fixed-vhdx.json、bitlocker-0.6.3-4kn-matrix.json | 其余元数据变体及真实Windows样本 |
| LC-132 | tasks cancel | tasks.cancel | 立即和运行中搜索取消，真实自动索引取消后的恢复 | search-0.10.0-index-cancel-regression.json、p0-02-lc-automatic-index-cancel.json | 其他任务族与环境 |
| LC-139 | cases open | cases.nativeOpen／恢复派生会话 | 重开派生身份与真实CLI同目录恢复 | case-0.10.0-native.json、case-0.10.0-desktop.json、p0-02-lc-protocol.json | 跨环境及原生案件所有场景 |
| LC-140 | cases close | cases.close | 关闭释放、并发隔离、重复关闭及失败后重试 | case-0.10.0-native.json、case-0.10.0-desktop.json、p0-02-lc-protocol.json | 其他环境的资源释放 |
| LC-141 | cases get | cases.runtime | 已加载身份和原生锁状态，关闭后查询为空 | case-0.10.0-native.json、p0-02-lc-protocol.json | 其他案件元数据变体 |
| LC-144 | cases lock | cases.nativeLock(true) | 逐检材锁状态持久化、拒绝重建及界面回读 | case-0.10.0-native.json、case-0.10.0-desktop.json、p0-02-lc-protocol.json | 其他系统和锁操作矩阵 |
| LC-145 | cases unlock | cases.nativeLock(false) | 锁解除及同一派生案件身份 | case-0.10.0-native.json、case-0.10.0-desktop.json、p0-02-lc-protocol.json | 其他系统和锁操作矩阵 |
| LC-NATIVE-001 | schema | 独立CLI命令发现 | 181命令、IPC映射、路径参数和不存在命令 | p0-02-lc-protocol.json | 字段组合的完整差分 |
| LC-NATIVE-002 | complete | 独立CLI补全输出 | 四种Shell脚本文本、候选前缀和未知Shell拒绝 | p0-02-lc-protocol.json | 各Shell加载后的交互验收 |
| LC-NATIVE-004 | session | 适配器JSONL进程 | 请求ID关联、错误后可继续、保留案件和EOF释放 | p0-02-lc-protocol.json | 并发档位、事件流和命名常驻会话 |
| LC-EXT-002 | ios-backups jobs create | ios.unlock | 三类加密合成备份、错误密码、解锁、范围及旧视图隔离 | lc-entry-ios-0.10.0.json、ios-0.7.3-desktop.json | 真实备份及其余iOS版本 |
| LC-EXT-006 | bitlocker jobs create | bitlocker.unlock | 当前固定VHDX分区解锁和独立完整NTFS明文，关联既有九组合 | bitlocker-0.10.0-4kn-fixed-vhdx.json、bitlocker-0.6.3-4kn-matrix.json | 真实Windows创建的4Kn、其余容器及凭据 |
