# 原生浏览增量矩阵

固定 LovelyCarve 提交：`cf727b2bb09002e2513762cf3989cd3bccf0d8f8`。生成的 153 入口全量盘点继续保留；本表单独记录本次接入范围，不批量提高其他能力的状态。

| 原生接口 | 应用／UI 入口 | 当前实现 | 验证范围 |
| --- | --- | --- | --- |
| `system get` | 能力矩阵的引擎探测、原生检材打开 | 协议探测与原始描述保留 | 握手不代表所有解析能力可用 |
| `images open` / `image_load` | `evidence.addNative`、检材分析 → 打开原生检材 | 普通文件／目录、独立会话、成功后登记 SQLite、失败不登记 | 真实样本验收结果见 VERIFICATION.md |
| `files list` / `fs_children_page` | `files.list`、检材目录表格及上级导航 | 原生节点 ID、游标、未知总数、不完整标记、原始响应及节点字段 | 合成协议契约已通过；真实引擎记录单列 |
| `files read` | `files.preview`、文件文本／十六进制预览 | u64 偏移、64 KiB 上限、字节长度检查、来源及原始响应 | 范围读取已接入；不声称全量读取／媒体物化／全部预览格式等价 |
| 会话退出 | `evidence.closeNative`、释放会话、应用退出 | 结束所属独立进程；重启只恢复稳定登记，原生搜索案件 ID 另行映射；字节读取前仍验证当前源 | 测试覆盖显式释放、重新枚举、应用重启、同检材并发首开合并 |
| 本地 `files jobs create` + `tasks get/cancel` | `files.hash`、`files.export`、任务中心 | 复用 FsSession / MultiHasher / write_new，原生后台计算与输出核对；应用不传整文件 JSON | 目录／FAT12／NTFS、iOS、2 GiB 文件、取消和会话竞态通过，详见 IMPLEMENTATION-0.2.0.md |
| SQLite 文件操作记录 | `files.operations`、当前检材历史记录 | v3 引入、当前 schema v4，保存终态、当次指纹／节点／引擎、哈希及导出核对；旧 nodeId 只作记录 | 迁移备份、回滚、案件隔离、保存失败和应用重启通过 |
| cases / indexes | 用户发起原生检材搜索 | 工作区内独立原生案件、索引准备和目录刷新；schema v4 保存应用摘要 | 目录、双卷 FAT12、NTFS、迁移备份／回滚 |
| searches jobs create / records list | searches.start/page/history/locate、检材搜索区 | 薄异步启动、取消、原生分页历史、离线结果和字节定位 | UTF-8／UTF-16LE、跨块、2 GiB、历史保留、Windows Electron；见 IMPLEMENTATION-0.3.0.md |

| 本地 ios-backups jobs create / tasks get,cancel | ios.status/unlock/view、iOS 备份区及任务中心 | 薄异步任务、稳定解锁子视图、父子来源及案例索引，旧同步 unlock 保持兼容 | 三组加密／明文合成样本、慢速取消、历史和 Windows Electron；见 IMPLEMENTATION-0.4.0.md |

原生单文件哈希与导出已接入。完整搜索 LC11 的其他能力、批量／目录导出、恢复、其他加密格式的界面解锁、RAID、插件、挂载、OCR、现场采集和处置仍未在此增量接入。普通目录 SHA-256 属于已有 Node 适配器能力。

`tests/native-evidence.test.ts` 使用明确的合成协议 peer；`scripts/verify-native-app.ts` 和设置真实 `MAILUO_LC_CLI` 后的 `scripts/smoke-desktop.ts` 使用实际原生二进制。没有真实 CLI 时验收失败，不回退到合成 peer。

可重跑命令：`pnpm check`、`pnpm test:ui`、`pnpm test:desktop`、`pnpm test:native`、`pnpm test:native-app`。后两者需要实际构建的固定 CLI。

