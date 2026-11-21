# 0.2.0 原生单文件哈希与导出实施记录

日期：2026-10-25。依据 PLAN-0.2.0-HASH-EXPORT.md；当前是核心文件闭环技术验证增量，不是完整复现版。

## 已实现

- 原生文件 SHA-256 与导出通过本地 CLI 扩展 files jobs create 启动后台任务，复用 FsSession、MultiHasher 和 write_new。原 files hash/export 保持兼容；解析器、算法和固定上游提交不变。
- 应用通过已有 tasks get/cancel 查询实际字节进度、读取／写入与核对输出阶段、终态。超时针对每次短请求，整文件任务继续运行；不传整文件 JSON，不反复读取前缀计算全文件结果。
- 每份检材同时一个长文件任务，界面显示忙碌并阻止重复提交。取消等待原生终态；正常取消和目标冲突保持会话可用。释放／重开收束原代次任务，旧任务不关闭替代会话。
- 导出在目标同目录暂存，写入时计算源字节 SHA-256，回读暂存文件核对长度和哈希，再拒绝覆盖地发布。正常取消／失败清理自有暂存文件；已发布结果不会被晚到的取消改报取消或删除。
- 导出接受普通文件路径，拒绝覆盖、登记证据内目标、Windows 设备路径和目标备用数据流。原始名称、时间、删除状态及节点字段保存为来源记录；导出文件的宿主时间为导出时形成的时间。
- schema v3 的 file_operations 保存成功、失败、取消记录，以及当次指纹、节点／引擎、显示路径、原始元数据、SHA-256 和输出核对时间。按案件／检材分页查看，可复制哈希和导出位置。旧 nodeId 只说明当次来源，不用于重启后直接读取。
- v1／v2 升级前保存含已提交 WAL 的完整 SQLite 快照，新增表、索引及版本号同事务提交。保存记录失败时明确告知已发布目标的位置，保留文件；文件发布和数据库写入不是同一原子事务。

只计算文件哈希时显示计算值和时间；导出回读匹配才记录 verifiedAt。单文件结果不会更新源指纹或标记整个镜像已通过内容哈希验证，历史记录不会自动重验当前源。活动目录内部数据不宣称获得快照一致性。

## 验证与证据

| 检查 | 结果及实际范围 |
| --- | --- |
| pnpm check | 模块边界、类型、生产入口构建通过；33 项自有测试通过，1 项 POSIX 符号链接测试在 Windows 跳过 |
| 迁移 | v1／v2 快照含 WAL、原始记录与指纹保留、只备份一次、失败回滚通过；v2 索引创建失败时新表及版本均回滚 |
| 文件结果模块 | 真实 SQLite 验证重启保存、案件隔离、删除元数据保留；明确的原生结果夹具验证晚到取消保留已确认成功、确认取消无成功摘要，以及记录保存失败后保留导出文件 |
| just test file_jobs | 2 项通过、1350 项其他库测试被过滤：读取阶段受控缩短合成源后不发布；核对输出阶段取消并清理暂存文件 |
| just test folder_image | 15 项通过、1337 项其他库测试被过滤；保留目录／iOS 句柄、范围、流式、加密和缺失大小回退回归 |
| just test core::common::export | 2 项通过、1350 项其他库测试过滤；失败写入清理，暂存写入期间出现同名目标时拒绝覆盖并保留对方文件 |
| just test-cli | 上游 CLI smoke 通过 resident、导航、代理投影、可观察性、时区、光盘、JSONL、读／哈希／导出、错误、任务及退出等。使用默认合成样本，未设置可选真实镜像变量；不据此称新工作台已接入所有 CLI 功能 |
| 目录／FAT12 | 生产应用＋真实 CLI 文件哈希、核对导出、已有目标拒绝、独立字节与 SHA-256 oracle 通过；原有分页、重开、源变化拒绝及越界回归通过 |
| NTFS | 复制固定上游 vendor/ntfs/testdata/testfs1，按 create-testfs1.sh 描述独立构造 12345 和重复 200 次的预期字节；驻留／非驻留文件哈希与导出一致。只读生成说明，未执行挂载／格式化脚本 |
| iOS | 明文、有／无 Size 夹具在生产应用验证哈希、导出及恢复；加密、有／无 Size 夹具在真实 CLI 解锁子会话验证哈希／导出 tiny。工作台解锁入口仍待接入，不计为 UI 解密验收 |
| 2 GiB 文件 | 全零文件 2147483648 字节与独立 Node SHA-256 一致，观察到实际中间进度；每次短请求超时设为 1 秒，整任务超过该时限仍成功。全文件未编码为 JSON；不计为 50—200 GB 或长稳性能验收 |
| 取消与会话 | 实际导出运行中取消，目标不生成、会话仍可枚举；释放旧任务并重开，新会话保持可读；应用关闭按任务→会话→数据库顺序收束 |
| 边界 | 证据内目标、已有目标及镜像备用流目标拒绝；整根、子目录和 iOS blob junction 复现继续拒绝，根外字节不进入成功摘要或导出文件 |
| Windows Electron | 实际窗口、preload／IPC、原生哈希、导出、输出核对及历史记录通过；正常重开、异常恢复、legacy 指纹和原有 Node SHA-256 流程通过，无页面异常 |
| 浏览器 | 原有流程、删除标记／关闭失败夹具及延迟真实关闭时切换检材通过，无页面异常；夹具与真实引擎结果分开记录 |
| 两份补丁 | 14 文件哈希通过；干净固定 Git blob 按 Windows CRLF 顺序重放两补丁，包括新增源文件，产物逐一符合锁定哈希 |

