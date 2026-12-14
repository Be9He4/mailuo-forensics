# 工作区 v11：升级、导出兼容与验证

2026-12-13 · 脉络智证 0.10.0 · 本次验证环境为 WSL Ubuntu 24.04 / WSLg。数据库版本、导出清单版本和交付摘要版本分别演进。

## 先在工作副本升级

1. 结束任务并关闭所有访问工作区的程序。保留旧版程序和**整份离线工作区**（包括存在的 WAL、SHM、任务日志和其他派生文件），另做一份可写的演练副本。两者都必须与原始检材路径互不包含。备份按原工作区的访问权限保管。
2. 用 `MAILUO_DATA_ROOT` 指向演练副本启动新版。新库直接创建 v11。v1–v10 会检查可用空间至少为数据库页数 × 页大小 + 16 MiB，然后在同目录用 `VACUUM INTO` 写入 `workspace.v<旧版本>-backup-<UUID>.sqlite`，含已提交的 WAL 数据。**这只是数据库快照，不替代整份备份。**
3. 程序取得写锁后重新检查版本和数据变动，在事务中迁移。空间不足、快照失败、备份期间有冲突写入或版本高于 11 时，先处理报错再重开，不要手工改 `user_version`。不要删除旧库或把一次中断产生的文件当作可用备份。
4. 对比升级前后的案件、检材、移除与归档状态，抽查旧文件和目录记录的来源、时间、大小与基线，关掉应用再查一次。仅在独立合成样本上验证新导出。演练通过后再按相同流程升级目标工作区。
5. **回退**：关闭新版，单独保留升级后的整份工作区；将旧版和升级前整份备份恢复到独立路径，核对应用指向和历史记录。禁止旧版直开 v11、跨版本混用 WAL／SHM 或只换主数据库。回退不会合并升级后的新增记录。

## 导出接收方怎么读

| 用途 | 新格式 | 旧格式与边界 |
| --- | --- | --- |
| 批量与目录导出 `manifest.json` | 默认 `formatVersion: "2.0"`。批量读 `items`，目录读 `result.items`。有操作记录时，`item.operation.baselineRef: "root"` 指向**本清单**顶层 `baseline`。 | 旧解析器需要逐文件基线时，在「检材分析 → 更多目录操作」勾选「批量与目录导出使用旧版清单（逐文件附基线）」；接口 `files.batchExport` / `files.exportDirectory` 传 `legacyManifest: true`。保留旧字段布局，无新版版本标记，空白排版不保证一致。 |
| 案件交付 `summary.json`、`summary.html` 和交付清单 | 1.1.0 使用 `sql-row-json-v2`：案件行末增加 `archivedAt`，检材行末增加 `detachedAt`，展示归档和登记状态。数据库原始记录仍为 `stored-utf8`。 | [独立核验器](../scripts/audit-delivery.ts)按 1.0.0 原列序核验 v1，按 1.1.0 核验 v2；核验需使用与快照对应的数据库。旧摘要缺失的状态不能按当前值补写。 |

清单按项输出、暂存、回读核对长度与摘要，再排他发布。文件已写出但历史保存失败时保留文件，报告失败及 `historySaved: false`；取消后未处理的文件保持 `not-started`。核对时同时查看批次状态、枚举完整性、目录问题、各文件结果及清单是否成功生成。交付中的批次分组来自已保存文件，不证明清单已发布。

## 历史与刷新接口

- [SQLite 存储](../packages/adapters/src/export-store.ts)把新文件和目录操作的基线按内容摘要存入 `operation_baselines`。数据库的 `baselineRef` 是摘要，不是清单中的 `"root"`。读取详情时使用操作发生时的基线，缺失或变化会报错。v10 内联历史不重写，不自动回收其空间。
- `export_batches` 保存批次头；按批次和序号读取 `export_batch_items`、`export_directories`、`export_issues`。每 500 项分段写入；文件操作与索引关联在同一事务提交，目录终态与整次历史也在同一事务提交。原生 I/O 不跨数据库事务。
- 「操作审计 → 检材记录／文件记录」先用 `evidence.operationSummaries` / `files.operationSummaries` 每页读 10 条。展开再调相应的 `operationDetail`；目录的文件、目录、问题通过 `exports.items` 分页（`section` 为 `items`、`directories`、`issues`，页码从 0 开始，桌面每页 100 条）。收起时释放详情。旧的 `evidence.operations` / `files.operations` 仍提供完整记录，单个大批次可能占用较多内存。
- [桌面工作区](../apps/desktop/src/stores/workspace.ts)初始化读取 `workspace.bootstrap`，案件列表和未移除检材数来自 `workspace.cases`，当前案件检材与报告来自 `workspace.caseData`。任务事件和活动轮询用 `tasks.list`，采集／导入结束时刷新相关数据。保留 `workspace.get` 兼容入口。

## 本轮验证矩阵

