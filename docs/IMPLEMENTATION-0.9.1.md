# 0.9.1 案件交付摘要实施与验收

日期：2026-10-28。应用 0.9.1；数据库仍为 schema v7；固定上游、14 补丁、CLI／DLL／采集器二进制不变。

新增 DeliveryService、DeliveryRepository 和 DeliveryOutputPort，application 装配 SQLite／输出适配器。Repository 使用一次 BEGIN 读事务取得 cases、evidence、file_operations、evidence_operations、search_runs、acquisitions、collection_jobs、acquisition_runs、acquisition_bundles、acquisition_attachments；通过案件列和归属关联筛选，COMMIT 后再投影和写文件。不会读取或验证检材内容，不更新旧基线。

delivery.prepare 只缓存当前快照；page 默认 50、上限 100；旧 ID／错案件返回 DELIVERY_EXPIRED。export 闭包捕获原快照，新写入／重新生成／切换案件不改变任务内容，取消复用 tasks.cancel。概览新增入口，切换案件／重生成／卸载立即清空预览，独立请求代次隔离准备和分页的迟到响应。任务只在内存保存，不增加摘要回导或持久导出历史。

摘要 JSON 格式版本 1.0.0。物理源文件、原始逻辑磁盘和单文件哈希分列，保留算法、字节、范围、来源视图、源路径／输出位置／原时间／错误；元数据指纹明确不是内容验证。批次由逐文件历史汇总，引用全部成员记录；缺少项明确未知。报告只含登记元数据、窗口、分类统计、原错误及日志缺口；不嵌入完整报告、搜索正文、文件或日志。未知字段在原记录中保存。项目能力待办与案件 gaps 分列。

每条记录引用源表、ID、recordSha256。JSON record 列使用数据库文本 UTF-8 原字节的 SHA-256；cases／evidence 无原文列，使用显式 SELECT 列顺序的 JSON.stringify 行，sourceFingerprint 保留数据库文本，标记 sql-row-json-v1。附件 ID 为 bundleId:index。报告额外保存 rawSha256，与原报告文件 sha256 分开。该 SHA 引用的是快照时刻记录，不是重新验证源或司法真实性证明。生成工具含应用版本、schema、baseline SHA、固定提交及补丁身份。

每次快照输出 mailuo-delivery-<snapshotId> 独占目录；包含 summary.json、离线可打印 summary.html、manifest.json。HTML 将所有案件字段转义为文本，没有链接、执行路径、脚本、网络资源；CSP 禁止资源加载。复用输出边界，保护全工作区登记检材及快照中已知报告／附件／采集来源和副本目录。两个摘要写入后回读 SHA／大小，提交清单前再次核对；清单先 pending 回读，再提交并回读最终路径。任何写入／回读失败或取消移除最终清单，保留 incomplete.json；目录创建失败直接报告失败，不覆盖既有目录、不重试。manifest 列出两摘要的 SHA 和大小；清单自身的 SHA／大小由任务完成结果返回，避免自引用。

审核发现的最小修正：旧报告登记只有 sourceName，摘要保留旧值并提示路径缺口；新导入记录增加可选 sourcePath（JSON 内字段，不变更 schema／旧记录）。批次预期总量按十进制／BigInt 汇总，避免有损转换；未知记录状态保留原状态并归类 unknown。搜索摘要只投影已知元数据；原生节点 raw 不嵌入。提交前再读摘要防止此前核验后发生变化。完成后的迟到取消不改写已提交成功结果。视检修正了暗色预览背景与文字的对比度。

## 验证结果

| 范围 | 结果与证据 |
| --- | --- |
| 自有检查 | 21 文件，127 通过／1 平台跳过；模块边界、类型和生产构建通过。新增 8 项 delivery 测试，覆盖空案件、全表、状态、范围、精确整数／源时间、转义／不嵌入正文、隔离、记录 SHA、页对象不能修改缓存、冻结／失效、事务释放、取消、冲突、写入／回读变化、来源边界 |
| 新合成案件串联 | 真实 CLI 登记目录／FAT12 RAW、遍历、单文件哈希／核验导出、批次／递归目录、物理／原始逻辑盘哈希、搜索、报告／附件导入。独立 SQLite 审计 22 原记录，JSON／HTML／清单同快照，新增历史仅重生成后出现，原源字节不变 |
| 私有旧案件 | 原 0.9.0 SQLite 只读 VACUUM INTO 工作副本；两报告／两本机采集任务及一外来运行记录、22 附件，共29原记录，完整保留每报告5错误／2缺口。原记录全表摘要前后相同；无新采集 |
| Electron | 上述两案均真实生产 IPC 预览、选择目录、导出、离线 HTML 打开；独立核对 SQLite／清单。旧快照导出过程中替换缓存仍导出旧快照。合成界面测试切换案件、逆序迟到分页和重生成。截图人工视检；私有截图只留 .work |
| 回归 | 实际 native-app 目录／FAT12／NTFS／iOS／2 GiB／取消／重启；报告 API／Electron、目录 Electron、附件 API／Electron（详见最终证据索引）；14补丁／33文件重放。原生未修改，未重新编译或采集 |
| 总体审核 | P0-P1-REVIEW-0.9.1.md；153注册、27原生CLI、7扩展、114 WI公开函数逐入口盘点及缺口。盘点不计为逐项运行通过 |

原 GUI、其他 Windows、真实 EVTX、驱动／安装分发、Windows 真实4Kn、其余完整格式矩阵与性能目标仍未验收。源码／验证包不含现场数据、数据库、附件、日志、实际摘要或实际截图。最终包清单及 SHA 见 artifacts/delivery-0.9.1.json。