桌面测试曾被同内容的较早 Node 哈希满足等待条件，现改为等待原生任务的真实终态再导出，完整重跑通过。界面任务名使用文件显示路径。

## 样本与构建标识

- 固定 LovelyCarve：cf727b2bb09002e2513762cf3989cd3bccf0d8f8；插件和 LovelyWinInspect 保持锁定提交。
- 原始基线：153 后端入口、174 CLI、27 原生 CLI、7 替代映射；本地新增 files jobs create 单列 localExtensions，实际 CLI 报告 175 条。盘点从原始 Git blob 生成基线，当前补丁目录只生成本地增量。
- 0.1.4 读取补丁 SHA-256：22a6f7afe566d34b58403a89ac307b91b03dc35016c9376521cfb201576ddae2。
- 单文件任务补丁 SHA-256：efefc2eb5cf0c30478ca057d411140210aa7c50a47847ce570ad0a6e2cb8da6a。
- 最终 CLI SHA-256：dcf90c4865f7254afc3a6b14aa15793d3af4cb42caa7ace21ca8b53c5e7d64f1。原生测试后按既定 Windows 配方重建，再用该产物做应用验收；CLI 仍报告上游 1.2.0、协议 3。
- 2 GiB 全零文件 SHA-256：a7c744c13cc101ed66c29f672f92455547889cc586ce6d44fe76ae824958ea51。
- NTFS 夹具 SHA-256：e3612c182b8010e3599b5eb93bff427c7d824e85bdc2ddbe46e378e3ba814eb9。
- 既有 FAT12 RAW SHA-256：aee1e65cdf35e6104b2d43ab8602d13ed6bbc98d22558a9ed11b474fefab9652；文件 oracle SHA-256：f3ed58106ec8251f39a6b583c935cae2b443283b2a775c7f896e53ac06da81a4。

构建仍有 OpenSSL 调试 PDB 缺失的非致命链接警告；构建及测试通过。未升级依赖、全局 Rust 默认工具链或安装驱动。

## 日志、截图与交付

本机日志：artifacts/check-0.2.0.log、native-0.2.0-job-tests.log、native-0.2.0-folder-tests.log、native-0.2.0-export-tests.log、native-0.2.0-cli-tests.log、native-0.2.0-final-build.log、native-0.2.0-app.log、desktop-0.2.0.log、ui-0.2.0.log。

机器可读结果：artifacts/native-app-verification.json、file-job-samples-0.2.0.json、patch-0.2.0-verification.json。截图：artifacts/windows-file-operations.png、windows-file-history.png、windows-native-desktop.png、windows-legacy-fingerprint.png。

独立源码包为 C:/code/mailuo-forensics-0.2.0-final-source.zip，含第一方源码、计划、验证文档、锁定清单及两份补丁，通过 bootstrap 恢复固定上游。二进制、工具链、依赖和本机日志／截图不随源码包分发；验证材料另包提供。输入包及历史源码包保留，源码包内含逐文件 SOURCE_MANIFEST。

## 保留边界

本轮为单文件闭环；批量／目录导出、全镜像哈希、搜索、UI 解锁、全量格式、现场采集和安装分发继续未完成。任务运行态为内存，不提供重启续跑／崩溃恢复；异常进程终止可能留下临时产物。未做峰值内存仪器化、真实设备全版本或写入监测验收。LovelyWinInspect Windows 原程序验证仍是 P0 遗留项。
