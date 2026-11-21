# 0.9.0 桌面采集实施与验收

日期：2026-10-28。应用版本 0.9.0，数据库 schema v7，原生版本仍为 0.1.1。

## 实现

CollectionService 通过 CollectorPort 执行 WindowsCollector，业务模块不依赖 Node。公共接口为 acquisition.collect、collection、collections、collectionLogs；参数仅案件、正整数 u32 天数、附件和 EVTX，默认一天／仅 JSON，EVTX 依赖附件。日志单次最多 64 KiB，字节游标；原字节保留，界面按 UTF-8 显示。任务复用 tasks.cancel 和关闭等待。

基线记录采集器产物 SHA；每次读程序核验、复制到自有目录再次核验。路径及参数由后端生成，spawn 不经过 shell。运行目录在 dataRoot 同级 collection-runs／规范工作区路径哈希／runId；逐级检查来源写入边界，拒绝链接目录。该布局避免附件源与导入工作区重叠。原始输出和日志保留，不自动清理。

固定十阶段完成提示用 StringDecoder 跨块解析；不解析为 JSONL，不生成总体覆盖率。stdout／stderr 串行写原字节，记录写入或阶段保存失败不能成功终结。取消使用当前持有的子进程 PID 终止自有树；不按进程名杀进程，重启不依据历史 PID 处置进程。异常崩溃后的任务标记 interrupted，不自动恢复或导入。

独立 collection_jobs 保存运行元数据及状态，schema v7 迁移先 VACUUM INTO 含已提交 WAL 的完整快照，再事务建表及索引；失败回滚。v6 外来包运行信息保持，新增本机包从 collection_jobs 的 bundleId 关联查询。案件归属启动时固定，全应用最多一个采集任务。

JSON 校验沿用 32 MiB 上限。附件走既有 BundleImportService；独立 JSON 与包报告 SHA 相同复用同一报告 ID，不同则分别保存并提示。非零退出仍可保留有效 JSON，但状态 partial／failed；取消采集不自动导入残留文件，取消导入保留已核验结果。终态写入完成后不被迟到取消改写。

Collector 页面包含天数、附件／EVTX、历史分页、阶段提示、分段日志、取消和查看本次报告入口。案件切换抑制旧历史与日志响应；不会将阶段结束或退出 0 显示为覆盖完整。

## 验证

| 项目 | 结果 |
| --- | --- |
| 自有检查 | 模块边界／类型／生产构建通过；20 文件，119 测试通过，1 平台跳过；新增 11 项采集／适配器测试 |
| 原生 | cargo test --locked：34 通过；未压缩 Release 构建成功，Cargo.lock 不变；--export-root 伴随参数及绝对路径在采集前校验 |
| 受控进程 | 测试 peer 仅在 tests：跨块阶段、原日志、固定参数、产物变化拒绝、EVTX 参数、真实自有父子进程取消且无关进程保持存活 |
| 业务与迁移 | 单任务／案件隔离、启动失败不重试、非零退出与有效 JSON、无效报告、取消及包关联；v6 WAL 备份、回滚、重启中断及旧迁移回归通过 |
| 两真实桌面采集 | 仅 JSON 与普通附件各一次，当前权限／一天／不额外 EVTX；退出 0，各 10 阶段，均有 5 原生错误／2 缺口；两份报告，无重复登记，重启保留 |
| 只读数据库审计 | schema v7、integrity_check=ok；两报告原文字节等于原输出，程序副本 SHA 正确，附件源与导入副本逐字节相同 |
| 界面 | 合成默认选项／EVTX 依赖／迟到历史切换通过；实际既有结果在最终 UI 打开结构化报告通过，无新采集；截图实际私有、公共仅合成 |
| 回归 | 110 文件附件 API、已有报告 API／Electron、真实 CLI 目录／FAT12／NTFS／iOS／文件任务、目录 Electron 通过；十四补丁／三十三文件重放通过 |

原生采集器 SHA-256：79f55ea3339afbb23d909f4fb9e8d4e17e377812e403b112583c037e47b48c2f。固定上游提交、LC 十一补丁及 CLI／DLL 均保持。

本轮真实 EVTX 未启用；该选项仅参数及界面受控验证。两实际采集报告均保留 5 错误／2 缺口；执行及导入完成不代表现场覆盖完整。本轮没有提权、处置、安装分发、驱动及完整格式矩阵验收。

## 复跑与交付

pnpm check；pnpm test:collection:desktop 使用合成历史不采集。pnpm test:collection:live 会真实采集两次，不属于常规检查，本轮已经执行；不要为查看既有结果再次执行。scripts/smoke-collection-result.ts 仅复用本轮私有结果。

源码／验证包不含现场报告、附件、数据库、运行日志或实际截图；最终依据为 artifacts/final-0.9.0-verification.json，归档信息为 delivery-0.9.0.json。下一增量为 0.9.1 案件交付摘要与总体审核。