0.1.1 修复补充：原生登记保存元数据指纹，重开比较且不自动覆盖；旧登记首次建立指纹会标注历史未验证。读取器使用已登记的 Windows 句柄边界补丁。原生节点删除标记显示在主表，错误恢复从根重新枚举，会话按代次释放。五项修复及迁移验收见 REPAIRS-0.1.1.md。

0.1.2 补充：根路径在目录对象创建时一次规范化并保存；手动重开真实释放旧进程并建立新会话。补丁仍为同一文件，修改文件清单及哈希已更新，包含 iOS 构造路径。受控根替换、正常会话新增文件后重开、切换检材及关闭失败路径见 REPAIRS-0.1.2.md。

0.1.3 补充：目录 images open 必须返回由实际根句柄产生的 sourceIdentity（path、device、fileId，数值为十进制字符串），应用与源指纹比较，缺失返回 ENGINE_IDENTITY_UNAVAILABLE，不符返回 SOURCE_CHANGED；两者均关闭会话，不覆盖指纹。旧的无补丁 CLI 不能用于目录登记。Windows 根句柄持有至会话关闭；本轮不改变镜像文件的元数据策略。打开阶段替换并恢复的真实 CLI 验证见 REPAIRS-0.1.3.md。

0.1.4 补充：iOS 设备文件的普通、范围、流式及缺失大小推导均复用原生句柄边界检查；vendor 增加接收已打开文件的入口，避免核验后按路径重开。真实 iOS 明文／无 Size 合成备份的范围、控制文件、流式、junction 拒绝和恢复用例已纳入 test:native-app，底层加密范围与流式另以定向原生测试核对。结果见 REPAIRS-0.1.4.md。

0.3.1 本地扩展 searches sources open 接收 path 及 expectedIdentity，仅在实际根身份通过后发布目录会话。普通上游 images open 保持兼容。目录索引根身份进入指纹并触发旧派生索引淘汰；详见 IMPLEMENTATION-0.3.1.md。

0.3.2：文件分页保留目录 reader 的 truncated，索引不完整时搜索沿用 INDEX_INCOMPLETE，不能作为完整未发现。刷新期间的 list／preview／定位明确返回 EVIDENCE_REFRESHING，不取消搜索。命令及 schema v4 不变；验证入口 test:search:completeness、test:search:refresh、test:search:refresh-ui。

0.4.0：NativeUnlockPort 经 IosUnlockService／NativeEvidenceAdapter 和 native-ios 适配。任务与视图不新增数据库表，SourceView 可选字段保存在现有来源／搜索 JSON；schema v4。运行中的解锁视图不执行宿主目录重开刷新，旧视图历史不能误定位。解锁任务使用独立原生 IosBackupUnlockJob，旧同步任务类型不改。

## 0.5.0 BitLocker 分区入口

bitlocker.status/select/unlock 经独立服务与适配器访问 bitlocker get、metadata get 和本地 bitlocker jobs create；任务查询／取消复用既有入口。搜索带当前 part:N，文件来源按实际节点分区生成。接口、回归及格式边界见 IMPLEMENTATION-0.5.0.md；schema v4 不变。

## 0.5.1 已验证方法

未新增接口或原生命令。现有恢复密码流程已在合成 RAW／完整 NTFS／512 字节扇区上验证 0x8002、0x8004、0x8005；详细矩阵见 BITLOCKER-COMPATIBILITY.md。读者向量、完整文件系统与外部发行镜像的验证分列。


## 0.5.3 外部完整卷

没有新增生产接口或原生命令，维持 180 条 CLI、七补丁及 schema v4。测试脚本以独立 pyvhdi 将原始外部 VHDX 转成 RAW，再验证既有恢复密码流程；不能将该准备阶段转换计为桌面直接支持加密 VHDX。独立 libbde／pytsk3 与实际 CLI／应用／Electron 的验证边界见 IMPLEMENTATION-0.5.3.md。