| 项 | 入口、来源与失败处理 | 本地验证 |
| --- | --- | --- |
| FIX01 任务分类 | 单文件、批量、目录任务沿用任务日志的 `journalKind`；中断不自动续跑 | 任务日志、文件操作单测和真实 CLI 通过 |
| FIX02 交付状态 | 交付面板与导出读取案件及检材行；登记变化使旧快照失效，独立核验拒绝错误引用 | `tests/delivery-audit.test.ts` 含旧列序、移除、归档、篡改基线，通过 |
| FIX03 构建 | `pnpm check` 只做一次类型检查，再执行 `build:app`；独立 `pnpm build` 仍先检查类型 | 静态检查、生产构建通过 |
| FIX04 流式输出 | 批量、目录清单和交付 JSON 分段写出；写入失败不发布截断清单 | 旧／新格式对照、同名冲突、源变化、512 MiB 文件中途取消通过 |
| FIX05 分页历史 | v11 存储与详情按检材归属读取；缺失引用报错 | v10 含 WAL 迁移、历史重开、504 个文件跨页逐个独立核验通过；桌面实查第 6 页序号 500–503，切换目录后收起通过 |
| FIX06 增量刷新 | 切案丢弃迟到响应；同类并发刷新合并 | `tests/workspace-incremental.test.ts`、WSLg 空闲、切案、预览、主题、重启通过 |
| FIX07 规模与稳定性 | 合成数据库、真实 CLI 读取自建目录、生产桌面短测 | 下表为实测；Windows 与长时门槛未验 |

## 性能记录

Intel Core i9-14900HX，WSL 可见内存约 15 GiB，Linux 工作区，Node 26.13.1，普通用户，未清系统缓存。以下均为本地样本，不涉及现有案件或物理盘扫描。

**等价清单对照。** 1,000 条合成失败记录，旧格式 33,561,599 B，新格式 597,639 B，清单缩小 **98.22%**。将根基线还原到每条操作后，逐项深比较一致。比例取决于基线和记录大小，不适用于导出文件本身。

**写入与分页。** `pnpm test:export:scale` 使用真实 SQLite，不读取原生文件。1 万项样本为 5,001 个失败和 4,999 个未启动，其余样本全部为合成失败；逐页校验序号和状态。清单耗时含输出目录准备和回读核验。RSS 是同一 Node 进程迄今的峰值，不是 Electron 或单批净增量。

| 总项数 | v2 字节 | 建账与保存 ms | 清单 ms | 遍历全部页 ms | 100 条／页 P95 ms | 峰值 RSS MiB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 3,148,161 | 3,102 | 50 | 44 | 0.663 | 145.5 |
| 20,000 | 11,497,642 | 12,484 | 152 | 232 | 1.434 | 182.1 |
| 100,000 | 57,677,645 | 60,163 | 623 | 4,026 | 4.544 | 207.7 |

**增量读取。** 100 个案件、5,000 个检材、一条关案任务。每个请求预热 5 次、计时 20 次。大小为返回数据的 JSON UTF-8 字节；时间仅计应用处理函数，不含 Electron IPC 和绘制。

| 请求 | 返回字节 | 中位数 ms | P95 ms |
| --- | ---: | ---: | ---: |
| `workspace.get`（关闭静态字段和任务详情） | 2,787,518 | 15.375 | 17.018 |
| `workspace.cases` | 15,296 | 1.053 | 1.117 |
| `workspace.caseData`（当前案 50 个检材） | 27,377 | 0.140 | 0.167 |
| `tasks.list` | 216 | 0.005 | 0.032 |

**桌面。** 在上述 504 文件夹具的首屏 100 项中交替输入文件名和清空，输入事件至第二次动画帧核对 DOM，预热 5 次后 25 次 P95 为 34 ms，仅覆盖当前页筛选。WSLg 生产构建混合短测 40 轮、57.153 秒，启动 483 ms。第 10、20、30、40 轮空闲句柄均为 210，结束无活动任务、原生会话或已知临时文件残留；空闲私有内存仍有增长（第 10 至 40 轮约 271 至 286 MiB）。短测不能排除长时增长。

### 复验与仍需放行的项目

先准备仓库约定的本地 CLI 和依赖。以下命令使用自建样本；桌面步骤需要可用的 WSLg 显示。

```bash
export MAILUO_SYNTHETIC_ONLY=1
pnpm check:static && pnpm check && pnpm check:acceptance
pnpm test:batch && pnpm test:directory && pnpm test:export:scale
DISPLAY=:0 pnpm test:directory:desktop
DISPLAY=:0 node --import tsx scripts/smoke-desktop-activity.ts
DISPLAY=:0 node --import tsx scripts/verify-desktop-soak.ts --linux-memory
```

发布前仍须在授权的 Windows 环境验证物理盘、NTFS 权限和长路径、磁盘空间不足与备份恢复、200 GB 混合负载、百万级索引、8 小时稳定性、Windows helper 重建、签名和干净机安装回退。按[正式验收登记](acceptance/REPORT.md)放行，本次不改变门槛状态。
