# 开发状态

## 2026-12-14 · 全新检出的测试不再依赖已有临时目录

Vitest 启动时创建被 Git 忽略的 `.work` 目录，修复 BCP 和预览夹具在全新检出时的 5 处 `ENOENT`。仅用待提交文件在独立目录验证：格式、静态分析、模块边界、类型检查和生产构建通过，合成测试 677 通过、22 跳过。与 12 月 13 日工作区相比，未包含另两项本地边界和磁盘调度测试。

后续提交补齐了适配器导入边界和磁盘识别顺序的回归测试及对应修复。合并后 `MAILUO_SYNTHETIC_ONLY=1 pnpm check` 通过：679 项通过、22 项跳过，生产构建通过。两份原生上游仍使用锁定提交和已核验的补丁。

## 2026-12-13 · 导出清单共享基线，操作历史分页，工作区按案件刷新

- **升级前先备份整份工作区。** SQLite v11 在旧库迁移前另存数据库快照，保留 v10 内联历史。批量与目录导出默认写 2.0 清单，旧接收方可在「更多目录操作」选择逐文件附基线。见[升级、回退与 FIX01–07 验证矩阵](EXPORT-WORKSPACE-V11.md)。
- **来源与状态：**单文件和批量任务保留日志类别；交付 1.1.0 记录案件归档和检材移除时间，独立核验兼容 1.0.0。文件记录与批次索引原子提交，目录终态与整次历史原子提交，记录保存失败不冒充未启动。
- **实测：**1,000 项合成清单从 33,561,599 B 减至 597,639 B，展开基线后逐项一致。10 万项合成历史每页 100 条，存储层读取 P95 为 4.544 ms。真实 CLI 在自建目录导出并独立核验 504 个文件，另测 512 MiB 文件中途取消。WSLg 通过跨页展开、空闲停止轮询、切案、预览、重启和 40 轮混合短测；长时内存趋势待验。
- **检查：**`pnpm check:static`、`pnpm check`（679 通过、22 跳过，生产构建通过）、`pnpm check:acceptance` 通过。正式门槛仍为 0/22；Windows 实盘、长路径与权限、helper、签名、干净机回退和 8 小时负载未验收。

## 2026-12-10 · 非法 URL 默认拦截，磁盘读取不再因识别未完成而误报忙

- **桌面：**离线请求遇到非法 URL 返回拒绝，子框架导航解析失败时取消事件。WSLg 下用独立配置冷启动，浅色和默认深色窗口底色分别为 `#f5f6f8`、`#18191c`，均与渲染主题一致；两个窗口的导航监听均拦截了合成非法 URL。
- **磁盘读取：**直连请求只等前序磁盘识别，不等已确认繁忙的读取槽。回归测试控制识别顺序：后到的两个请求先识别完毕，前序盘号确定后异盘立即获准，同盘返回 `DISK_READ_BUSY`。排队任务仍按同盘 FIFO、多盘一次取得全部槽位的规则执行。
- **微信副本：**原始口令／十六进制输入、加密密钥和认证密钥由 `Zeroizing` 持有，错误早退也会擦除。适配器沿用 helper 的 2–6 分类退出码，忽略 stderr。随包的 [helper 署名](../packages/adapters/native/wechat-copy/NOTICE.md) 补齐锁定依赖的许可；sqlite-core 是改编来源，Electron 构建和发布清单均保留其 Apache-2.0 许可。
- **工程边界与字体：**Oxlint correctness 已作为错误门禁，与原 TypeScript／Vue 严格规则一起运行；索引键排序保留既有历史记录的比较方式。适配器改经 investigation、acquisition、response 的公开出口，边界扫描覆盖适配器源码。Vite 开发态改用 SDK 已有的 WOFF2 分片，实测样式表与字体均可读取，已移除本仓重复 OTF；[桌面字体许可入口](../.work/review-shell-fjRbun/notices.png)仍可展开。
- **实测：**`pnpm build:wechat-copy && pnpm test:wechat:copy` 通过，覆盖 SQLCipher 3／4、无效密钥格式及错误类别；Linux helper 在 64 MiB 地址空间上限内解密并读回 256 MiB 合成 BLOB 的末尾标记。`pnpm check:static`、`pnpm check`（670 通过、22 跳过，生产构建通过）、`pnpm check:acceptance`（600 个条目、22 道门槛，登记测试 30 项、组装测试 9 项通过）和 `python3 scripts/upstream_patches.py` 均通过。未重建或验收 Windows helper；正式发布前须验证 Windows 产物并核对其发布清单摘要。

## 2026-12-10 · 同盘读取可排队，微信大库逐页解密

- **任务中心：**默认每个物理磁盘运行一个重顺序读任务。同盘争用按 FIFO 等待，异盘可并行；多盘读取一次取得全部槽位。等待中的任务可立即取消，包括运行后不可取消的固定 CLI 任务。关案取消本案等待项，退出应用取消全部等待项。无任务编号的同步读取仍按原契约报告忙碌，同一检材的互斥保护不变。
- **微信副本：**标准 SQLCipher 3／4 按页校验 MAC、解密并写入私有暂存输出；全部成功才发布副本。首个页面无法认证时报密钥或预设不匹配；后续 MAC 错误、页结构错误、I/O 与不可寻址的页数有独立于密钥和路径的错误类别。非空 WAL／回滚日志仍拒绝处理。
- **实测：**Linux release helper 在 **64 MiB 进程地址空间上限**内解密了含 256 MiB BLOB 的合成库，并从 SQLite 读回 BLOB 末尾标记。复跑：`pnpm build:wechat-copy && pnpm test:wechat:copy`。任务单测覆盖等待中取消、关案／退出排空、未知磁盘、异盘和多盘 FIFO；WSLg [任务行](../.work/queue-row.png)实测从任务中心取消等待项并放行下一任务。[微信桌面回执](../.work/wechat-desktop-jHhpxS/receipt.json)覆盖错误密钥不发布、正确密钥查询及合成原件不变。新版队列未在 Windows 物理磁盘上复验。

## 2026-12-10 · 标准离线预览从 241.68 降至 26.98 MiB

默认构建减少 **214.70 MiB（88.8%）**。标准版使用 SDK 3.1.2 的常用格式预设，只复制 PDF、归档、DOCX、PPTX 和表格的离线资产组；旧 DOC 等不需要独立资产目录。CAD、Draw.io、Typst、3D、MapLibre 和设计模块不进入标准 JS 包或资源目录。选择未内置的已知格式时，工作台直接提示切换完整预览构建，不发起临时副本任务。

工作台优先使用系统字体，回退到 PDF 已有的 Noto Sans SC WOFF2 字形分片。完整预览保留旧 PPT 所需的单份 CJK OTF；两个档位均保留字体和第三方署名入口。用 `MAILUO_RICH_ASSETS=full pnpm build` 构建完整预览；Windows 命令和检查入口见[发布手册](RELEASE-RUNBOOK.md#选择离线预览范围)。

**逐目录磁盘占用（MiB）。** 同一 Linux 工作区，按 `du -k -d3 dist/renderer` 读取分配块并除以 1024；父行包含子行，— 表示目录不分发。不是 ZIP 下载体积。

| 目录（相对 renderer） | 改前 | 标准版 | 完整版 |
| --- | ---: | ---: | ---: |
| `dist/renderer（总计）` | 241.68 | 26.98 | 226.00 |
| `assets` | 44.05 | 14.05 | 28.38 |
| `file-viewer` | 197.61 | 12.92 | 197.62 |
| `file-viewer/vendor` | 123.01 | 12.81 | 123.01 |
| `file-viewer/vendor/chm` | 0.36 | — | 0.36 |
| `file-viewer/vendor/design` | 21.78 | — | 21.78 |
| `file-viewer/vendor/docx` | 0.36 | 0.36 | 0.36 |
| `file-viewer/vendor/drawio` | 65.64 | — | 65.64 |
| `file-viewer/vendor/hangul` | 0.53 | — | 0.53 |
| `file-viewer/vendor/iwork` | 4.03 | — | 4.03 |
| `file-viewer/vendor/libarchive` | 1.02 | 1.02 | 1.02 |
| `file-viewer/vendor/pdf` | 10.00 | 10.00 | 10.00 |
| `file-viewer/vendor/ppt` | 17.31 | — | 17.31 |
| `file-viewer/vendor/pptx` | 0.56 | 0.56 | 0.56 |
| `file-viewer/vendor/wordperfect` | 0.54 | — | 0.54 |
| `file-viewer/vendor/xlsx` | 0.86 | 0.86 | 0.86 |
| `file-viewer/wasm` | 73.68 | — | 73.68 |
| `file-viewer/wasm/cad` | 29.33 | — | 29.33 |
| `file-viewer/wasm/data` | 0.64 | — | 0.64 |
| `file-viewer/wasm/model` | 7.41 | — | 7.41 |
| `file-viewer/wasm/typst` | 36.30 | — | 36.30 |

**验证。** [标准版 Electron 冒烟](../.work/renderer-gates/standard-rich-desktop.json)实测 DOCX、XLSX、PPTX、PDF、TXT、CSV、RTF 的已知内容、归档内文件、PNG 像素、WAV 播放、损坏文档错误和切换后的副本释放；Draw.io 显示模块缺失提示，全程无外部 HTTP 请求。[完整预览](../.work/renderer-gates/full-desktop.log)也通过核心冒烟。[U7 深浅主题](../.work/ui-u7-bkKdX1/receipt.json)在 WSLg 通过 120 个渲染状态。未执行 Windows 真机封包或发布。

**工程门禁。** `pnpm check` 通过（666 通过、22 跳过，含生产构建与两份外部 sourcemap 检查）。`pnpm lint`、`pnpm format:check`、`pnpm acceptance:check`（600 项、22 道门槛）、`pnpm test:acceptance`（30 项）和 `pnpm test:release-assembly`（9 项）均通过。CI 在固定子模块上恢复并验证 30 份锁定补丁，不编译原生工程。新增 `check:static` 与 `check:acceptance` 汇总入口，既有命令保持可用。固定提交、补丁、基线锁及 SQLite schema v10 未变。

## 2026-12-10 · IPC 返回类型与模块边界

- [OperationResultMap](../packages/contracts/src/operation-results.ts) 覆盖 247 个操作。桌面调用从请求推导结果，不再由调用方填写返回类型。任务查询保留可空结果；带预警的处置目标清单与普通目标数组可在类型上区分。后端在结果产生处分支检查类型，传输字段、错误码和 SQLite schema v10 沿用原约定。
- [应用入口](../packages/application/src/index.ts) 保留请求校验、案件租约和错误封装；[组合根](../packages/application/src/composition.ts) 装配服务，17 个[业务处理模块](../packages/application/src/handlers/)负责派发。原生检材适配器仍持有会话、任务和代次；目录浏览、结构化预览、原生案件与挂载、检视、搜索、时间线和文件作业已拆分。
- 边界检查覆盖静态导入、再导出与动态导入；跨业务模块须走公开入口，模块级环路直接报错。时间排序和关联对象移入 domain；桌面统一使用 `@contracts`。新增[边界负例](../tests/boundary-analysis.test.ts)和[IPC 编译期用例](../tests/ipc-types.ts)。
- 验证：`pnpm check` 通过（665 项测试通过、22 项跳过，生产构建完成）；`pnpm acceptance:check` 确认 600 个条目、22 道门槛登记有效；`pnpm test:acceptance` 的 30 项测试通过。发布状态仍为 `releaseAccepted: false`。

## 2026-12-10 · 大检材浏览、研判与关案资源

- 原生会话使用 32,000 项 LRU，优先保留当前目录祖先；淘汰时仅把当前视图的节点身份写入会话临时库。预览、属性和导出按需用原生属性重新核对；切换视图或释放会话后不能用旧身份重新打开节点。缓存不再因累计浏览 10 万项而阻断。
- 搜索命中一次目录定位 IPC 返回祖先与命中窗口。固定 CLI 的目录游标可直达命中附近；使用不透明游标的目录仍由后端遍历。界面标记「命中定位窗口」，支持继续翻页或返回「目录首页」；不将窗口页号当作目录绝对页码。定位继续核对当前文件元数据，并丢弃旧视图的回包。
- 关案清除原始采集报告的文本、解析树及筛选缓存。综合研判同一筛选翻页复用结果；关联在线程内计算，主进程分批收发，关案或工作流取消终止线程。时间线 CSV／JSON 和关联 JSON 逐块写入，回读核对实际字节与 SHA-256 后返回清单。
- SQLite 启动仅把待恢复的有效运行中 JSON 交给 JS；补齐案件、任务／附件和文件操作索引，复用高频 SQL。工作区仍为 schema v10，拒绝 v11；固定原生提交和锁定补丁不变。

- Linux／WSLg 合成验证：`MAILUO_SYNTHETIC_ONLY=1 pnpm check`（660 通过、22 跳过，含生产构建），`pnpm acceptance:check`（600 条目、22 门槛），`pnpm test:acceptance`（30 通过）。生产桌面使用真实 CLI 通过 [搜索定位冒烟](../scripts/smoke-search-locate-desktop.ts)（230 个先行文件，无渲染端目录翻页 IPC，可返回目录首页）和 [综合研判冒烟](../scripts/smoke-synthesis-desktop.ts)（计算、导出、丢弃切案晚到回包、合成源未变化）。Windows 八小时资源验收仍待实机执行。

## 2026-12-10 · 桌面空闲开销、切页与预览隔离

- 主进程只向可信入口主 frame 发送任务、案件和工作流三类变更通知，不携带案件内容。概览和任务抽屉停止空转读盘；活动任务共享工作区进度，恢复面板不再单独每 100 ms 查询。原类型预览仅在准备期间按任务 ID 读取进度。
- 主工作区与检材专项视图按需加载。检材选区、检视器页签和综合研判快照在同案切页时保留；离开预览释放副本，切案、关案或代次变化销毁旧工作区。主题随预览即时切换，桌面重启只恢复颜色偏好，预览 session 仍不持久化。
- 五种路径对话框均禁止加入系统最近记录。运行 session 默认拒绝权限，生产请求使用协议白名单；禁止 webview 和非预期 frame 导航。预览静态资源的 CORS 限定为 `mailuo-preview://app`，文件不存在返回 404。预览 frame 核对父窗口、origin 和 nonce，并通过专属 MessagePort 返回错误。
- Linux／WSLg 合成验证：`MAILUO_SYNTHETIC_ONLY=1 pnpm check`（652 通过、22 跳过，含生产构建）；主入口 JS **267.41 kB**（gzip 83.45 kB，不含共享块）。`pnpm acceptance:check`：600 条目、22 门槛，台账有效；`pnpm test:acceptance`：30 项通过。
- `node --import tsx scripts/smoke-desktop-activity.ts` 使用单文件 FAT12 合成镜像验证：概览与任务抽屉同时打开，稳定后 2.1 秒内未再读取工作区、案件运行态、工作流列表或任务；同案切回研判未重复采集快照；真实 TXT 预览、动态浅色主题、切案清空、关案后丢弃旧快照、重开后重新采集快照与桌面重启恢复主题均通过。
- `node --import tsx scripts/verify-desktop-soak.ts --linux-memory` 完成 40 轮合成混合负载。[本地诊断回执](../.work/desktop-soak-IKC7io/receipt.json)：主进程 IPC／app／webContents 监听器分别稳定为 1／4／12，invoke handler 为 8，空闲 renderer DOM 监听器为 58。Windows 八小时浸泡和系统最近记录实机核验仍待执行；发布判定保持 `releaseAccepted: false`。固定上游、30 份补丁和 schema v10 未改动。

## 2026-12-09 · CI 台账自检与本地缓存清理

- [.github/workflows/check.yml](../.github/workflows/check.yml) 在 `ubuntu-latest` 与 `windows-latest` 任务中接入 Python 3.12（`actions/setup-python@v5`），于 `pnpm check` 后追加 `pnpm acceptance:check` 和 `pnpm test:acceptance`，防止后续小改动导致验收台账漂移。不改变既有固定上游提交、30 份锁定补丁、SQLite schema v10 与 `releaseAccepted: false` 判定。
- 清理本地 `.work/` 中未被引用的 1,029 项临时目录以及已引用目录内 15 个一次性构建／运行期缓存子目录（`desktop-soak-*/runtime`、`wi-w2-batch2/{gui-target,target}`、`lc17-cli/debug/{build,incremental}`、`lc-plugin-target/debug/{build,incremental}`、`u7-20261201/before-dist`），磁盘占用由 30G 降至 2.6G，文档与 `artifacts/` 引用的 89 项目录及全部已有回执文件均保留（缺失数 0）。
- 本地验证：`pnpm acceptance:check`（600 条目、22 门槛、`registrationValid: true`）、`pnpm test:acceptance`（30 项通过）、`pnpm check:boundaries` 及 workflow YAML 校验均通过；未触发全盘扫描、现场采集或处置。

## 2026-12-02 · Windows x64 标准版与独立采集端候选

以 `625bb24` 为上游应用起点，两个原生提交及 30 份锁定补丁不变，SQLite schema v10 不变。[Windows 构建与依赖回执](acceptance/receipts/windows-x64-distribution-build-20261202.json)记录各产物的 SHA-256、`dumpbin /DEPENDENTS` 导入表及 CLI／Worker／Response 身份。标准 CLI 为 JSONL v3，支持工作区隔离，QR／OCR／CUDA OCR 均禁用。Worker 为 Wire 1.0.0，声明离线研判、标注与按需检视，`responseActions: false`。Response 仅运行 `--describe`。依赖审计未发现宿主 Windows 系统 DLL 和清单所列运行库之外的依赖。Dokan DLL 来自本轮锁定 `dokan-sys` 源码构建，随同 CLI 锁定并分发，未借用旧 DLL。

[Windows 补丁重放回执](acceptance/receipts/p0-01-patch-replay-windows-20261202.json)绑定当前原生产物锁，30 份补丁、128 个文件逐阶段及 CRLF 重放通过。保留历史 Linux 回执和原门槛；正式发布判定仍为 `releaseAccepted: false`。

**合成回归：** `pnpm check` 657 通过、12 跳过；`pnpm test:acceptance` 30 通过；`pnpm test:release-assembly` 7 通过、1 跳过（无文件符号链接权限）。`test:native`、`test:native-app`、`test:desktop` 及独立采集端导入、WI 合成检视／标注、调查报告、综合研判、微信／工作流、内存分析、智能辅助和 U7 均通过。U7 共 120 个状态、0 页面异常。Windows W3 使用锁定 Worker 与原生形状的合成报告，研判和草稿成功；只有一份独立来源，关联为部分成功，原报告不变。

**12 项跳过：** 3 项 Linux 专用场景（POSIX 权限、Linux 时间线、Linux 搜索恢复）、4 项以 Unix shebang 启动的 Volatility 单测（Windows 桌面另用测试专用 Python 模块验证合成启动、结果及取消）、3 项未配置真实 EX05 引擎的选跑场景、1 项旧 W1-2A Worker、1 项会读取宿主进程及防火墙的 WI14 原生探针（`MAILUO_SYNTHETIC_ONLY=1`）。微信的 ext4 支路仍限 Linux。未访问真实检材、未采集宿主、未执行 WI14、未构建完整 QR／OCR 档，未做干净机或长时验收。

## 2026-12-02 · Windows x64 标准便携试用候选

本候选沿用固定上游提交和补丁，分发范围为 `portable-win-x64`。本次 Windows 原生二进制按试用产物重新锁定；完整档、安装器及正式验收记录不变。见[试用说明](PORTABLE-TRIAL.md)。

## 2026-12-02 · Windows 发布装配

[三档分发清单](../scripts/release-manifest.json)和[发布操作手册](RELEASE-RUNBOOK.md)定义标准／完整桌面包与独立采集端的离线构建、独立校验和回滚路径。装配要求干净发布检出、锁定的原生输入；完整档的识别模型与运行库逐件校验。Windows 新版 Worker／CLI／微信助手等候选摘要须经构建和复核，真实安装、签名、完整识别及干净机回滚均未在 Linux 验收。

Linux 验证：三个档位以隔离合成锁装配，逐项对照解压字节、SHA256SUMS 和清单；实际生产 dist 另打为 ASAR，WSLg Electron 45 从归档加载页面并通过 preload 读取空工作区。30 份固定补丁逐阶段回放通过。`pnpm check`（647 通过，22 跳过）、`pnpm test:acceptance`、上游核验与发布预检通过；预检仍返回 `releaseAccepted: false`。

## P5／P6 交付与工程门禁

**2026-11-30。** [用户手册](USER-GUIDE.md) · [开发与扩展手册](DEVELOPER-GUIDE.md) · [复现验收与发布限制](PARITY-REPORT.md) · [验收总表](acceptance/REPORT.md)。

要求版本 31 将执行计划重新绑定到 30 份锁定补丁，保留全部 22 个父项、600 个固定条目、129 处 UI 引用及旧场景定义。原 4 项验收测试失败已修复；详见[回执核查和恢复条件](acceptance/README.md)。两份 SQLite 桌面合成回执找到摘要完全匹配的副本；当前 Linux 补丁回放、40 轮诊断和独立采集包合成导入回执单列。当前无法复核的 60 份回执、3 份候选构建只作历史索引；P0-01、P1-02、P1-11 保留历史通过记录，当前状态为 unaccepted。现有 77 个正式场景的历史覆盖不再视为当前覆盖。

Linux 验证：`pnpm check`（625 通过、19 跳过及生产构建）、`pnpm test:acceptance`（30 项）、`pnpm acceptance:check`、固定上游核验、30 份补丁逐阶段回放和发布预检通过。`pnpm acceptance:release` 退出 **2**，仍缺正式 Windows 分发、干净 Windows 10／11、VM-3B 提权、完整 QR／OCR 与修复后八小时复验，以及总表的其他能力与证据缺口。未运行任何新的 Windows 现场采集、驱动安装或处置。

### EX01／EX04：微信离线分析与自动工作流

**2026-11-30。** 「检材分析 → 微信专项分析」可扫描已登记目录或镜像、验证操作者提供的 SQLCipher 密钥并建立独立副本，按会话、关键词、发送者与时间窗查看记录，定位相对路径附件，批量入篮并导出 CSV／JSON。每条保留原库路径、卷、表及行标识。仅支持列明的 PC 微信 3.x／4.x 表布局及标准 SQLCipher 3／4；不采集运行中进程密钥。

「案件概览 → 自动工作流」提供快速初筛、Windows 报告深度研判、微信专项三套模板；步骤依赖、前置条件、取消、结果与产物引用持久化，在概览和任务中心可回读。固定上游与 SQLite schema v10 不变。

**Linux／WSLg 已验，Windows x64 待验。** Electron 45.0.0 合成验收覆盖目录／ext4、错误和正确密钥、源文件 SHA-256 不变、4.x 分表、流程成功／取消／重开；680 px 深浅主题无横向溢出，0 pageErrors。合成 NTFS 初筛实际生成索引、摘要及时间线，平台未识别记为部分完成。Linux 核验已导入 WI 报告成功，W3 因平台不符失败，后续步骤跳过；Windows x64 使用锁定 W3 Worker 的研判、关联与草稿待复验。`pnpm check` 与固定上游补丁校验通过。见 [使用说明、验收矩阵与回执](acceptance/EX01-EX04-WECHAT-WORKFLOWS.md)。

### EX02：综合研判 · 统一时间线与跨检材关联

**2026-11-30。** 桌面一级入口「综合研判」接入 LovelyCarve 已建立的时间线、WI 原报告／已保存 W3 和可选人工记录。带时区的源时间按纳秒无损归并；未知时区单列。固定输入支持 SHA-256／MD5、路径与名称、账户／SID、网络指标和时间邻近五类关联；同名异哈希标冲突，来源可从关系图或持久调查篮引用回跳。时间线 CSV／JSON 与完整关联快照使用受控目录和 SHA-256 清单。见 [使用说明与验收矩阵](acceptance/EX02-SYNTHESIS.md)。

**Linux / WSLg 已验；Windows x64 待验。** Electron 45.0.0 使用两份合成 NTFS 检材与一份 WI 报告通过全链路，960 px 深浅主题 0 横向溢出、0 pageErrors；三份原文件 SHA-256 前后一致，迟到回包被丢弃。`pnpm check`、固定上游补丁校验及 LovelyCarve 时间线专项 21 项通过。

### EX03：调查工作区与离线调查报告

**2026-11-30。** 「调查与报告」支持五类来源的调查篮、带引用的 Markdown 笔记、统一标签、笔记引用关系与分区恢复；三种模板可选章节与引用范围，生成 HTML／Markdown／JSON 和 SHA-256 清单。桌面报告历史可点引用回源；独立离线报告保留定位码，在原案件粘贴回跳。案件 JSON 原子落盘，SQLite schema v10 不变。

**Linux 已验收；Windows x64 待验收。** WSLg Electron 45.0.0 合成闭环覆盖文件与 WI 引用、笔记、回跳、三格式与清单核验、重启恢复；暗／亮主题与窄屏为 0 pageErrors、0 px 水平溢出。Linux 原生 CLI 另验证 NTFS 事件、文件名及内容命中、原生文件和书签重开回跳。合成原检材及导入原报告 SHA-256 前后一致。见 [使用说明、验证矩阵与回执](acceptance/EX03-INVESTIGATION-REPORTS.md)。

### EX05：只读离线内存分析

**2026-12-01。** 「检材分析 → 内存分析」登记普通文件并流式计算 SHA-256，识别 LiME、ELF64 Core、Windows PAGEDU64／PAGEDUMP 与休眠签名，保留声明的 RAW 和未知格式。内置有界 ASCII／UTF-16LE 线索扫描；外部 Volatility 3 执行八个 Windows 插件族，缺内核符号显示镜像级不可用；LC-107 对本案选定的 BitLocker 分区记录 VMK 候选位置，不保存密钥或解锁卷。登记时区分独立的 WI 报告／进程清单与镜像中嵌入的文本：前者拒收，后者仍可按镜像字节检视。

运行可取消，可分页、入调查篮及回跳，CSV／JSON 带 SHA-256 清单。EX02 按独立离线来源投影进程、网络与原始时间，PID／命令行仅作为候选关联。内置扫描的 IP、域名可与其他来源对照；镜像文本与已保存文件摘要的匹配单列为弱线索，保留原字节范围。案件历史与结果使用原子工作区文件；结果行的地址或树路径与 SourceRef 不一致时报损坏，不提供相互矛盾的定位。SQLite schema v10 不变。

**Linux／WSLg 已验证，Windows x64 待验证。** 合成夹具覆盖格式、边界扫描、精确地址、子进程取消、损坏拒绝、导出、重启和 EX02／EX03。真实 Volatility 3 2.28.2 验证探针、插件版本和缺符号终态；真实 LovelyCarve 1.2.0 验证合成 LC-107 候选与源摘要保全。Electron 45.0.0 冒烟通过，1360 px 深色和 680 px 深浅主题均无水平溢出，0 pageErrors。真实系统镜像带匹配符号的插件结果、较大镜像负载和 Windows 桌面／重解析点仍待验。见[桌面回执](acceptance/receipts/ex05-memory-desktop-linux-20261201.json)、[用户手册](USER-GUIDE.md#检查离线内存镜像)和[复现范围](PARITY-REPORT.md#自主扩展linux-已有闭环windows-待配对复验)。

### EX06：受控智能辅助

**2026-12-01。** 「调查与报告 → 智能辅助」对固定选择生成候选线索、只读调查任务和报告段落。规则提供方完全离线；会话内可启用本机回环模型，或启用逐次确认的外部 HTTPS 模型。远端确认绑定本案、提供方及实际载荷，5 分钟内一次有效。模型选择条目与引用，应用从快照组装内容，不接受命令、自由工具调用或 WI14 动作。

草稿、固定材料、来源指纹和不含密钥的请求记录原子保存于工作数据根的 `assistant-<案件 UUID>.json`，SQLite 仍为 schema v10。逐项采纳时重验固定引用及当前调查篮的来源摘要。EX03 笔记标明 `assistant-reviewed`，保留模型标识、提供方／适配器版本、快照摘要与复核时间。

**Linux／WSLg 已验，Windows x64 待验。** Electron 45.0.0 在离线规则、回环协议测试服务下各生成并人工采纳三类草稿。1340 px 深色与 680 px 深浅主题无横向溢出，0 pageErrors。Vitest 验证真实回环 HTTP／TLS、外发确认失效、响应错误与取消、伪造引用拦截、重启留存及原检材／原报告 SHA-256 不变。真实托管模型和 Windows 重解析点未实测。[桌面回执](acceptance/receipts/ex06-assistant-desktop-linux-20261201.json) · [使用步骤](USER-GUIDE.md#用智能辅助起草调查笔记) · [验收范围与复跑入口](PARITY-REPORT.md#自主扩展linux-已有闭环windows-待配对复验)。

### P0-09：Linux WSLg 40 轮内存对照

**2026-11-30。** Electron 45.0.0 混合负载修复前后各 40 轮。搜索历史改为每页 10 条，工作区刷新不再搬运完整任务来源记录，交付摘要在同一事务内逐条投影、保留原文校验，关案清理空请求登记桶；SQLite schema v10 不变。关案后 GC 私有驻留斜率：主进程 +1.455 → +0.906 MiB/轮，渲染进程 +0.383 → +0.124 MiB/轮；展开搜索历史时 DOM／监听器不再随次数累积。两组的取消、关案、原生子进程及临时文件清理均通过；`pnpm check` 610 项通过、19 项跳过。

[复跑命令与完整指标](acceptance/DESKTOP-SOAK-0.10.0.md#2026-11-30-linux-wslg40-轮修复前后对照) · [修复前回执](../.work/desktop-soak-kuZDhH/receipt.json) · [修复后回执](../.work/desktop-soak-Uyorqo/receipt.json)。主进程私有驻留内存仍有正斜率；P0-09 正式长时验收待 Windows x64 复跑 8 小时／240 轮。

**2026-12-01 深查。** 在当天修复前构建复测 +0.920 MiB/轮；同机隔离的 40 轮 GC 后斜率，主进程降至 **+0.562 MiB/轮（−39%）**，渲染进程 **+0.137 → +0.144 MiB/轮**。第 36 轮定位到交付投影与 HTML 转义的临时分配；修复后采样 19.79 → 8.74 MiB，末轮 V8 新生代容量 32.50 → 11.50 MiB。另清除文档写入队列对最后结果的强引用。存活 statement 与 IPC 监听未逐轮增加，GC 后 heapUsed 仍为 +0.013 MiB/轮；独立映射对照中，修复后主进程 +0.577 里，V8 命名映射占 +0.523、PartitionAlloc 占 +0.052 MiB/轮，尚未证实已达平台期。详见[口径、逐项归因与平台限制](acceptance/DESKTOP-SOAK-0.10.0.md#p0-09-heap-20261201)及[配对数值回执](acceptance/receipts/p0-09-heap-linux-20261201.json)。

### U7：新增工作区精修与无障碍回归

**2026-12-01。** WSLg Electron 45.0.0 实测综合研判、调查与报告、微信专项、自动工作流、内存分析、智能辅助。三视口 × 双主题共 120 个状态，3,360 次文字测量最低 4.516:1、最小 12 px；0 px 水平溢出，0 页面异常。键盘确认、焦点归还、完整报告哈希与微信源时间已在实际生产界面核对。见[U7 范围与复跑方法](PLAN-UI-REFINEMENT-0.10.0.md#阶段-u7新增工作区与主工作台使用同一套门槛)、[逐状态回执](acceptance/receipts/ui-u7-linux-20261201.json)。本轮不改变 Windows x64 长时资源及正式发布门禁。

本轮验证：`pnpm check` 通过（647 项通过、22 项跳过，含 15 项内存稳定性专项）；U1～U4、U6-P2、U7 和综合研判／调查报告／微信工作流／内存分析／智能辅助桌面冒烟通过。[检查日志](../.work/u7-20261201/validated-check.log) · [既有 UI 回归](../.work/u7-20261201/legacy.txt)。30 份固定上游补丁核验与[发布预检](../.work/u7-20261201/readiness.json)通过；正式发布仍为 `releaseAccepted: false`。

### LovelyCarve：桌面矩阵校准与 27 条独立 CLI 收口

**2026-11-30。** [153 项桌面台账](#u2-能力矩阵接入台账153-个注册编号)按第 3 步、第 4A 初验及 16 项补验、第 4B 33 项核心回归、VM-2 逐项对照：**92 项从 `linux` 改为 `both`**。LC-131 保持 `linux`：测试磁盘未给出可核对的 Windows 原盘符映射。LC-111／112（QR／OCR）保持 `limited`：两端固定构建只验禁用错误，启用态未验。LC-137／150 的平台或检材状态限制见矩阵。Windows x64 采用本页历史实测汇总与对应脚本断言；当前 Linux 环境没有这些 Windows 原始日志，不新增 Windows 实测回执。

**固定 Linux CLI 1.2.0：26 条直接实测通过，1 条间接实测。** [复跑入口、逐项范围与终端排除](acceptance/LC-NATIVE-CLI-0.10.0.md) · [本轮回执](../.work/lc-native-cli-QdGdei/result.json)；未重跑 Windows CLI。

| 独立 CLI 编号 | 本轮结果 |
| --- | --- |
| LC-NATIVE-001 | `schema`：通过，181 个唯一条目，含 27 个独立命令；核对 files read 请求与字节输出，未知命令拒绝。 |
| LC-NATIVE-002 | `complete`：通过，四种 shell 的补全脚本生成及 re 候选；未安装或执行 profile。 |
| LC-NATIVE-003 | `tools`：通过，181 个 MCP 定义与 schema 目录对照；核对必填、互选、类型及枚举；未接入 MCP 宿主。 |
| LC-NATIVE-004 | `session`：通过，真实 JSONL 帧 ID、非法命令及后续命令可用、EOF 与退出码。 |
| LC-NATIVE-005 | `shell`：通过，独立 shell 的非 TTY pwd/exit 与 JSONL 初始目录一致；交互编辑未测。 |
| LC-NATIVE-006 | `cli search`：通过，文件读取入口首位、候选来自固定目录、无匹配为空。 |
| LC-NATIVE-007 | `docs search`：通过，章节命中关联目录页面，无匹配为空。 |
| LC-NATIVE-008 | `docs list`：通过，内置页面路径唯一，含 CLI 手册。 |
| LC-NATIVE-009 | `docs get`：通过，Markdown 整页与命中章节对照、未知页面拒绝。 |
| LC-NATIVE-010 | `sessions open`：通过，真实后台会话、非法名称拒绝、重复打开复用 PID。 |
| LC-NATIVE-011 | `sessions attach`：通过，非 TTY 接入并读到常驻目录；退出接入不关闭服务。 |
| LC-NATIVE-012 | `sessions get`：通过，命名会话状态与实际检材及当前目录一致，缺失会话拒绝。 |
| LC-NATIVE-013 | `sessions list`：通过，隔离登记簿从空到单会话，并与 get 回包一致。 |
| LC-NATIVE-014 | `sessions close`：通过，关闭后会话从登记簿消失，再查询拒绝。 |
| LC-NATIVE-015 | `sessions serve`：间接实测，由 sessions open 间接执行并覆盖服务生命周期；未直接启动前台 serve。 |
| LC-NATIVE-016 | `context use`：通过，路径加载只读目录；用已加载 ID 切换而不重复登记。 |
| LC-NATIVE-017 | `context get`：通过，跨独立进程读取相同案件、检材及目录节点。 |
| LC-NATIVE-018 | `context set`：通过，进入镜像内子目录；错误路径不改变上下文。 |
| LC-NATIVE-019 | `timezones get`：通过，无检材配置时 UTC 回退及原因；会话覆盖和清除后回读。 |
| LC-NATIVE-020 | `timezones set`：通过，+05:45 改显示且保持时间点和小数精度；非法偏移不生效，auto 清除。 |
| LC-NATIVE-021 | `files tree list`：通过，真实目录路径和节点与合成树、files get 对照；单节点上限明确截断。 |
| LC-NATIVE-022 | `files get`：通过，相对路径解析、父节点及字节数与目录树对照；缺失文件拒绝。 |
| LC-NATIVE-023 | `files read`：通过，非 JSON 标准输出按偏移与合成源字节逐字节对照；缺失文件拒绝。 |
| LC-NATIVE-024 | `files search`：通过，子树限定、已知字节命中与偏移、空结果、案件持久化；无案件拒绝。 |
| LC-NATIVE-025 | `files strings list`：通过，ASCII 内容、源字节偏移、范围扫描与截断；缺失文件拒绝。 |
| LC-NATIVE-026 | `system get`：通过，Linux、目录数量、JSONL 与常驻协议版本；与 JSONL 回包一致。 |
| LC-NATIVE-027 | `tasks wait`：通过，等待自动索引后核对同检材卷的成功发布；wait 自身不返回任务结果。 |

**验证：** [`pnpm check`](../.work/lc-native-closeout/pnpm-check.log) 通过（605 项通过、19 项跳过，生产构建成功）；固定 Linux CLI 专项与 [`python3 scripts/upstream_patches.py`](../.work/lc-native-closeout/upstream-patches.log) 通过。固定上游提交及前 29 份锁定补丁未改。新实测只用只读合成检材，未扫描宿主磁盘。当前环境无图形会话和 UI 审计器，未重跑 U2 桌面冒烟。

### 独立现场采集端：Windows 便携引导和桌面证据包导入

**2026-11-30 · 独立引导已交叉构建，合成采集与导入闭环通过。** [离线操作与构建](../apps/collector/README.md) · [打包脚本](../scripts/package-collector.py) · [Electron 回执和截图](../.work/collector-desktop-cm32tu/result.json)

- `apps/collector/` 生成 Windows x64 Console `MailuoCollector.exe`。无需 Electron、Node 或 PowerShell 扩展；只启动同目录 SHA-256 匹配的 Console Worker，不打包 WI14。支持 `collect --out-dir`、`--describe`、`--verify-bundle`；保留两条原始标准流、报告、诊断旁车、原生附件和清单。回执记录实际退出码与采集终态，失败或取消只发布可复核的日志，不授权导入报告。
- 「现场采集 → 导入附件包」校验目录、根清单、回执、Worker 终态及报告／旁车摘要。通过核验才写入报告和独立采集来源；详情保留原时区与时间精度、提供逐源诊断。采集部分成功与包核验通过分别显示。旧格式仍走原有导入规则；SQLite schema v10 不变。
- `pnpm check` 604 通过、19 跳过；`python3 scripts/upstream_patches.py` 通过。合成覆盖锁失配、参数／路径冲突、四种终态、报告与诊断无损回读、SQLite 重开、缺件及篡改拒绝。Electron 45.0.0 通过真实桌面桥及原生附件导入链路导入合成包，逐源诊断可展开、0 页面异常。
- **未生成完整发布目录／ZIP。** 本机缺少 `offlineWorkerArtifact` 锁定的 Windows Worker，`python3 scripts/package-collector.py --manifest-only` 通过，正式打包按预期拒绝且未留下发布产物。引导 EXE 已交叉构建为 Windows x64 Console PE，未在 Windows 执行；本轮没有真实现场采集或处置。发布端有匹配 Worker 后可用 `--worker <路径>` 组包。

### WI02／WI11／WI12：本机按需检视与本案研判标注

**2026-11-30 · 源码接入，第 29 份锁定补丁。** [Worker 协议与操作入口](acceptance/WI-W1-WORKER-PROTOCOL.md#按需检视wi02-进程模块wi11-本机文件) · [锁定补丁](../third-party/patches/wininspect-on-demand-inspect-and-marks.patch)

| 能力 | 入口与隔离 | 当前验收状态 |
| --- | --- | --- |
| WI02 按需模块 | 现场采集 → 本机只读检视 → 进程模块。显式确认主机，以本机 PID＋原精度启动时间核对进程身份。 | 应用／协议接入；合成 IPC 验证模式、PID 身份与十进制宽整数；Windows 实机未验。 |
| WI11 本机文件及 PE | 同一检视面板；驱动器、快捷位置、限额搜索、文本／十六进制／PE。独立排除证据、工作区、程序和桌面配置，拒绝重解析点。 | 合成路径拒绝、Rust 有界预览与 PE 节熵／敏感导入通过；Windows 实机未验。 |
| WI12 本案标注 | 只读案件 → 报告浏览；查看、筛选、增删改。原始与人工标注分开，W3 显式选择纯快照或派生导出。 | 合成 CRUD、重开、损坏拒绝及原报告 SHA-256 不变；Rust 派生投影通过，Windows 原生发布闭环未执行。 |

[Electron 合成桌面回执及截图](../.work/wi-interactive-desktop-cm3bEH/result.json)覆盖目录浏览、搜索、PE、主机确认、标注 CRUD 与两种导出，深浅主题及 680 px 窄屏无横向溢出、无页面异常。[pnpm check](../.work/wi-interactive/pnpm-check.log) 600 通过、19 跳过；固定上游核验及 [29 份补丁 CRLF 重放](../.work/wi-interactive/patch-replay.log)通过。Linux Rust 合成 3 项通过；Windows x64 Worker 和测试源码通过 MSVC 目标类型检查。

**生产 Worker 仍锁定旧产物。** 当前环境没有 MSVC 链接器，未生成或执行 Windows Release；发布端须构建并锁定第 29 份补丁对应的 Windows x64 EXE，探针才会开放现场检视和含标注 W3 导出。报告标注本身可独立使用。本轮未运行真实现场采集或处置。

<a id="wi-w2-batch2"></a>

### WI W2（第 2 批）：按实际读取记录 WI01–WI09 来源

**2026-11-30 · 已锁定源码补丁，未切换生产 Worker 二进制。** 第 28 份补丁 [wininspect-w2-batch2-diagnostics.patch](../third-party/patches/wininspect-w2-batch2-diagnostics.patch) 用实际 API／文件／注册表读取替换第 1 批的占位行。Wire 1.0.0、阶段键、状态枚举、`ScanReport` 顶层、`responseActions: false` 和 SQLite schema v10 不变。

| 阶段 | 本批接入的来源 |
| --- | --- |
| WI01 host | CurrentVersion 系统版本及安装时间、注册表时区、架构／用户／用户域和主机名环境回退、网卡／网关／地址、当前令牌提升、Defender、SecurityCenter2 及实时防护注册表回退 |
| WI02 process | Toolhelp 枚举后进程映像路径、令牌账户／SID、命令行、创建时间、工作集、内嵌和编录 Authenticode 验证；进程句柄失败保留 Win32 码，命令行保留不能拆分的 NTSTATUS |
| WI03 network | DNS 客户端缓存表、本地缓存记录读取（不发网络查询）、CNAME 归并及链上限 |
| WI04 persistence | 服务配置值／最后写入时间、ServiceDll、服务签名；Run／RunOnce／StartupApproved、Winlogon、IFEO／SilentProcessExit、AppInit、LSA、BootExecute、启动目录和 .lnk；辅助功能、Netsh、COM、WMI 消费者／筛选器／绑定、ROOT 证书；故障恢复命令、登录／GPO 脚本、PowerShell 配置脚本、Session Manager、KnownDLLs／WOW64、打印监视器、时间提供程序、Active Setup、文件关联、屏保、端口转发、防火墙规则 |
| WI05 account | 逐字段记录 WTS 用户、域、客户端名称和客户端地址；后 3 项只查询有用户的会话 |
| WI06 event_log | 保留第 1 批的通道查询及显式 EVTX 导出诊断 |
| WI07 file | Prefetch 文件时间和属性、受限落地／Web 目录、Recent 与 .lnk、Hosts、PSReadLine、ADS／Zone.Identifier／PE 文件头、BAM、RunMRU、RDP 外连、软件、USBSTOR、CIM 卷影／卷映射及 QueryDosDeviceW 盘符映射 |
| WI08 registry | ShimCache、UserAssist、MuiCache、RecentDocs、TypedPaths、WordWheelQuery、LastVisitedPidlMRU、NetworkList、MountPoints2、Office、Sysinternals |
| WI09 baseline | 逐项记录实际查询的策略／本机注册表值（含日志容量、保留、归档和服务启动配置）；已加载用户 hive、NetBT、Defender 排除项、HotFix、DeviceGuard、BitLocker、Defender 模式／首选项；复用主机、账户、服务与卷影来源的原诊断，不从快照默认值推断读取成功 |

- **范围限制：** Worker 不调用会在运行目录外写文件的 `secedit`（`CHECK_UNKNOWN`），也不枚举按需进程模块（`NOT_APPLICABLE`）。WindowsApps 签名目录推断、未识别的 ShimCache 格式和缺少前置读取结果仍显式报原因；确认不适用的域成员、RDP、Defender 主防护或锁定时长检查使用 `NOT_APPLICABLE`。受限源仍计入阶段 `sourceIssues`，有权威报告时终态为 `partial`。
- **桌面：** 逐源诊断默认查看受限项，支持阶段与状态组合筛选，每页 24 项，可翻到末项；条数仍显示无损十进制字符串，长详情可换行。任务告警单独分页。旁车完整保存在现有 SQLite 任务 JSON。
- **验证：** 28 份补丁、121 个不同文件通过固定提交及干净 CRLF 逐阶段回放。Linux 纯 Rust 合成测试 4 项通过；Windows x64 MSVC **目标类型检查**通过（Worker 与测试代码），未链接或运行 Windows Worker。旧 GUI 跨目标检查在 `stacker` 需要 Windows SDK 的 `windows.h` 时停止；Windows Release Worker、旧 GUI 构建与普通／管理员令牌真实来源矩阵仍待验证。本轮未运行宿主／VM 现场采集、全盘扫描或处置。
- **应用验证：** [pnpm check](../.work/wi-w2-batch2/pnpm-check.log) 通过（595 通过、19 跳过，含生产构建）。合成 IPC 验证 1,280 条旁车来源、8 阶段受限计数、阈外 u64 与 SQLite 重开无损回读；[Electron 45.0.0 合成回归](../.work/wi-w2-batch2/collection-0.10.0-synthetic-desktop.json) 用 1,283 条来源实测组合筛选、逐页翻至末项、完整长说明及任务告警分页，无页面错误。[界面截图](../.work/wi-w2-batch2/collection-0.10.0-synthetic.png)。

### VM-3B：只读与合成验证通过，管理员真机矩阵未运行

**VM-3B 部分验证（2026-11-28，`main` 的 `22af121`）：** 强制原生构建的 Electron 45.0.0 在只读案件模式拦截了 10 个处置 IPC 请求，合成离线报告 SHA-256 前后一致，未暴露报告处置快捷入口。合成端口通过三模式门禁、二次确认、`partial`、审计失败分报和采集模式审计回看；两个桌面探针均无页面异常。强制原生 `pnpm check`（609 通过、3 跳过）、固定上游校验及 27 份补丁 CRLF 回放均通过。执行端仍为普通令牌，`net use` 仍列出不可用的 VMware `Z:` 映射；管理员处置闭环和 WI14 真机矩阵未运行（0／19），未创建真实处置哑对象。 [回执和截图索引](../.work/vm-wi-w4-response-20261128/vm-3b-200020831/vm-3-acceptance.json)

### W4-2B：15 个原生确认动作与生产端口已接入，待 VM-3B 真机写验收

**2026-11-28 · 基于 `main` 的 `d915561`。** 第 27 份锁定补丁为独立 x64 Console `LovelyWinInspectResponse.exe` 增加实时目标签发、Windows 防火墙规则／缓存对账、15 个确认动作的无写预检、身份复核和执行后回读。生产桌面默认只读；用户核对当前主机、令牌及锁定摘要后，授权单次预检，再确认指纹。采集 Worker 仍报告 `responseActions: false`，旧 GUI 与 SQLite schema v10 不变。

27 项 Rust 单元／合成测试、原生只读探针、Electron 45.0.0 的生产只读拦截／合成执行闭环／生产原生预检、强制原生模式的 `pnpm check` 及 27 份补丁 CRLF 回放均通过。防火墙库存保留其他所有者的规则，但只用当前主机及用户的自有持久规则对账；服务停止回读区分已停、停止中和未确认。生产原生探针展示确认指纹后取消，未派发执行。W4-2B 全部原生动作与生产端口开发及合成验证完成，已具备 VM-3B 隔离提权真机验收条件。本阶段真实 Windows 处置写入 **0 次**；WI14 真机写验收 **0／19，未运行**。[协议](acceptance/WI-W4-RESPONSE-PROTOCOL.md) · [验证回执](../.work/w4-2b-20261128/w4-2b-result.json)

> VM-3B 预检补充：已将固定 `packages/adapters/native/win32-x64/file-attributes.exe` 摘要（`592d0bfd373342485f1556cb7322cc16d5c394d1897ff80641ec1e6304f521cf`）同步登记至 `baseline.lock.json`（`fileAttributesArtifact`），使三件套摘要均可在基线锁中统一核验。

### W4-2A（历史）：只读原生入口与桌面合成闭环

**2026-11-28 · 基于 `c658b90`。** 已构建独立 Windows x64 Console PE，并以第 26 份补丁与摘要锁定。通过无写探针：程序描述、主机／令牌、自身 SHA-256、同句柄文件哈希、重解析拒绝、回环 IP 拒绝、隔离索引损坏／孤立副本。生产包可查看主机信息，原生动作尚未开放。

Electron 45.0.0 实测只读案件拦截，以及使用合成处置端口完成主机核对、目标选择、预检、二次确认、`partial`、审计写失败分报和现场采集只读回看；工作区实际写入合成 `response-audit.jsonl`，SQLite schema v10 不变。原 Worker 和旧 GUI Release 均重建通过；Worker 仍报告 `responseActions: false`。26 份补丁逐阶段 CRLF 回放通过，`pnpm check` 608 项通过、3 项跳过。

W4-2A 未整体通过：待实现原生目标签发、防火墙规则库存、15 个确认动作及 Rust 全量动作测试，再绑定生产执行端口。本阶段未提权、未改 VM 共享设置、未执行真实系统处置；**WI14 真机矩阵 19 项全部待 VM-3B**。[协议](acceptance/WI-W4-RESPONSE-PROTOCOL.md) · [验证索引](../.work/w4-2a-20261128/w4-2a-result.json)

### VM-3 / WI W4：默认关闭门禁已验证，现场处置尚未验收

**2026-11-28 · WI14 真机矩阵 0／19。** 生产 Electron 45.0.0 使用合成离线报告，实测 IPC 拒绝本机处置与定位请求，错误码为 `WI_RESPONSE_MODE_FORBIDDEN`；无渲染异常，报告前后 SHA-256 一致。应用服务也独立拒绝请求；主机核对、一次性预检确认及审计故障语义用合成端口验证。[协议与接入状态](acceptance/WI-W4-RESPONSE-PROTOCOL.md) · [验收回执](../.work/vm-wi-w4-response-20261128/vm-3-acceptance.json)

固定 Worker 的 `--describe` 继续报告 `responseActions: false`；固定旧 GUI 与 Worker 的产物摘要匹配锁值，25 份补丁通过 CRLF 逐阶段回放。旧 GUI 交互未重跑。独立处置 EXE、第 26 份补丁、审计落盘和生产现场处置界面未交付。操作者已确认拍摄快照；来宾仍挂载 VMware 宿主共享盘 `Z:`，当前令牌未提升，本轮未对现场对象写入。续验需在不挂载宿主共享的隔离 VM 中提供管理员入口。

### 第 4A 补验：Windows x64 预置 ext4 与生产 Electron 45.0.0

**2026-11-27 · 16／16 项通过（8 项直接通过、8 项修复后通过）。** `main` 快进至 `df61cef`，补齐早先因 `mkfs.ext4`／`debugfs` 受阻的 12 项，再核验 U1–U4。所有脚本通过 `MAILUO_PREBUILT_EXT4_DIR` 使用 [预置目录](../.work/prebuilt-ext4-fixtures/) 的独立副本，并通过 `MAILUO_LC_CLI` 使用第 3 步固定 [Windows x64 Release CLI](../.work/windows-lc-release-20261127/target/x86_64-pc-windows-msvc/release/lovelycarve-cli.exe)，实测 SHA-256 为 `ad766684f403923ab8521fa1d9a12c88d07e6fb97def47d5d227e61256a66e1a`。[环境记录](../.work/windows-ext4-16-20261127/environment.log) · [逐项退出码、终态及原始失败日志索引](../.work/windows-ext4-16-20261127/results.tsv)。

| 组别 | 脚本 | 结果 | 覆盖或修复原因 |
| --- | --- | --- | --- |
| E1 | `scripts/verify-lc11-lc13-lc14.ts` | [通过](../.work/windows-ext4-16-20261127/verify-lc11-lc13-lc14.attempt-1.log) | 搜索、CSV、RAW、恢复与原生差分 |
| E1 | `scripts/smoke-lc11-lc13-lc14-desktop.ts` | [修复后通过](../.work/windows-ext4-16-20261127/smoke-lc11-lc13-lc14-desktop.attempt-2.log) | Windows Release 扫描完成过快；延长合成 RAW 的近似签名段，仍核对 51 个候选及真实暂停／继续 |
| E2 | `scripts/verify-lc08-lc12-e2.ts` | [通过](../.work/windows-ext4-16-20261127/verify-lc08-lc12-e2.attempt-1.log) | 浏览与时间线原生差分 |
| E2 | `scripts/smoke-lc08-lc12-e2-desktop.ts` | [通过](../.work/windows-ext4-16-20261127/smoke-lc08-lc12-e2-desktop.attempt-1.log) | 浏览、筛选、导出与迟到回包 |
| E3 | `scripts/verify-lc08-lc14-e3.ts` | [通过](../.work/windows-ext4-16-20261127/verify-lc08-lc14-e3.attempt-1.log) | 案件事实、卷索引与原生差分 |
| E3 | `scripts/smoke-lc08-lc14-e3-desktop.ts` | [修复后通过](../.work/windows-ext4-16-20261127/smoke-lc08-lc14-e3-desktop.attempt-6.log) | 原生案件打开后会重载目录；等待新视图再导航 |
| E4 | `scripts/verify-lc-inspect-e4.ts` | [通过](../.work/windows-ext4-16-20261127/verify-lc-inspect-e4.attempt-1.log) | 检材检视原生差分 |
| E4 | `scripts/smoke-lc-inspect-e4-desktop.ts` | [通过](../.work/windows-ext4-16-20261127/smoke-lc-inspect-e4-desktop.attempt-5.log) | 检材检视及预览，溯源栏调整后回归 |
| LC08／LC12 | `scripts/verify-lc08-lc12-fs-forensics.ts` | [通过](../.work/windows-ext4-16-20261127/verify-lc08-lc12-fs-forensics.attempt-1.log) | ADS、目录统计、ext4 jbd2 与原生差分 |
| LC08／LC12 | `scripts/smoke-lc08-lc12-fs-forensics-desktop.ts` | [修复后通过](../.work/windows-ext4-16-20261127/smoke-lc08-lc12-fs-forensics-desktop.attempt-2.log) | 将同名入口定位限定在已打开的添加检材菜单内 |
| LC16／LC17 | `scripts/verify-lc16-lc17-plugins.ts` | [通过](../.work/windows-ext4-16-20261127/verify-lc16-lc17-plugins.attempt-1.log) | 构建并实跑 Windows 插件宿主及 DLL，核对 18 项 CLI 入口与任务列表／详情 |
| LC16／LC17 | `scripts/smoke-lc16-lc17-plugins-desktop.ts` | [修复后通过](../.work/windows-ext4-16-20261127/smoke-lc16-lc17-plugins-desktop.attempt-2.log) | 修复同名入口定位；实际安装、调度、查询、审计和卸载 |
| U1 | `scripts/smoke-ui-u1.ts` | [修复后通过](../.work/windows-ext4-16-20261127/smoke-ui-u1.attempt-3.log) | 恢复审计依赖；按平台核对采集入口，并断言未发出采集请求 |
| U2 | `scripts/smoke-ui-u2.ts` | [修复后通过](../.work/windows-ext4-16-20261127/smoke-ui-u2.attempt-2.log) | 恢复审计依赖；原断言通过 |
| U3 | `scripts/smoke-ui-u3.ts` | [修复后通过](../.work/windows-ext4-16-20261127/smoke-ui-u3.attempt-3.log) | 恢复审计依赖；固定 Windows CSS 视口，保留精确尺寸断言 |
| U4 | `scripts/smoke-ui-u4.ts` | [修复后通过](../.work/windows-ext4-16-20261127/smoke-ui-u4.attempt-4.log) | 恢复审计依赖；固定 Windows CSS 视口，修复溯源栏时间戳裁切 |

- **生产样式：** `apps/desktop/src/styles/evidence.css` 仅收紧溯源摘要间距，解决 Windows 默认 390 px 检视器中时间戳裁切（实测溢出 5 px → 0 px）。[前](../.work/ui-u4-desktop-6gi7EE/failure.png) · [后](../.work/ui-u4-desktop-Js9oL8/1440-provenance-collapsed.png)。[U4 回执](../.work/ui-u4-desktop-Js9oL8/result.json)：1440×900 文件表 12 行、时间线 5 行、搜索 5 行；三视口双主题共 14 个 CDP 状态无告警、`pageErrors: []`，窄屏预览正文可见高度 482–530 px。
- **脚本：** `scripts/lc11-lc13-lc14-fixtures.ts` 与 `scripts/smoke-lc11-lc13-lc14-desktop.ts` 仅扩展 Windows 桌面测试自建的 RAW 近似签名段，保留原生差分和 Linux 夹具的原尺寸；`scripts/workbench-navigation.ts` 将添加入口限定到侧栏弹层；`scripts/smoke-lc08-lc14-e3-desktop.ts` 等待案件切换后的视图就绪；`scripts/smoke-ui-u1.ts` 验证 Windows 展开且可用、非 Windows 披露后仍禁用，不触发采集；`scripts/electron-smoke-viewport.ts`、`scripts/smoke-ui-u3.ts` 和 `scripts/smoke-ui-u4.ts` 在 Windows 固定渲染器 CSS 视口，不放宽实际测量阈值。U1–U4 经 `MAILUO_UI_DETECTOR` 启用 [Impeccable Windows x64 0.1.27](https://github.com/pbakaus/impeccable/releases/tag/engine-v0.1.27)，按仓库历史 `b9d9a10` 的校验值验证，[探针回执](../.work/windows-ext4-16-20261127/detector.log)。[U1](../.work/ui-u1-desktop-YYKnzd/result.json)／[U2](../.work/ui-u2-desktop-IFndyQ/result.json) 保留非阻断的字号层级建议。
- **夹具完整性：** ZIP SHA-256 为 `baf372f588c4585f39bcba57ae0a61eab4be0cd2de72bfa9b79c443beb235831`。运行前 13 个条目逐一匹配 `manifest.json` 的路径、字节数和 SHA-256；运行后这 13 个条目与 `manifest.json` 共 14 个文件前后一致。[前](../.work/windows-ext4-16-20261127/fixtures-before.tsv) · [后](../.work/windows-ext4-16-20261127/fixtures-after.tsv) · [核验结果](../.work/windows-ext4-16-20261127/fixture-integrity.log)。
- **最终检查：** [`pnpm check`](../.work/windows-ext4-16-20261127/pnpm-check-final.log) 通过模块边界、类型、70 个测试文件（595 项通过，3 项跳过）及生产构建；[`python scripts/upstream_patches.py`](../.work/windows-ext4-16-20261127/upstream-patches.log) 通过。未扫描宿主磁盘、访问用户现有检材或执行现场采集／处置；`.work/` 产物未纳入 Git，`third-party/`、固定基线锁、子模块指针与 schema v10 未改。

### WI VM-1B：三个阻断项已修复，Windows 默认切换为 Worker

**2026-11-27 · Windows x64 快照 VM、Medium 普通权限。** 第 25 份锁定补丁 [`wininspect-w1-switch-fixes.patch`](../third-party/patches/wininspect-w1-switch-fixes.patch) SHA-256 `862457a9c79d35b8bdc9f04856a9c073bece77344f213ad93f114c6d2eb9d87e`；[新版 Release Worker](../.work/vm-wi-w1b-switch-20261127/target/release/LovelyWinInspectWorker.exe) SHA-256 `a90273472c6865937e83e1bdd01aa9d1f48c8fc59743b7e83b785531608d2553`。Rust/MSVC 1.99.1；[Worker PE](../.work/vm-wi-w1b-switch-20261127/worker-pe.log) 为 x64 Console，无 DXGI、D3D11、DComp、DWrite 导入，[依赖树](../.work/vm-wi-w1b-switch-20261127/worker-cargo-tree.log) 无 GPUI。旧 GUI Release [重新编译](../.work/vm-wi-w1b-switch-20261127/legacy-build-final.log)通过；生产回滚和现场对照继续使用旧锁定二进制。

| 复验 | 结果 |
| --- | --- |
| [两版真实 `--days 1` 对照](../.work/vm-wi-w1b-switch-20261127/comparison.json) | 退出码均 0、报告顶层字段一致。账户 7、基线 102、文件 11、注册表 1354 逐条相同；进程、连接和 PowerShell 事件等顺序实采差异逐字段登记。Wire 1.0.0 的 14 帧及 10 个阶段与诊断一致；Security 5 次查询与 EVTX 导出均为 `access-denied / 5`，终态 `partial`。 |
| 现场文本与任务 XML | 两版共有 6 个文本证据、9 个 EVTX。普通令牌不能枚举 `System32\Tasks`，旧版未导出任务 XML；Worker 通过任务计划程序只读发现可见任务，导出 4 份原始 XML，禁用、无触发器的自有夹具与源文件字节相同。两个不可读配置文件的历史各记 `access-denied / 5` 和导出警告。所有已发布附件清单、大小、SHA-256 均匹配；[EVTX 回读](../.work/vm-wi-w1b-switch-20261127/evtx-readback.json)确认 7 个通道含一日窗之外记录。自有任务夹具已清理。 |
| 附件写失败 | 真实附件暂存写冲突返回 1、stderr 非空；终态 `partial / BUNDLE_WRITE`，旁车有 `bundle:error`，报告和旁车摘要匹配，不引用未发布的包。[回执](../.work/vm-wi-w1b-switch-20261127/write-collision-bundle/result.json)。ACL、Junction、报告写冲突分别仍失败并非零退出。 |
| EVTX 长路径和取消 | 命令行复验中 260、263、283、287 UTF-16 单元的 4 个目标全部成功；默认桌面布局中 264–294 单元的 6 个目标全部成功，均无 Windows 错误 3。真实 AbortSignal 经 `taskkill /T /F` 终止 Worker 和已观察到的子进程，无存活；报告、包、附件各导入 0 项。[取消回执](../.work/vm-wi-w1b-switch-20261127/cancel/result.json)。 |
| Electron 45.0.0 普通目录生产布局 | 默认启动真实单天采集，显示逐源诊断，打开本次报告并完成 W3 派生研判、16 文件重导出；原报告 SHA-256 不变、`pageErrors: 0`。清单已验证，33 个产物通过大小/摘要核对，另有 1 个控制清单；部分状态来自来源拒读而非文件核验失败。[回执](../.work/vm-wi-w1b-switch-20261127/desktop-final/result.json) · [逐源诊断](../.work/vm-wi-w1b-switch-20261127/desktop-final/diagnostics.png) · [派生研判](../.work/vm-wi-w1b-switch-20261127/desktop-final/derived-analysis.png) · [重导出](../.work/vm-wi-w1b-switch-20261127/desktop-final/snapshot-export.png)。 |

**显式回滚：** 关闭应用，在启动应用的 PowerShell 设置 `$env:MAILUO_WI_COLLECTOR='legacy'` 后重启；移除变量并重启恢复 Worker。旧版 [生产布局探针实测](../.work/vm-wi-w1b-switch-20261127/desktop/rollback.json)通过，不自动回退；W3 离线能力继续用锁定 Worker。[发布构建与原生程序布置](acceptance/WI-W1-WORKER-PROTOCOL.md#windows-生产构建与回滚)。

**最终检查：** [`pnpm check`](../.work/vm-wi-w1b-switch-20261127/pnpm-check.log) 通过（71 个测试文件、598 通过、3 跳过；强制原生校验生产构建通过）；[Worker Rust 17 项](../.work/vm-wi-w1b-switch-20261127/worker-test.log)通过；[`upstream_patches.py`](../.work/vm-wi-w1b-switch-20261127/upstream-patches.log) 和 [`verify-patches.py`](../.work/vm-wi-w1b-switch-20261127/patch-replay.log) 验证 25 份补丁、106 个文件和干净 CRLF 基线逐阶段回放。前 24 份补丁、Cargo.lock、固定提交、子模块指针和 schema v10 不变。未运行管理员矩阵、原生交互 GUI 采集、WI14 或全盘扫描。

### WI VM-1：受控单天采集对照，生产暂不切换

**2026-11-27 · VMware Windows x64 快照 VM，普通权限（Medium；Administrators 为 deny-only）。** 新旧产物均匹配指定 SHA-256；本轮只运行受控 `--days 1` 采集，未运行提升令牌矩阵、原生交互 GUI 采集、WI14 或全盘扫描。[结构化对照与回执索引](../.work/vm-wi-w1-switch-20261127/comparison.json)。

| 验收项 | 真实结果 |
| --- | --- |
| 新旧报告 | 两者退出 0，顶层字段一致。账户 7、基线 102、文件 11、注册表 1354 条逐条相同；持久化均 375（372 条相同）；事件均 12、研判均 14、时间线均 18，不同的事件及派生条目对应两次现场快照中不同的 PowerShell 4104 记录。主机标识一致，启动时刻估计值和已运行秒数有差别；进程数 192→191、连接 205→187、DNS 39→36，不能将顺序实采当成同一快照回放。 |
| W1/W2 标准流及逐源诊断 | Wire 1.0.0 共 14 帧，序号和运行 ID 连续一致，10 个阶段的受限计数与旁车吻合，报告及旁车长度和 SHA-256 匹配；常规运行 stderr 为空。128 个源结果：49 已读、21 可读无命中、12 拒绝、1 通道缺失、45 未确认或不适用。Security 5 次查询及 1 次 EVTX 导出全部为 `access-denied / 5`，终态为 `partial`。 |
| W3 现场附件与 EVTX | 短输出路径下，两版的 10 个通道均为 9 个 EVTX 加 1 条 Security 导出警告；两包清单覆盖完整，逐文件大小和 SHA-256 匹配，包内报告与对应独立报告字节相同。保存的 EVTX 每版 8 个可读有记录、1 个可读为空；每版有 7 个含一日窗之前的记录，`--days 1` 不截断整通道导出。[EVTX 回读](../.work/vm-wi-w1-switch-20261127/evtx-readback.json)。旧版有 6 个文本证据文件，Worker 全部缺失；两版此次均未产出任务 XML，而锁定 Worker 源码没有任务 XML 导出路径。 |
| AbortSignal 取消 | [真实 Worker 回执](../.work/vm-wi-w1-switch-20261127/cancel/result.json)：采集已发阶段帧时触发取消，实际 `stopWindowsWorker` / `taskkill /T /F` 停止 Worker 和已观测到的 `conhost.exe`，无已观测进程存活；SQLite 报告、附件包和附件均为 0。 |
| 写失败和越界 | ACL 拒绝创建目录与 Junction 分别报 `RUN_DIRECTORY`、退出 1，Junction 指向目录为空；报告临时文件冲突报 `ARTIFACT_WRITE`、退出 1，均有 stderr、不发布成功引用。**附件暂存写冲突未通过：**旁车记录 `bundle:error`、无附件引用、终态 `partial`，但退出 **0** 且 stderr 为空，不满足本次写失败必须非零退出的要求。[附件冲突回执](../.work/vm-wi-w1-switch-20261127/write-collision-bundle/result.json)。 |
| Electron 45.0.0 候选闭环 | 隔离普通目录生产构建中，锁定 Worker 与 `file-attributes.exe` 的部署路径和完整性校验通过；同一真实采集任务完成报告及附件包关联入库，重开隔离工作区后查看逐源诊断和本次报告，使用其 `finished` 完成离线派生研判，发布并逐项核对 16 个只读重导出文件，原入库报告 SHA-256 不变，0 `pageErrors`。[回执](../.work/vm-wi-w1-switch-20261127/desktop/result.json) · [逐源诊断](../.work/vm-wi-w1-switch-20261127/desktop/diagnostics.png) · [研判](../.work/vm-wi-w1-switch-20261127/desktop/derived-analysis.png) · [重导出](../.work/vm-wi-w1-switch-20261127/desktop/snapshot-export.png)。**桌面附件仍受阻：** 目标路径长 260–287 个 UTF-16 单元的 4 个 EVTX 返回 Windows 错误 3；相同通道在短输出路径下成功。此闭环仅验收隔离候选布局，不等于正式包验收；候选 UI 仍展示旧版命令提示。 |

**切换决定：** 生产继续使用锁定的 `WindowsCollector` / `LovelyWinInspect.exe --json`，无需回滚，未新增生产开关。下一版 Worker 须补齐受控文本／任务 XML 附件、区分来源拒读与附件持久化失败（保留可信报告并返回非零）、修正实际桌面布局中的 EVTX 长路径处理；以新锁定产物复验后，再验收显式旧版回滚、界面实际采集器标识和最终包的原生程序位置。

**最终基线检查：** [`pnpm check`](../.work/vm-wi-w1-switch-20261127/pnpm-check.log) 通过模块边界、类型、70 个测试文件（595 通过、3 跳过）及生产构建；[`python scripts/upstream_patches.py`](../.work/vm-wi-w1-switch-20261127/upstream-patches.log) 通过。固定上游提交、子模块指针、24 份锁定补丁和 schema v10 未改。

### WI W3：离线派生研判与只读重导出

**2026-11-27 · Windows x64 合成验收通过。** 在「现场采集 → 报告浏览」打开已导入报告：

- **离线派生研判**：规则 `1.0.0` 默认用原报告 `finished`，其次用 `started`；也可指定含时区的 RFC3339 时刻。缺少参考时钟时不使用分析机当前时间。结果独立保存为工作区内的 `derived-analysis.json`，显示参考时钟、规则版本、源报告及派生文件 SHA-256，原报告发现和时间线仍可单独浏览。仅处理已保存快照；不重跑基线、不访问宿主采集源、不执行处置。
- **只读重导出（CSV / HTML / JSON）**：从已保存的原快照生成 13 张 CSV、独立 HTML 或保留原始字段和宽整数的规范 JSON。选择全部时，`snapshot-export` 含 16 个文件（含 SHA-256 清单）。界面校验并显示产物摘要；拒绝证据及附件源根、工作区、桌面配置目录、重解析点、超限／畸形输入和覆盖。不会读取或重制现场附件。
- **锁定补丁**：[wininspect-w3-offline-analysis-export.patch](../third-party/patches/wininspect-w3-offline-analysis-export.patch)，SHA-256 `6909723e15b9515ad6a03cfe0540931dacf274c5abd53f9f582e6087c344bc20`。前 23 份补丁、上游提交 `525087c48a96967705936ed2de3c736385e69931`、Cargo.lock、默认 `WindowsCollector` 和工作区 schema v10 不变。`collect` 仍为 Wire 1.0.0；[W3 能力扩展](acceptance/WI-W1-WORKER-PROTOCOL.md#w3离线快照扩展)不注册 WI14。
- **Release Worker**：[LovelyWinInspectWorker.exe](../.work/wi-w3-offline-20261127/target/release/LovelyWinInspectWorker.exe)，SHA-256 `a7f8253ba7b03de2a36fe9ec0459fc0e49843dd1ea6be9da95f1327dd5092a41`。Rust/MSVC 1.99.1，`cargo build --release --locked --no-default-features --bin LovelyWinInspectWorker`；[PE](../.work/wi-w3-offline-20261127/worker-pe.log) 为 x64 Console、无 DXGI／D3D11／DComp／DWrite 导入，[依赖图](../.work/wi-w3-offline-20261127/worker-cargo-tree.log) 无 GPUI。旧默认 [GUI Release 构建](../.work/wi-w3-offline-20261127/legacy-build.log)通过，[PE](../.work/wi-w3-offline-20261127/legacy-pe.log) 为 x64 Windows GUI，未运行现场 `--json`。桌面按 `baseline.lock.json` 的 `offlineWorkerArtifact` 校验新版 Worker。

| 验证 | 结果 |
| --- | --- |
| Rust 合成单测 | [16 项通过](../.work/wi-w3-offline-20261127/rust-test.log)：回溯边界、正负阈值、并列顺序与重复输出、时间线、HTML 转义、CSV、宽整数、无效输入、Junction 和覆盖拒绝。[Release CLI](../.work/wi-w3-offline-20261127/release-cli.log) 使用历史报告时钟，在两个进程的不同环境变量下生成逐字节一致的派生 JSON；未更改系统日期。四种重导出格式均核对了产物摘要。 |
| Vitest | [116 项定向通过](../.work/wi-w3-offline-20261127/vitest.log)，覆盖旧新描述兼容、严格 IPC、案件隔离、输入与产物摘要、目标路径拒绝和错误回传。 |
| Electron 45.0.0 | [生产桌面日志](../.work/wi-w3-offline-20261127/desktop-smoke.log) · [派生研判](../.work/wi-w3-offline-20261127/desktop-UZWE8v/derived-analysis.png) · [重导出](../.work/wi-w3-offline-20261127/desktop-UZWE8v/snapshot-export.png)。真实 IPC、SQLite 和 Release Worker 串通两条操作；16 个产物 SHA-256 与界面一致；原文件及 SQLite 保存的快照 SHA-256 前后一致，`pageErrors: 0`。复跑：`node --import tsx scripts/smoke-wi-w3-desktop.ts`。 |
| `pnpm check` | [通过](../.work/wi-w3-offline-20261127/pnpm-check.log)：模块边界、类型、595 项测试通过／3 跳过及生产构建。 |
| `python scripts/upstream_patches.py` | [通过](../.work/wi-w3-offline-20261127/upstream-patches.log)：固定提交、补丁与工作树最终内容一致。 |
| `python scripts/verify-patches.py` | [通过](../.work/wi-w3-offline-20261127/patch-replay.log)：两上游共 24 份补丁、105 个不同文件，干净 CRLF 基线逐阶段回放。 |

**待隔离 Windows 测试机验收：** 现场文本／任务 XML 附件、整通道 EVTX 导出及实际写失败。本轮不运行宿主现场采集、全盘扫描或处置。

### WI W2（第 1 批）：逐源采集诊断

> 本节保留第 1 批验收时的状态；占位来源的后续实现见 [WI W2 第 2 批](#wi-w2-batch2)。

**2026-11-27 · Windows x64 候选已构建并通过合成回归；现场权限矩阵待隔离 VM。** Worker 从实际采集调用记录逐源结果，不从报告空数组推断读取成功。事件区分无命中、拒读、缺失／停用、读不全、解析失败和其他错误，保留 Win32 原始码。任何非 `ok`／`empty` 或 `truncated: true` 使有权威报告的终态为 `partial`；按旁车受限行计算阶段 `sourceIssues`，请求附件时等待 EVTX／附件发布后再终结相关阶段。GUI／`--json` 的 `ScanReport` 顶层和默认 `WindowsCollector` 未切换，schema v10 不变；`responseActions: false`。

| 阶段 | 本批接入 | 仍为 `unsupported` 或不在本命令范围 |
| --- | --- | --- |
| WI01 `host` | 物理 DNS 主机名、加入域／工作组、运行时间 | 系统版本／安装时间／时区／环境身份、网卡详情、提升状态、Defender／SecurityCenter2 |
| WI02 `process` | Toolhelp 枚举、PID > 4 的进程详情句柄 | 路径、账户、命令行、启动时间、内存、签名；不做按需模块查询 |
| WI03 `network` | TCP／UDP × IPv4／IPv6 四张端点表、IP Helper 邻居表 | DNS 缓存／域名归并 |
| WI04 `persistence` | SCM 服务状态、Services 键枚举和打开、任务目录／文件及 XML（深度 8） | 服务值／DLL／签名、Run／Winlogon／IFEO／AppInit／LSA／BootExecute／Startup、辅助功能／Netsh／COM／WMI／补充启动项／证书 |
| WI05 `account` | NetUserEnum、本地组及分组成员、SAM 账户名称、WTS 会话列表、SMB 会话 | WTS 用户、域、客户端名称和地址等详情 |
| WI06 `event_log` | 固定 16 个查询：Security、System、RDP 客户端、WinRM、RDP 远程连接管理器与本地会话管理器、PowerShell Operational 与 Windows PowerShell、Defender、TaskScheduler、WMI Activity、BITS；显式请求时另记录已有 10 通道的 EVTX 导出结果 | 查询只覆盖既定窗口和事件筛选；不是全通道覆盖率或离线 EVTX 验收 |
| WI07 `file` | Prefetch 的 `.pf` 目录项（时间筛选前） | Prefetch 元数据、落地／Web 目录、Recent／Hosts／历史／ADS／BAM／RunMRU／RDP／软件／USB、卷影副本／卷映射 |
| WI08 `registry` | 10 个敏感位置的打开及最后写入时间（含 Defender 排除项、LSA、WDigest、SMB 服务配置等） | ShimCache、UserAssist／MuiCache／RecentDocs／TypedPaths／WordWheelQuery／LastVisited、NetworkList／MountPoints、Office／Sysinternals |
| WI09 `baseline` | 密码／锁定策略、审核子类别、SMB 共享；读不到的锁定／共享结论保留未知，未知／已确认不适用用 Wire 1.0.0 的 `unsupported` 配合原因码 | Worker 不运行 `secedit`；其余未插桩的注册表、服务、主机、卷影及日志配置输入 |
| WI10 `analysis` | 已采集快照的研判发现与时间线投影计数 | 输入缺口仍按原阶段报告；未新增离线规则重跑 |

- **应用侧：** 适配器核验旁车摘要、协议及运行 ID；完整源记录随采集任务存入既有 SQLite JSON，应用服务直接回传。现场采集 → 采集任务详情 → **逐源诊断**，默认筛选受限项，可切到全部；显示阶段、源、状态、完整十进制条数、截断、代码和说明。[Electron 合成回归](../.work/wi-w2-diagnostics-20261127/desktop-smoke.log) · [界面截图](../.work/wi-w2-diagnostics-20261127/collection-0.10.0-synthetic.png)。
- **锁定补丁：** [wininspect-w2-source-diagnostics.patch](../third-party/patches/wininspect-w2-source-diagnostics.patch)，SHA-256 `a39ab62d1139f52ac96a4e405a498e58447f97f6615d04a678c63731f93c1b36`。固定提交 `525087c48a96967705936ed2de3c736385e69931`、既有 22 补丁及 Cargo.lock 不变。
- **Release：** [LovelyWinInspectWorker.exe](../.work/wi-w2-diagnostics-20261127/target/release/LovelyWinInspectWorker.exe)，SHA-256 `ee03f2fdc40a4211998447f0a57aa40eefd54966968594fe7b2c46598470dfbe`。Rust/MSVC 1.99.1，`cargo build --release --locked --no-default-features --bin LovelyWinInspectWorker`；[PE](../.work/wi-w2-diagnostics-20261127/worker-pe.log) 为 x64 Console，无 DXGI／D3D11／DComp／DWrite 导入；[依赖图](../.work/wi-w2-diagnostics-20261127/worker-cargo-tree.log) 无 GPUI。旧默认 GUI [独立 Release 构建通过](../.work/wi-w2-diagnostics-20261127/legacy-build.log)，[PE](../.work/wi-w2-diagnostics-20261127/legacy-pe.log) 仍为 x64 Windows GUI。
- **验证：** [Rust 合成单测](../.work/wi-w2-diagnostics-20261127/rust-test.log) 8 项通过；[真实 `--describe`／参数日志](../.work/wi-w2-diagnostics-20261127/worker-handshake.log) 验证独立产物经应用探针握手（Wire 1.0.0、10 阶段、无处置），9 组非法参数均退出 2 且无 stdout。[pnpm check](../.work/wi-w2-diagnostics-20261127/pnpm-check.log) 通过模块边界、类型、Vitest 589 通过／3 跳过和生产构建；新增 IPC 用例验证仅截断也为部分完成，以及 SQLite 重开后完整保留旁车和阶段计数。[upstream_patches.py](../.work/wi-w2-diagnostics-20261127/upstream-patches.log) 与 [verify-patches.py](../.work/wi-w2-diagnostics-20261127/patch-replay.log) 通过，共 23 份补丁、101 个不同文件，干净 CRLF 基线分阶段回放通过。
- **未验收：** 普通／管理员令牌的真实来源、权限、空源、通道停用、限额与 EVTX 差分须在隔离 Windows VM 核验；SAM 如需 SYSTEM 另行授权。本轮未在宿主运行真实采集、全盘扫描或处置，不切换生产默认采集器。

### 阶段 U6 P2（U6-03～05）：任务终态、空态引导与工具层级

**2026-11-27 · Windows x64 生产 Electron 45.0.0 与固定 Release CLI 实测通过。**

- **U6-03（任务终态、对比度与浮层）：** `apps/desktop/src/lib/task-state.ts` 新增 `describeTaskOutcome`，搜索终态不再残留「等待自动索引」等运行态文案或 `/ 0` 分母；时间线 JSON 终态区分「已索引文件数」与「时间线事件数」，原始 JSON 收进可展开的「原始结果详情」。修正亮色成功徽章（`--ok: #11693b`，实测对比度 **5.82:1**）与暗色确认移除登记按钮（`--error: #ff948e`，实测对比度 **6.30:1**），均高于 4.5:1。任务中心浮层打开时自动聚焦关闭按钮并标明「浮层 · Esc 返回工作台」，按 `Escape` 焦点回到「任务中心」触发按钮且保留底层目录与工具状态。
- **U6-04（空画布、空态区分与窄窗返回）：** 空案件画布直接展示「开始登记本案检材」主引导，清晰说明「打开原生检材」与「登记文件夹」两种入口及只读保护；侧栏「添加检材」菜单同步补充说明。文件表明确区分物理空目录（提供「返回上级目录」）与当前页筛选零命中（显示本页原条目数并提供「清空当前页筛选」），底栏同步展示筛选命中数。窄窗（≤1050 px）空检视器提供「返回文件表」动作并归还焦点。
- **U6-05（工具层级与书签就近线索）：** 选中文件时目录工具栏退为次级视觉权重，保留全部操作可达；「添加书签」移至检视器标题栏，在任意视图页签均可一键收藏，保存后提供「前往案件书签」直达入口并可经「定位原文件」闭环回看。
- **验证：**
  - `tests/u6-p2-display.test.ts`（6 项）覆盖任务终态文案、原始 JSON 披露及 WCAG 4.5:1 对比度。
  - [Electron 45.0.0 U6 P2 实测](../.work/windows-ui-u6-p2-20261127/result.json)（`scripts/smoke-ui-u6-p2.ts`）使用第 3 步固定 Windows x64 Release CLI：三视口（`1440×900`、`1024×768`、`960×720`）× 双主题（暗／亮）实测水平溢出均为 **0 px**，窄屏正文高度 **421–469 px**（门槛 ≥380 px），亮色成功徽章 **5.82:1**、暗色危险确认 **6.30:1**，0 `pageErrors`，合成源文件 SHA-256 前后一致。
  - `scripts/smoke-ui-u6.ts` 与 `scripts/smoke-case-bookmarks-desktop.ts` 回归通过（后者同步更新 U6-01 后搜索保留预览的断言）。
  - `pnpm check` 与 `python scripts/upstream_patches.py` 全部通过；未改动 `third-party/`、固定基线锁、子模块指针或 schema v10。

### E6-C：Windows 物理磁盘与只读挂载

**2026-11-28 · VM-2：[9／9 项通过](../.work/vm-e6c-mount-disks-20261127/vm-2-acceptance.json)。** VMware Windows 11 企业版 LTSC x64（10.0.26100）；[MSI 安装和驱动回执](../.work/vm-e6c-mount-disks-20261127/elevated-d96287f7/elevated-result.json)记录有效 Authenticode 签名、安装退出码 0 和 `dokan2` 服务运行；系统 DLL／SYS 均为 Dokany 2.0.6.1000。提权复验继续使用相同的 Windows x64 Release CLI，`MAILUO_LC_CLI` 路径和 SHA-256 均与第 3 步基线一致。能力矩阵将这九项标为 `windows`，与双平台条目分列。

| 编号 | 真机验收证据 |
| --- | --- |
| LC-011 | 普通令牌 CLI 返回空数组，应用明确报 `DISK_ENUMERATION_INCONCLUSIVE`；管理员令牌 CLI、应用和桌面一致显示 `\\.\PhysicalDrive0`、VMware Virtual NVMe Disk、429496729600 字节、512 字节／扇区、不可移动。容量在应用中为精确十进制字符串；u64 极值另由 JSONL 契约测试校验。二次确认后没有自动添加检材、任务或采集记录。 |
| LC-090 | 在 `H:\` 与专用 NTFS 空目录挂载同一合成 FAT12 卷，`KNOWN.TXT`（56 字节）逐字节一致；创建新文件和以写权限打开已有文件均被拒绝。 |
| LC-091 | 卸载后盘符不可访问，NTFS 挂载点恢复为空目录；应用和 CLI 均不再列出已卸载项。 |
| LC-092 | `mounts list` 核对挂载前为空、挂载后为运行中、共享时有共享记录、取消共享后本地挂载仍在、卸载后为空。 |
| LC-093 | 盘符与 NTFS 目录均成功创建 SMB 共享；`net share` 可见，本机 UNC 读回相同字节，拒绝创建文件与写权限打开。 |
| LC-094 | 取消共享后 `net share` 找不到该名称，UNC 返回 Win32 67（`ERROR_BAD_NET_NAME`）；本地挂载保留到显式卸载。 |
| LC-095 | 应用与 CLI 同时推荐 `H:\`，实际用该盘符挂载成功。 |
| LC-096 | 应用与 CLI 的可用盘符清单一致；实挂后 `H:\` 从清单消失，卸载后重新出现。 |
| LC-097 | 应用拒绝证据根、工作区和程序目录；专用 NTFS 空目录可以挂载、读取和拒写，卸载后恢复为空目录。 |

- **生命周期：** 释放检材会话、关闭案件和生产 Electron 正常退出分别在挂载与 SMB 存活时触发；各自挂载及共享均被撤销，无残留。[主回执](../.work/vm-e6c-mount-disks-20261127/elevated-afcb54e4/live-result.json)含释放和退出；关案在新会话重新创建专用挂载点后[单独通过](../.work/vm-e6c-mount-disks-20261127/elevated-b3e06513/live-result.json)，补齐主回执中使用已释放会话的挂载点导致的单项失败。模拟清理故障与 `mount-cleanup.jsonl` 由既有契约测试覆盖。
- **生产 Electron 45.0.0：** 真实 IPC，`0 pageErrors`。[枚举](../.work/vm-e6c-mount-disks-20261127/elevated-afcb54e4/02-disks-admin.png) · [盘符共享](../.work/vm-e6c-mount-disks-20261127/elevated-afcb54e4/04-smb-shared.png) · [取消共享](../.work/vm-e6c-mount-disks-20261127/elevated-afcb54e4/05-smb-revoked.png) · [盘符卸载](../.work/vm-e6c-mount-disks-20261127/elevated-afcb54e4/06-drive-unmounted.png) · [NTFS 文件夹挂载](../.work/vm-e6c-mount-disks-20261127/elevated-afcb54e4/07-folder-mounted.png)。两轮合成 FAT12 源镜像 SHA-256 前后均为 `0cb45b3d3dd1c7def0518fefb10db537a492b66fa3f074dab4622a0274e42d9f`。未写真实物理磁盘、未扫描宿主业务数据、未执行 WI14。
- **真机发现并修复：** 固定 CLI v3 的成功回包是 camelCase；应用此前按 snake_case 校验，导致提权枚举和实际挂载被误报 `ENGINE_SCHEMA`。现按 CLI 字段校验并转换为原应用接口字段，未改 schema v10、固定 CLI 或 25 份上游补丁。[首轮失败回执](../.work/vm-e6c-mount-disks-20261127/elevated-d96287f7/live-result.json)。
- **最终基线：** [`pnpm check`](../.work/vm-e6c-mount-disks-20261127/pnpm-check-final.log) 通过（598 项通过、3 项跳过）；[上游补丁校验](../.work/vm-e6c-mount-disks-20261127/upstream-patches-continued.log)通过。生产 Electron [矩阵回执](../.work/vm-e6c-mount-disks-20261127/matrix-6oiBV6/matrix-result.json)和[截图](../.work/vm-e6c-mount-disks-20261127/matrix-6oiBV6/matrix-windows-x64.png)确认九行均标为 Windows x64 实测通过。

**2026-11-27 · 第 5 步（历史记录）。** LovelyCarve 台账接入 **153／153**（31 `both`、93 `linux`、29 `limited`）。当时 E6-C 九项已接通桌面入口和受控契约，仍待验证提权和驱动成功态。

| 编号 | 桌面入口 | 受控行为 |
| --- | --- | --- |
| LC-011 | 检材分析 → 添加检材 → 物理磁盘枚举 | 须显式确认；仅显示路径、型号、容量、扇区大小和可移动标志。结果不会自动成为检材。CLI 略过打不开的设备；空回包按枚举结果不确定处理。 |
| LC-090～094 | 检材分析 → 案件检材 → 只读挂载与共享 | 打开分区或目录后可申请只读挂载。清单、卸载、共享与取消共享只作用于当前原生会话；敏感操作先确认。释放检材、关闭案件或退出时先尝试卸载（原生先取消关联 SMB）；失败原因写入工作区 `mount-cleanup.jsonl`，过期回包不更新界面。 |
| LC-095～097 | 同面板 → 推荐盘符／列出可用盘符／使用文件夹挂载点 | 选用专用本地目录，在新子树中创建空挂载点；拒绝已登记证据根和工作区／程序／桌面配置目录，含重解析后的路径。创建文件夹不挂载、不共享。 |

- **Vitest：** [定向 31 项全部通过](../.work/windows-lc-e6c-20261127/vitest-e6c.log)，覆盖九项请求和原生回执、u64/u32 十进制无损传输、原生错误码、挂载点边界、会话归属、过期回包、释放／关案／应用退出和清理失败记录。
- **固定 Windows x64 Release CLI：** [差分回执](../.work/windows-lc-e6c-20261127/native-YYCvT2/result.json)核对第 3 步二进制 SHA-256，在非管理员进程下通过挂载列表、盘符推荐／列表、隔离文件夹创建及证据／工作区边界。不存在的目录和未登记共享 ID 分别返回原生 `notFound`；未知 ID 的原生卸载和取消共享返回 `null`（没有执行清理），应用明确拒绝非本会话 ID。固定 `disks list` 会尝试打开 `PhysicalDrive` 句柄取得几何信息，按宿主机零设备打开约束未运行；确认拒绝与传输契约使用无硬件夹具验证。
- **生产 Electron 45.0.0：** [冒烟回执与截图](../.work/windows-lc-e6c-20261127/desktop-3kHiCw/)验证独立 profile、可见入口、二次确认、失败提示、能力矩阵和 960×720 布局，0 `pageErrors`。SMB／卸载按钮以测试夹具显示，确认后由真实应用拒绝未归属 ID；宿主机未执行实际挂载、共享或驱动操作。
- **全量基线：** [`pnpm check`](../.work/windows-lc-e6c-20261127/pnpm-check.log)（含边界检查；582 项测试通过、3 项跳过）与 [`upstream_patches.py`](../.work/windows-lc-e6c-20261127/upstream-patches.log)均通过。本阶段未改动 `third-party/`、固定基线锁、子模块指针或 schema v10。
#### VM-2：普通权限实测完成，驱动和提权闭环受阻

**2026-11-27 · 0／9 项完成本轮全部真机验收，九项保持 `limited`。** [环境预检](../.work/vm-e6c-mount-disks-20261127/preflight.json)：VMware Windows 11 企业版 LTSC x64（10.0.26100），当前进程没有管理员令牌；未注册 Dokan 驱动服务，系统目录未见 `dokan2.dll`／`dokan2.sys`。CLI 同目录有 `dokan2.dll`，不能替代内核驱动。固定 Windows x64 Release CLI 通过 `MAILUO_LC_CLI` 指定，SHA-256 与第 3 步基线一致（`ad766684f403923ab8521fa1d9a12c88d07e6fb97def47d5d227e61256a66e1a`）。续验需在快照 VM 内准备与 `0.3.1+dokan206` 构建基线对应的 [Dokany 2.0.6.1000 x64](https://github.com/dokan-dev/dokany/releases/tag/v2.0.6.1000) 用户态库和驱动，并从管理员令牌启动 CLI 和生产 Electron。

| 编号 | 本轮真机实测 | 待完成 |
| --- | --- | --- |
| LC-011 | 普通令牌下真实 CLI 返回 `[]`；应用与生产 Electron 确认后均明确报告 `DISK_ENUMERATION_INCONCLUSIVE`，未自动新增检材、任务或采集记录。未确认的应用请求被拒绝。原生代码以只读方式打开设备，仅查询几何与描述符，不读盘面或写盘；本轮没有运行全盘扫描。 | 提权后核对路径、型号、容量、扇区大小、可移动标志及桌面成功展示。空回包没有可用于验证真实容量传输的设备行；u64 极值仍由契约测试覆盖。 |
| LC-090 | 未创建实际挂载。 | 对合成镜像创建盘符和 NTFS 文件夹挂载，校验已知文件字节并确认拒绝创建／写入。 |
| LC-091 | 未运行有活动挂载的卸载。 | 盘符彻底消失、NTFS 挂载点恢复为空目录。 |
| LC-092 | 固定 CLI 与应用均返回初始空列表。 | 活动挂载清单与卸载后清单。 |
| LC-093 | 未创建 SMB 共享。 | 核对 `net share`／共享状态及本机 UNC 读一致、拒写。 |
| LC-094 | 未撤销真实 SMB 共享。 | 取消后核对共享定义和 UNC 访问均消失。 |
| LC-095 | CLI 与应用一致推荐 `H:\`。 | 在实际挂载闭环中确认推荐盘符可用。 |
| LC-096 | CLI 与应用一致列出 23 个候选盘符。 | 核对实际挂载占用及卸载释放。 |
| LC-097 | CLI 与应用分别创建了专用 NTFS 空文件夹；应用明确拒绝证据根（`EVIDENCE_WRITE`）和工作区（`MOUNT_WORKSPACE_OVERLAP`）。 | 将受控目录用于真实挂载，验证读取、拒写及卸载后的空目录状态。 |

- **生产 Electron 45.0.0：** 使用独立配置和真实 IPC，完成普通权限枚举的确认、关闭后焦点回归和错误展示，`0 pageErrors`。[确认截图](../.work/vm-e6c-mount-disks-20261127/non-elevated-xj3pLC/01-disks-consent.png) · [结果截图](../.work/vm-e6c-mount-disks-20261127/non-elevated-xj3pLC/02-disks-result.png) · [实测回执](../.work/vm-e6c-mount-disks-20261127/non-elevated-xj3pLC/result.json)。合成 FAT12 源镜像前后 SHA-256 一致（`263927a3735b9fe26de5615298f85384f01f876987931dfa6d969c751ecc3c2e`）；该校验覆盖本轮未挂载的流程。
- **待补生命周期：** 先建立活动挂载和共享，再分别触发释放检材会话、关闭案件、应用退出；核对挂载和共享均消失。若模拟清理失败，核对 `mount-cleanup.jsonl`。本轮没有活动挂载或 SMB 共享，未生成真机清理失败回执；没有执行 WI14。
- **基线：** [`pnpm check`](../.work/vm-e6c-mount-disks-20261127/pnpm-check.log) 通过（598 项通过、3 项跳过）；[`python scripts/upstream_patches.py`](../.work/vm-e6c-mount-disks-20261127/upstream-patches.log) 通过（25 份固定补丁）。未改产品代码、能力矩阵或 schema v10。

**2026-11-27 · 第 4B 步：Windows 核心回归与 Electron 125%／150% 缩放**

Windows x64 共 **33/33 项通过：24 项通过，9 项修复后通过，0 项缺前置样本，0 项失败**。“修复后通过”指同一命令曾记录非零退出码，修正产品、测试或运行环境后通过。使用第 3 步的 [Release CLI](../.work/windows-lc-release-20261127/target/x86_64-pc-windows-msvc/release/lovelycarve-cli.exe)，通过 `MAILUO_LC_CLI` 传入，[实测 SHA-256 与 Electron 版本](../.work/windows-core-regress-20261127/environment.log)分别为 `ad766684f403923ab8521fa1d9a12c88d07e6fb97def47d5d227e61256a66e1a` 和 `45.0.0`。搜索完整性另外使用旧版 0.3.1 二进制作为反例对照；新版仍使用固定 Release。

| 回归组 | 通过（省略 `pnpm test:`） | 修复后通过（省略 `pnpm test:`） |
| --- | --- | --- |
| 输出边界与案件生命周期（3） | — | `output-boundary`、`cases:native`、`cases:desktop` |
| 搜索与身份校验（4） | `search`、`search:identity`、`search:desktop` | `search:completeness` |
| 批量／目录导出与哈希（7） | `batch:desktop`、`directory`、`directory:desktop`、`source-hash`、`logical-hash`、`logical-hash:desktop` | `batch` |
| 加密与备份（7） | `ios`、`ios:desktop`、`bitlocker`、`bitlocker:vhdx` | `ios:races`、`bitlocker:desktop`、`bitlocker:vhdx:desktop` |
| 结构化与富文本预览（6） | `csv:native`、`csv:desktop`、`bcp:native`、`bcp:desktop`、`rich:native` | `rich:desktop` |
| 报告、证据包、交付摘要（6） | `report`、`report:desktop`、`bundle`、`bundle:desktop`、`delivery`、`delivery:desktop` | — |

[逐项终态与通过日志](../.work/windows-core-regress-20261127/outcomes.tsv) · [命令、尝试及退出码（NA 表示中断且未取得退出码）](../.work/windows-core-regress-20261127/results.tsv) · [隔离复验入口](../.work/windows-core-regress-20261127/run.ps1)。使用新建或已确认的合成夹具，VHDX 差分用现有 `libvhdi` Python 库；不依赖 `mkfs.ext4`，无 Realm／Media 外部夹具缺口。报告在 `MAILUO_REPORT_SYNTHETIC_ONLY=1` 下运行，未读取历史现场回执。未运行任何 `*:live`、宿主磁盘扫描、现场采集或处置；默认 Debug 探测、`baseline.lock.json`、子模块指针和 schema v10 保持本轮开始时的状态。

**125%／150% 缩放。** Electron 实际分别带 `--force-device-scale-factor=1.25`／`1.5` 启动，实测 DPR 与参数一致，网页缩放均为 100%。每档尺寸实测暗、亮主题，合计 8 种设置、40 份截图与测量：原生检材浏览／检视器、展开停靠栏并检索和定位、案件概览、能力矩阵及滚动至筛选结果。各测点 `pageErrors=0`，测量区域均满足 `scrollWidth <= clientWidth`；样本正文首尾、检材操作、目录工具、检索框及命中操作、概览操作和矩阵筛选均实测未裁切。概览与矩阵保留正常纵向滚动。

| 缩放 | 设定外窗（DIP） | 实测 CSS 视口 | 截图（物理像素） | 主区／检视器正文高度（CSS px） | 停靠栏展开后正文／停靠栏高度（CSS px） |
| --- | --- | --- | --- | ---: | ---: |
| 125% | 1440×900 | 1427×838 | 1784×1048 | 774／604 | 337／263 |
| 125% | 1280×800 | 1267×738 | 1584×923 | 674／504 | 237／263 |
| 150% | 1440×900 | 1429×843 | 2144×1265 | 779／609 | 343／263 |
| 150% | 1280×800 | 1269×743 | 1904×1115 | 679／509 | 243／263 |

两种主题上述高度相同。窗框的 Win32 像素取整使实际外窗与设定最多相差 2 DIP。正文高度为检视器正文区域的 `clientHeight`；合成正文完整放入，两种停靠栏状态均无纵向裁切。[原始 JSON](../.work/windows-core-regress-20261127/dpi-scaling/attempt-5/measurements.json) · [150% 亮色工作台](../.work/windows-core-regress-20261127/dpi-scaling/attempt-5/1.5-1280x800-light-workbench.png) · [125% 暗色停靠栏](../.work/windows-core-regress-20261127/dpi-scaling/attempt-5/1.25-1280x800-dark-dock-search.png) · [150% 能力筛选](../.work/windows-core-regress-20261127/dpi-scaling/attempt-5/1.5-1280x800-light-matrix-filter.png)。

**修复与复验范围：**

- `packages/adapters/src/native-evidence.ts`：Windows 原生文件任务对达到 Win32 路径上限的目标仅在 CLI 边界使用扩展路径；保持父目录身份、禁止覆盖的发布语义及界面／清单中的普通路径，Linux 不改。[`verify-batch-files.ts` 回归](../.work/windows-core-regress-20261127/batch.attempt-2.log)实际发布了 372 个 UTF-16 单元的路径，并独立核对字节和 SHA-256；[修复前 280 个单元的路径发布失败](../.work/windows-core-regress-20261127/batch.attempt-1.log)。
- `scripts/synthetic-ios.ts`、`scripts/synthetic-bitlocker.py`、`scripts/synthetic-bitlocker-vhdx.py`、`scripts/smoke-bitlocker-desktop.ts`：延长 Windows 快速 Release 上合成解锁的可取消窗口（iOS 调整合成派生迭代数；BitLocker 桌面专用样本增加备用保护器，不改各保护器的固定 KDF），保留原生取消终态断言，并核对当前界面显示的精确检索卷编号。`scripts/smoke-rich-preview.ts` 从固定 150 ms 采样改成限时等待实际 WAV 播放时钟前进；仍断言时长、播放进度、无媒体错误。
- `scripts/verify-report-browser.ts` 增加纯合成入口，仍检查分类计数、末行回读、5 个错误／2 个日志缺口、原始字节和重启留存。`scripts/smoke-windows-dpi.ts` 新增可重跑的整套 DPI 实测；本轮不需要修改界面样式。
- `scripts/verify-{output-boundary,search,search-identity,search-completeness,ios-unlock,ios-unlock-races,bitlocker,bitlocker-vhdx,logical-hash}.ts` 中直接启动的新版 CLI 均接受 `MAILUO_LC_CLI`，保留未传入时的原探测路径。`scripts/smoke-{search-desktop,batch-desktop,directory-desktop,logical-hash-desktop,ios-desktop,bitlocker-desktop,csv,bcp,rich-preview,report-desktop,bundle-desktop,delivery-desktop}.ts` 显式设置隔离 Electron profile。复验入口补齐暂存目录配置与基线文件、清除空环境覆盖，并为搜索完整性的旧版 SQLite 对照缩短夹具根；保留 250001 条样本和全部断言。

**最终检查：**

- [`pnpm check`](../.work/windows-core-regress-20261127/check.attempt-2.log)：模块边界、类型、67 个测试文件（555 通过，3 个既有跳过）及生产构建均通过。
- [`python scripts/upstream_patches.py`](../.work/windows-core-regress-20261127/upstream.attempt-1.log)：固定上游与锁定补丁核验通过。

**2026-11-27 · 第 4A 步：E1–E5 与 LC08–LC20 Windows 复验**

在 Windows x64 本机尝试全部 18 项：**6 项修复后通过，12 项缺外部夹具依赖**。通过 `MAILUO_LC_CLI` 指定第 3 步的 [Windows x64 Release CLI](../.work/windows-lc-release-20261127/target/x86_64-pc-windows-msvc/release/lovelycarve-cli.exe)，实测 SHA-256 为 `ad766684f403923ab8521fa1d9a12c88d07e6fb97def47d5d227e61256a66e1a`；桌面使用生产构建和 [Electron 45.0.0](../.work/windows-lc-e1-e5-20261127/electron-version.log)。工作区、原生登记簿、合成检材及桌面 profile 隔离；未访问用户现有证据、扫描宿主机磁盘或运行现场采集／处置。默认 Debug 探测、固定上游／子模块指针和 schema v10 未改。

| 组别 | Windows 原生差分 | 生产 Electron 45.0.0 冒烟 | 范围或阻塞 |
| --- | --- | --- | --- |
| LC10 结构化预览 | [修复后通过](../.work/windows-lc-e1-e5-20261127/lc10-structured-native.attempt-2.log) | [修复后通过](../.work/windows-lc-e1-e5-20261127/lc10-structured-desktop.attempt-5.log) | 6 类预览、ZIP 成员原生差分及桌面交互 |
| LC20 显示时区 | [修复后通过](../.work/windows-lc-e1-e5-20261127/lc20-timezones-native.attempt-2.log) | [修复后通过](../.work/windows-lc-e1-e5-20261127/lc20-timezones-desktop.attempt-2.log) | TZif、夏令时、显示精度、偏好重开与迟到回包 |
| E1（LC11／LC13／LC14） | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc11-lc13-lc14-native.attempt-1.log) | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc11-lc13-lc14-desktop.attempt-1.log) | `mkfs.ext4` |
| E2（LC08／LC12 浏览与时间线） | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc08-lc12-e2-native.attempt-2.log) | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc08-lc12-e2-desktop.attempt-2.log) | `mkfs.ext4` |
| E3（LC08／LC14 案件事实与卷索引） | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc08-lc14-e3-native.attempt-1.log) | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc08-lc14-e3-desktop.attempt-1.log) | `mkfs.ext4` |
| E4（检材检视） | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc-inspect-e4-native.attempt-2.log) | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc-inspect-e4-desktop.attempt-2.log) | `mkfs.ext4`；GBK 夹具已改用 Windows Python 生成 |
| E5（RAID 与加密视图） | [修复后通过](../.work/windows-lc-e1-e5-20261127/lc-raid-crypto-e5-native.attempt-2.log) | [修复后通过](../.work/windows-lc-e1-e5-20261127/lc-raid-crypto-e5-desktop.attempt-2.log) | RAID、加密／快照派生视图；桌面验证 BitLocker 明文导出 |
| LC08／LC12 文件系统取证（ADS／ext4 jbd2） | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc08-lc12-fs-forensics-native.attempt-3.log) | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc08-lc12-fs-forensics-desktop.attempt-3.log) | 先缺 `mkfs.ext4`；jbd2 造样还需 `debugfs`，本机同样缺失 |
| LC16／LC17 插件与分析 | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc16-lc17-plugins-native.attempt-2.log) | [缺外部夹具依赖](../.work/windows-lc-e1-e5-20261127/lc16-lc17-plugins-desktop.attempt-2.log) | `mkfs.ext4`；已生成 Windows 插件宿主、DLL 和合成包，未运行插件工作流 |

- **修复文件：** `apps/desktop/src/features/ZipPreview.vue` 收紧 ZIP 成员表的单元格内边距、允许大小表头换行，保持数值不折行；Windows 默认检视器宽度原断言不变，[原失败](../.work/windows-lc-e1-e5-20261127/lc10-structured-desktop.attempt-4.log)和[修复后截图](../.work/windows-lc-e1-e5-20261127/receipts/lc10-desktop/zip-list.png)均保留。四个 `smoke-*-desktop.ts`（LC10、LC20、文件系统取证、LC16／LC17）补齐独立 profile 或显式禁用开发页。
- **夹具文件：** `scripts/fixture-python.ts` 统一选择 Windows `python`／Linux `python3`，支持 `MAILUO_FIXTURE_PYTHON`；接入 LC10、LC20、E2、E4、E5、文件系统取证和 LC16／LC17 的生成器。LC20 用 Windows Python `tzdata` 复制实际 TZif，并按 NTFS 的 100 ns 精度断言；Linux 保留系统 TZif 与原纳秒值。E4 的 Windows GBK 夹具由 Python 编码。E2、文件系统取证和 LC16／LC17 的生成器在 Windows 查找本机造样命令，保留 Linux 路径；LC16／LC17 按平台选择插件宿主及库文件名。
- **缺依赖的范围：** 六组均在生成完整夹具前停止，未跳过断言，未把已生成的 NTFS 子样本或插件包计为通过。现有合成样本不覆盖这些脚本要求的完整夹具；[本机环境探测](../.work/windows-lc-e1-e5-20261127/environment.log)未找到 `mkfs.ext4` 或 `debugfs`，[也未装 WSL](../.work/windows-lc-e1-e5-20261127/wsl-list.log)。备齐 e2fsprogs 造样工具后，只重跑这六组的原生和桌面两项；E5 已用 Python `cryptography` 造样，不依赖 `mdadm` 或 `cryptsetup`。
- **最终检查：** [`pnpm check`](../.work/windows-lc-e1-e5-20261127/pnpm-check.log)通过（67 个测试文件、555 项通过、3 项既有跳过，生产构建通过）；[`python scripts/upstream_patches.py`](../.work/windows-lc-e1-e5-20261127/upstream-patches.log)通过（两处固定提交、22 份锁定补丁）。[全部尝试和退出码](../.work/windows-lc-e1-e5-20261127/suite-results.tsv) · [通过项 JSON 回执及桌面截图](../.work/windows-lc-e1-e5-20261127/receipts/) · [复验入口](../.work/windows-lc-e1-e5-20261127/run-suites.ps1)。

**2026-11-27 · 第 3 步：LovelyCarve Windows x64 Release 与首批 Windows 复验**

- **构建与选用：** Rust 1.99.1 / MSVC x64 按上游 `just build-cli` 配方。原 [17 补丁产物与身份记录](../.work/windows-lc-release-20261127/baseline-17-identity.json)保留；工作区隔离修复后的 [Release CLI](../.work/windows-lc-release-20261127/target/x86_64-pc-windows-msvc/release/lovelycarve-cli.exe) 为 48,694,272 字节、PE x64、`--version` 为 `1.2.0`，SHA-256 `ad766684f403923ab8521fa1d9a12c88d07e6fb97def47d5d227e61256a66e1a`。两版均为 181 条命令（174 上游＋7 本地），`qrcode / ocr / ocrCuda` 均为 `false`。[产物与 DLL 核验](../.work/windows-lc-release-20261127/scoped-release-identity.json) · [应用通过 MAILUO_LC_CLI 实际选用](../.work/windows-lc-release-20261127/cli-resolution.log)；默认 Debug 探测路径未改。
- **Windows 隔离修复：** Windows 的 Known Folder API 不读取 `XDG_DATA_HOME`，旧 CLI 的案件登记簿不在该工作区内。保留原 17 份补丁并追加 [CLI 数据目录补丁](../third-party/patches/lovelycarve-windows-cli-data-home.patch)；应用为会话和探针传入工作区目录，不向缺少隔离能力的旧 Windows CLI 发送登记簿命令。Linux 保留 `XDG_DATA_HOME`；固定提交、Cargo.lock、子模块指针及工作区 schema v10 不变。原 17 补丁产物只做不启动后端的版本和命令探测；下表使用修复后的 Release。

| 范围 | Windows 原生差分 | 生产 Electron 45.0.0 |
| --- | --- | --- |
| 核心链路 | [通过](../.work/windows-lc-release-20261127/core-native.log)：真实握手、目录枚举、字节范围回读 | [通过](../.work/windows-lc-release-20261127/core-desktop.log)：原生打开、预览、哈希、导出与重开，0 个渲染错误 |
| E6-A | [通过](../.work/windows-lc-release-20261127/e6a-native.log)：案件登记、会话与路径边界；无桌面调用时 LC-137 返回 `REVEAL_UNSUPPORTED` | [通过](../.work/windows-lc-release-20261127/e6a-desktop.log)：登记、取消、确认移除与迟到回包；LC-137 提交定位后，独立核验 [Explorer 窗口](../.work/windows-lc-release-20261127/lc137-explorer.log)实际打开合成工作区 |
| E6-B | [通过](../.work/windows-lc-release-20261127/e6b-native.log)：4 GiB 以上字节偏移、EWF 故障拒绝、844 字节 WAV 媒体租约；首轮仅脚本断言误用 POSIX 分隔符，[原失败日志](../.work/windows-lc-release-20261127/e6b-native.attempt-1.log)保留 | [通过](../.work/windows-lc-release-20261127/e6b-desktop.log)：范围读取、租约释放、迟到回包及 QR/OCR 禁用错误；未测启用态 |
| U6 P1 · SQLite | [通过](../.work/windows-lc-release-20261127/sqlite-native.log)：WAL 125 行、精确整数、源文件未变 | [通过](../.work/windows-lc-release-20261127/sqlite-desktop.log)：普通／非 SQLite 与 SQLCipher 错误区分、分页、密钥重试 |
| U6 P1 · 检索 | — | [通过](../.work/windows-lc-release-20261127/ui-u6.log)：保留目录、选中项、两项勾选和 `+05:45`；定位及迟到回包行为通过 |

- **基线与下一批：** [构建前](../.work/windows-lc-release-20261127/upstream-before.log) 21 份补丁（LC 17）通过；修复后 [upstream_patches.py](../.work/windows-lc-release-20261127/upstream-patches.log)和[干净 CRLF 重放](../.work/windows-lc-release-20261127/patch-replay.log)通过，共 22 份补丁／90 个不同文件。[pnpm check](../.work/windows-lc-release-20261127/pnpm-check.log)通过：67 个测试文件、555 通过、3 跳过，生产构建通过。本轮全用隔离合成样本，不扫描宿主机磁盘或执行现场采集／处置。下一批复验 E1–E5、U1–U5 和剩余 9 项 Windows 专属能力；物理磁盘、挂载和 SMB 另用授权的隔离样本及权限环境。

**2026-11-27 · WI W1 / 2B：Win32 路径预检与真实 Windows 机制验证**

- **实现与打包：** `WinInspectWorker` 在 Windows 默认通过固定的 3 KiB x64 Console 辅助程序调用 `GetFileAttributesW`，按根及相对组件逐级拒绝重解析点或属性读取失败，统一报 `WI_WORKER_PATH`。使用 UTF-16LE 扩展路径、无 shell；保留非 Windows 校验、测试覆盖钩子和现有日志分页行为。[构建、路径和 SHA-256 锁](acceptance/WI-W1-WORKER-PROTOCOL.md#windows-x64-属性辅助程序) · [重建](../.work/wi-w1-2b/helper-build.log) · [PE 导入](../.work/wi-w1-2b/helper-pe.log)。Windows x64 构建验证后把辅助程序放进 `dist/native/win32-x64/`。[Electron 45.0.0 普通包布局实测](../.work/wi-w1-2b/electron45.log)通过：从独立工作目录启动，中文路径通过，Junction 和被改动的辅助程序分别因属性和摘要被拒绝。
- **Windows 机制实测：** [IPC 日志](../.work/wi-w1-2b/worker-ipc.log)中 84 项全通过，含 9 项 Windows x64 实测。根、中间 Junction 及经 Junction 的报告／诊断／附件按 `WI_WORKER_PATH` 拒绝；适配器用例确认零导入。中文加空格及超过 260 个 UTF-16 单元的路径通过；缺失路径属性失败。2A 固定 Worker 真实 `--describe` 返回 Wire 1.0.0、10 个阶段、无处置能力；错摘要在启动前拒绝。真实 `taskkill /T /F` 终止受控父子进程并取消、零导入；竞态用例先观察测试进程退出，再用无效 PID 取得系统真实退出码 128，避免误杀被复用的 PID。
- **回归：** [`pnpm check`](../.work/wi-w1-2b/pnpm-check.log)通过模块边界、类型、67 个测试文件（553 通过、4 个既有平台跳过）及生产构建；[`python scripts/upstream_patches.py`](../.work/wi-w1-2b/upstream-patches.log)通过，固定上游、21 份补丁和 89 个文件不变。
- **默认与切换条件：** 默认仍是 `WindowsCollector`（`LovelyWinInspect.exe --json`），契约及 schema v10 不变。宿主机未执行真实采集、全盘扫描或处置。切换前须授权隔离 Windows x64 场景，复验真实 `collect` 对旧 `--json` 的输出差异、权限／空源、标准流、原子发布、报告和附件导入、回滚入口，并在最终交付包中验证路径及完整性；如采用 ASAR，须验证解包布局。

**2026-11-27 · WI W1 / 2A：独立 Windows x64 Console Worker**

- **锁定补丁：** [`wininspect-console-worker.patch`](../third-party/patches/wininspect-console-worker.patch)，SHA-256 `7f0ef4b6c696c6e496cc59da986c3e4125d63f20cf6c355291c2099c836367bc`。固定提交 `525087c48a96967705936ed2de3c736385e69931`、Cargo.lock 和既有补丁不变；默认 `gui` 仍构建 `LovelyWinInspect`，主应用仍使用原锁定的 `LovelyWinInspect.exe --json`。
- **Release：** 用 Rust/MSVC 1.99.1，`cargo build --release --locked --no-default-features --bin LovelyWinInspectWorker`。构建产物 [`LovelyWinInspectWorker.exe`](../.work/wi-w1-2a/target/release/LovelyWinInspectWorker.exe)，SHA-256 `ff7f0fb612423f9c2bf8a6d360c8ee6116f434b4736052cefb03b44d9b43bb84`。[PE](../.work/wi-w1-2a/worker-pe.log) 为 x64、Windows CUI（3），导入表无 DXGI/D3D11/DComp/DWrite，[依赖图](../.work/wi-w1-2a/worker-cargo-tree.log) 无 GPUI。原默认 GUI [单独构建](../.work/wi-w1-2a/legacy-build.log) 通过，PE 仍为 Windows GUI（2）并保留资源节，未覆盖默认采集器。
- **协议与数据：** 真实 [`--describe`](../.work/wi-w1-2a/worker-describe.json) 退出 0，单行严格 UTF-8，由 TypeScript schema 验证：Wire 1.0.0、`win32`、10 个阶段、`responseActions: false`。8 项非法参数均退出 2、stdout 无输出；两端合法天数在缺失运行目录时都在采集前退出 1，发布合法的 `started → failed`。[握手及退出记录](../.work/wi-w1-2a/worker-handshake.log)
- **Rust 单测：** [Worker](../.work/wi-w1-2a/worker-test.log) 8 通过，含 4 项新增协议、参数、诊断和原子发布用例；[旧 GUI／CLI](../.work/wi-w1-2a/legacy-test.log) 29 通过、5 项过滤（DXGI 探测、本机模块枚举和处置相关）。既有 PE 解析单测仅读取本机系统 DLL 字节；Worker 协议单测只使用合成输入。
- **采集边界：** 结果写入 `runDir/worker-output`，JSON 报告沿用 `ScanReport`，诊断与报告同目录同步后原子发布，附件复用报告字节、HTML、CSV 和显式请求的 EVTX。事件查询诊断保留缺通道、权限、迭代、解析及达到上限等观测；旧接口不能逐源证明的结果保留为 `unsupported` / `partial`，不将空数组冒充正常。Worker 不调用会在运行目录之外写日志的 `secedit`，不复制旧处置日志或现场文本／任务 XML；逐源补齐与现场附件扩展分别留在 W2/W3。未启动现场采集、全盘扫描或处置。
- **回归与后续：** [上游只读核验](../.work/wi-w1-2a/upstream-patches.log)和[干净 CRLF 基线逐阶段回放](../.work/wi-w1-2a/patch-replay.log)均通过（21 份补丁、89 个文件）；Windows [`pnpm check`](../.work/wi-w1-2a/pnpm-check.log)完整通过（67 个测试文件，544 项通过、4 项既有平台跳过）。2B 在隔离 Windows 接入 Node 侧 `GetFileAttributesW`，核验真实重解析点、标准流、进程树取消、生产打包与适配器导入，再决定是否切换默认采集器。真实来源及权限矩阵另行验收。

**2026-11-27 · Windows x64 自有代码检查恢复通过**

- **链接拒绝：** 新增 `tests/fixtures/file-link.ts`，先创建真实文件符号链接，仅在 Windows 返回 `EPERM` 时改用真实目录 junction；不跳过用例。`tests/native-media-optional-e6b.test.ts` 验证拒绝媒体副本并保留目标字节；`tests/wininspect-worker-ipc.test.ts` 与 `tests/fixtures/wininspect-worker-peer.mjs` 验证报告和诊断终态有效但链接引用拒绝且零导入，日志替换拒绝且分页不调用 `checkReparsePoints`。本次使用 junction；支持文件符号链接的环境继续覆盖原有用例。生产路径校验未改，Win32 属性钩子仍待接入。
- **退出语义：** 合成 peer 自发 `SIGTERM` 在 Windows 记录退出码 1、无 signal，没有终态时报 `WI_WORKER_PROTOCOL`；POSIX 收到实际信号仍要求 `WI_WORKER_EXIT`。两种断言均禁止导入，原有非零退出且带有效终态的规则未改。未在 Linux 重跑。
- **Windows 实测：** [`pnpm check`](../.work/windows-test-fix-20261127-114332/pnpm-check.log) 完整通过：模块边界、类型、67 个测试文件（544 通过、0 失败、4 个既有平台跳过）及生产构建。[`upstream_patches.py`](../.work/windows-test-fix-20261127-114332/upstream-patches.log) 通过，两处固定提交与 20 份补丁、77 个文件保持不变。

**2026-11-27 · Windows x64 本机基线对齐（`8d4562c`）**

- LovelyCarve 从已核对的 11 份旧补丁还原到固定提交，再按锁定顺序应用 17 份补丁；LovelyWinInspect 保持原 3 份补丁。`scripts/upstream_patches.py` 只读核验通过：两处固定提交、20 份补丁及 77 个不同文件的最终 LF SHA-256 匹配。
- [`pnpm check`](../.work/windows-baseline-20261127-113427/pnpm-check.log) 的模块边界及类型检查通过；67 个测试文件中 65 个通过、2 个失败，548 项中 539 通过、5 失败、4 跳过。此前在 Linux 跳过的 4 项 Windows 采集器夹具测试均通过。失败涉及 4 项文件符号链接夹具（本机创建返回 `EPERM`，其中 2 项子进程协议未完成）及 1 项 Worker 崩溃夹具（Windows 上 Node 自发 `SIGTERM` 表现为退出码 1、无 signal，实际报 `WI_WORKER_PROTOCOL`，断言期望 `WI_WORKER_EXIT`）。主命令未进入构建阶段；[单独执行 `pnpm build`](../.work/windows-baseline-20261127-113427/pnpm-build.log) 通过。
- 默认路径仅有旧 LovelyCarve Debug CLI，未找到匹配 17 份补丁的 Windows Release CLI；后续用固定上游的 `just build-cli` 构建 Release。`scripts/build-native-windows.ps1` 只构建并探测 Debug CLI。现有 LovelyWinInspect Release 可执行文件未改动，不因这 6 份 LovelyCarve 补丁要求重建。未运行原生编译、全盘扫描、现场采集或处置。

**2026-11-27 · WI W1（Linux 前置部分）：Console Worker 协议与 P1～P3 审查收口**

- **路径与停止：** 移除 PowerShell 重解析点检查。目录和产物保留逐级 `lstat`、`realpath` 边界与回读身份核验，并可注入 `checkReparsePoints`；日志分页不调用该钩子，非 Windows 拒绝跟随链接。取消时仅豁免已观察到子进程退出的 `taskkill` 128 竞态；无法确认停止报 `WI_WORKER_STOP`、任务失败且零导入。无 PID 的启动错误不等待可能缺失的 `close`。
- **协议与导入：** [Wire Spec 1.0.0](acceptance/WI-W1-WORKER-PROTOCOL.md) 的 `--describe` 探测要求声明可采集且至少一个阶段；stdout 单次严格 UTF-8 解码，原始标准流仍分别保存。只有 `complete` / `partial` 的可信报告可导入；`failed` 报 `WI_WORKER_FAILED`，保留非零退出码，不读取报告、旁车或附件引用。
- **Linux 实测：** 100 项 W1 契约／合成 IPC 回归通过（新增 14 项），既有旧采集兼容回归通过。[pnpm check](../.work/wi-w1-linux-review-naxPYB/check.log) 通过（67 个测试文件，544 项通过、4 项 Windows 专属测试跳过）；[固定上游与锁定补丁](../.work/wi-w1-linux-review-naxPYB/upstream-patches.log)只读核验通过。默认仍为 `WindowsCollector`（`LovelyWinInspect.exe --json`），固定基线与 schema v10 不变。
- **Windows W1 待收口：** 拆分 Cargo features，编译不链接 GPUI 的独立 Windows x64 console Release 并锁定 SHA-256；为 `checkReparsePoints` 接入非 PowerShell 的 Win32 `GetFileAttributesW`，并在隔离 Windows x64 复验非符号链接重解析点、真实 `--describe`、标准流、自有进程树关闭及生产打包行为。本轮未运行真实本机采集、处置或全盘扫描。

**2026-11-26 · 阶段 E6-B：范围读取、原生媒体租约与可选识别**

| 编号 | 桌面入口与实现 | 平台档 |
| --- | --- | --- |
| LC-050 | 文件检视器 → 字节与字符串 → 范围读取；`files.preview → files read`，u64 十进制偏移、每次至多 64 KiB，可直接跳转或读下一段。固定目录确认为 [`fs_read_large` 的替代入口](acceptance/LC-SUPERSEDED-0.10.0.md)。 | linux |
| LC-051／052 | 文件检视器 → 预览 → 媒体与识别 → 原生媒体临时文件；显示路径、租约 ID 和字节数，可手动释放。切文件／检材（包括迟到的创建回包）、关案、释放会话、退出均清理。固定 CLI 只撤销引用；应用最后一次释放即删除副本，重复或未知租约明确报错，不关闭健康会话。与「原类型」独立持有，在关闭案件或释放检材时一起清理。 | linux |
| LC-111／112 | 文件检视器 → 预览 → 媒体与识别 → 二维码识别／文字识别（OCR）；显式触发，保留原生错误码和启用指引。「关于」与检视器均显示实际 CLI 特性状态。 | limited |

- **原生差分：** [合成样本及回执](../.work/lc-e6b-native-I3ABHG/result.json)。在偏移 `4294967431` 读取与已知字节一致；跨 EOF 的 64 KiB 请求返回 26 字节，恰好 EOF 返回 0 字节。损坏的合成 EWF 和直接 CLI 均返回 `readFaultsDetected`，不发布补零字节。844 字节 WAV 副本与源文件、直接 CLI 逐字节及 SHA-256 一致；验证共享副本最后一次释放删除、会话／案件／应用退出清理。合成源 SHA-256 前后一致。
- **可选构建：** 默认固定 Linux CLI 报告 `qrcode=false`、`ocr=false`、`ocrCuda=false`。二维码和 OCR 均实测原生 `internal` 错误与指引，未返回命中列表。二维码完整构建缺系统 OpenCV contrib（`wechat_qrcode`）；Python 合成夹具依赖不等于 C++ 构建依赖。OCR CPU 管线无需 OpenCV，固定 PP-OCRv6 检测／识别模型及词典均在库；[隔离离线构建](../.work/lc-e6b-ocr-cli/build.log)先被未缓存的锁定依赖 `ab_glyph 0.2.32` 阻塞。未覆盖启用态真实识别；依赖就绪后，用 `MAILUO_LC_CLI=<隔离构建的 CLI> MAILUO_FIXTURE_PYTHON=<带 OpenCV 的夹具 Python> node --import tsx scripts/verify-lc-media-optional-e6b.ts --optional-build` 单列运行。
- **生产桌面与回归：** [WSLg Electron 45 截图与结果](../.work/lc-e6b-desktop-9mjdlK/)验证有界续读、租约准备／释放、显式识别、切文件／释放会话丢弃迟到回包，0 `pageErrors`，源 SHA-256 前后一致。[`pnpm check` 日志](../.work/lc-e6b-regress-jkh64W/check.log)通过（65 个测试文件，443 项通过，4 项跳过）；[`smoke-rich-preview`、`smoke-media-archive`、`smoke-ui-u4`、`smoke-desktop`](../.work/lc-e6b-regress-jkh64W/smokes.tsv)全部通过。Windows x64 Release CLI／生产桌面待复验。
- **阶段结束时的台账：** E6-B 完成后为 144／153 项（含替代流程）；其余 9 项见 E6-C。

**2026-11-26 · 阶段 E6-A：原生案件登记簿、会话检材与受控路径**

- **案件概览 → 原生会话检材与原生案件台账：** LC-007（活动会话镜像，与工作区检材清单分开）、LC-142／143／146（原生案件枚举、移除、改名）、LC-149／150（原生检材台账、源缺失与移除）。两种移除均需二次确认，清理的是原生台账及派生文件，保留原始检材及工作区登记。原生案件锁定时拒写；切检材或释放会话后不应用旧回包。
- **能力矩阵与引擎状态 → 受控工作区路径：** LC-136 只读查询工作区相对路径；LC-137 仅接受受控工作区根。Linux 固定 CLI 只确认启动 `xdg-open`，应用返回 `REVEAL_UNSUPPORTED`，不尝试打开桌面。LC-150 因固定 CLI 的检材解析限制只允许移除已加载项。两项记为 `limited`；其余六项为 `linux`。
- **验证：** [固定 Linux CLI 与应用差分](../.work/lc-e6a-native-L9yjnd/result.json)涵盖 8 项，含未开案、锁定、未确认、失联、路径越界及文件管理器不可用边界。[WSLg 生产 Electron 45.0.0 冒烟与截图](../.work/lc-e6a-desktop-6DVWJu/)验证取消确认零写入、确认后回读、切换／释放丢弃迟到回包，0 `pageErrors`。两套验收的合成源镜像 SHA-256 前后一致。
- **回归与边界：** [`pnpm check`](../.work/lc-e6a-regress-28iekC/check.log)通过（64 个测试文件、433 项通过、4 项跳过）；`smoke-case-lifecycle`、`smoke-desktop` 与 [`smoke-ui-u2`](../.work/ui-u2-desktop-p0H2hr/)均在 WSLg 通过（U2：20 个渲染状态，0 `pageErrors`，12 条层级提示），回执见 [定向回归目录](../.work/lc-e6a-regress-28iekC/)。Windows x64 Release CLI、原生登记簿隔离、生产 Electron 与 Explorer 定位待复验；固定基线及工作区 schema v10 不变。

**2026-11-26 · WI01～WI14 固定源码盘点（规划）**

- [盘点与实施计划](acceptance/WI-INVENTORY-0.10.0.md) · [机器清单](generated/wi-inventory-0.10.0.json)：**401 个可独立验收子项**，inventoried 0、mapped 40、implemented 36、verified 48、blocked 275、excluded-with-reason 2。48 项仅指 47 个合成事件投影与 1 个历史独立 Windows EVTX 候选场景，不是当前生产 Windows 验收；旧函数/回调索引不计数。
- **关键缺口：** 固定采集器的 `--json` 仍由 GPUI 可执行文件承载，stdout 是阶段文本，逐源错误／截断不完整；模块与本机文件预览是按需入口，处置不经过生产应用。建议 W1 独立 console worker → W2 逐源读取 → W3 研判和导出 → W4 单独授权处置。阻塞条件：Windows x64 构建与多权限测试环境、可复位处置 VM、代表性的 EVTX/XML 与策略/文件夹具。
- **验收校验：** 独立清单不进入当前发布门禁。改动前后 `pnpm test:acceptance` 同为 26 项中 4 项失败；`pnpm acceptance:check` 同为退出 1，原因包括已有 baseline.lock 登记漂移、历史回执缺失及若干证据摘要不符。[对比日志](../.work/wi-inventory-N2H4Gj/)；未改登记、政策锁、业务代码或子模块，未运行采集或处置。

**2026-11-26 · 阶段 U6 P1（U6-01／02）：保留检索现场，区分 SQLite 失败**

- **U6-02 · SQLite：** 复评的 `sample.sqlite` 是 24 字节纯文本。固定 CLI 将部分架构探测失败归为 `SQLITE_LOCKED`，适配器与界面原先直接透传。现在适配器区分密钥、格式不明、其他读取失败；仅在已声明 SQLCipher 或实际提供密钥、且诊断吻合时提示密钥。底层码和消息可从「技术详情」查看。契约增补可选 `formatHint`、`sqliteFailure`，既有请求与响应继续兼容。
- **U6-01 · 检索：** `SearchPanel` 的 `prepared` 事件调用 `searchPrepared()`，清空目录、分页、批量勾选及时区，再由 `load()` 清掉当前选中和预览；旧「定位」只换检视器，勾选框还拦截了 Ctrl+K。现在搜索不重置浏览，提交前显示检材和卷范围。「查看命中」仅更新检视器并标明来源；「在目录中定位」核对原生祖先链和当前目录清单，再对齐面包屑、选中行和检视器。切卷、切源、释放会话后不应用旧回包；沿用十进制字符串传输大小和偏移。
- **验证：** [`pnpm check`](../.work/ui-u6-p1-GCoez2/check.log)通过（63 个测试文件、426 项通过、4 项跳过）；[`test:sqlite:native`](../.work/ui-u6-p1-GCoez2/sqlite-native.log)、[`test:sqlite:desktop`](../.work/ui-u6-p1-GCoez2/sqlite-desktop.log)、SQLite 恢复原生／桌面回归及[新增 U6 冒烟](../.work/ui-u6-p1-GCoez2/smoke-ui-u6.json)通过。[9 项既有生产桌面冒烟](../.work/ui-u6-p1-GCoez2/verified-status.tsv)全部通过：搜索、搜索批量、批量、U1～U4、检材右键菜单和基础桌面。新增冒烟分别核对 SQLite 9 个、检索 4 个源文件 SHA-256 前后一致，均为 0 `pageErrors`。
- **边界：** 使用隔离合成检材、Linux WSLg 生产 Electron 45.0.0 和固定 Linux CLI；Windows x64 生产桌面／Release CLI 和实际系统缩放待复验。跨卷、换源视图和释放后的迟到状态为单测覆盖；生产桌面复验的是切检材。U6-03～05 按决定延后至竞赛演示版前统一冲刺；本轮不做评分复评。固定基线和工作区 schema v10 不变。

**2026-11-26 · U5 收官复评：24 / 40，未达 33 / 40**

- **趋势 24 → 25 → 24。** A 盲评按历史 10 维 rubric 得 24 分；B 用三视口、双主题实测 213 个状态，不另计分；插件卸载的六个组合未覆盖。旧版窄窗检视器挤压未复现，本次已测正文均 ≥380 px；未发现 P0。
- **P1：** 检索后浏览位置会被重置，命中「定位」只改检视器而未同步文件表；非 SQLite 文件的校验失败被呈现为「已加密」。任务中心的终态可读性、对比度、首次登记和空态纳入 [U6 验收条目](PLAN-UI-REFINEMENT-0.10.0.md#阶段-u6保持调查上下文明确失败与下一步)，本轮未改业务代码。
- **证据：** [复评快照](../.impeccable/critique/2026-11-26T11-20-16Z__apps-desktop.md) · [盲评走查](../.work/ui-u5-critique-BdqO4l/a/existing-fixture/) · [渲染覆盖矩阵](../.work/ui-u5-critique-BdqO4l/b/assessment-b.json)。原始 CDP JSON 和图像均在 `.work/ui-u5-critique-BdqO4l/`。仅在 Linux WSLg 测试生产 Electron 45 和固定 Linux CLI；Windows x64 生产桌面、Release CLI 与 125%／150% 实际系统缩放仍待复验。

**2026-11-26 · UI 精修 U2～U5 分阶段提交**

- 阶段提交（U2、U3、U4、U5 第一批、U5 第二批）：`363e224`、`342c12f`、`797322f`、`538ca02`、`9872cb6`。
- 提交前 `pnpm check` 通过：61 个测试文件，413 项通过、4 项跳过；本轮未重跑桌面冒烟或大样本测试。
- `scripts/upstream_patches.py` 只读核验通过：两个子模块均在固定提交，`-dirty` 仅来自 20 份锁定补丁（LovelyCarve 17 份、LovelyWinInspect 3 份）；未提交子模块指针。

**2026-11-25 · 阶段 U5 第二批（U5-04～U5-06）：中文语态、高频操作与界面层级**

- **U5-04 · 业务语态：** 检材栏显示「只读保护」，检视器与文件表共用中文类型词表，搜索历史显示中文状态并区分截断／读取错误造成的部分完成。数据库名、未开案错误码及原始消息可在技术详情读取；未开案与锁定拒写行为不变。时间线默认显示可读 UTC 范围，提示与详情无损保留 Unix 秒；卷索引反查明确卷编号与两段地址的用途，不用分区号冒充卷编号。
- **U5-05 · 高频操作：** 侧栏合并为可键盘操作的「添加检材」，窄屏检材与检视器按钮带文字。目录面包屑按已知目录帧逐级跳转，文件表聚焦时 Backspace 返回上级；当前页筛选与 Ctrl+K 快搜可一键清空。目录底栏的原生详情向上浮出，不改变页脚高度；低频整盘哈希与导出设置收进「更多目录操作」。搜索命中三项操作同行，时间线改用 UiTabs 并可重置到未筛选的第一页。
- **U5-06 · 页面层级与速查：** 能力矩阵引擎状态改用分隔列表，概览与能力矩阵去除面板内表格的双层边框；会话编号和工作路径按需展开。非 Windows 采集页先显示「已导入报告」，本机表单默认收起且不能启动；顶栏新增快捷键与两种案件记录的速查。
- **构建与回归：** `pnpm check` 通过（61 个测试文件、413 项通过、4 项跳过）；Impeccable 静态扫描返回 `[]`。WSLg 生产 Electron 45、固定 Linux CLI 下 **34 项**桌面冒烟通过，覆盖 U1～U4、基础桌面、右键菜单、搜索／批量、目录导出／哈希／统计、NTFS 时间线／USN／原始时间、E2／E3／E4、LC10／LC20、报告导入与交付摘要。[构建日志](../.work/ui-u5-batch2/check.log) · [通过清单与平台限制](../.work/ui-u5-batch2/verified-status.tsv)。
- **渲染实测：** 52 个暗／亮主题 CDP 状态中，`Overview` 4 个状态、`CapabilityMatrix` 10 个状态的 `nested-cards` 均为 **0**；全部状态 0 warning、0 `pageErrors`，保留 16 条 `flat-type-hierarchy` advisory。初跑、修正后复跑的完整原始结果均由 [CDP 索引](../.work/ui-u5-batch2/cdp-index.json) 指向。1440×900 实测停靠栏搜索 **5** 条完整命中，文件表 **12** 行、时间线 **5** 行；原生详情打开前后页脚均为 **35 px**。[工作台实测与截图](../.work/ui-u4-desktop-aDTIBU/)。
- **待验：** U5 收官复评（目标 ≥33 / 40）、Windows x64 生产桌面／Release CLI 与实际系统缩放。会话进程故障注入和外部 BitLocker 脚本需 Windows 环境，未计入通过。此次只用隔离合成样本，未运行宿主全盘扫描、本机现场采集或处置；固定基线及工作区 schema v10 未改。

**2026-11-25 · 阶段 U5 第一批（U5-01～U5-03）：窄窗检视与停靠栏导航**

- **U5-01 · 抽屉独占高度：** ≤1050 px 时，检材或检视器抽屉暂时隐藏停靠栏与分隔条，保留原展开状态、当前标签和搜索结果；关闭抽屉后恢复。通过检材菜单或全局快搜主动进入停靠栏工具时，关闭抽屉并显示目标页。
- **U5-02 · 单行溯源条：** 非属性页默认只显示修改时间、时区短标记及适用的偏移／读取字节。展开后保留源修改时间、显示时区和来源、未转换原因、节点来源以及原生元数据 JSON；「属性与时间」页继续展示完整属性和精确数值。
- **U5-03 · 分类导航：** 检视器短标签保留完整提示，受限宽度可换行；「检材与索引」和「案件事实与标签」分类移至 136 px 左侧纵栏，≤760 px 回退为单行胶囊。两种方向均保留方向键与标签面板关联。
- **WSLg 实测（生产 Electron 45.0.0、固定 Linux CLI）：** 深浅双主题中，`1024×768` 的文本／智能文本正文均为 **530 px**，`960×720` 均为 **482 px**（门槛 380 px）；页面、应用壳、主区和工作台水平溢出均为 **0 px**。`1440×900` 可见 **12** 个完整文件行、**5** 个完整时间线事件行；390 px 检视器的 4 个「属性与固证」子标签和 5 个「结构化」子标签全部可见，溯源条折叠高 **31 px**，展开核对了源时间、时区依据、节点来源和原生 JSON。14 个 CDP 审计原始 JSON 均为 `[]`，0 `pageErrors`。见 [实测、审计与截图](../.work/ui-u4-desktop-kiMV9D/)。
- **构建与冒烟：** `pnpm check` 通过（60 个测试文件、409 项通过、4 项跳过）；Impeccable 静态扫描返回 `[]`。11 项指定桌面冒烟全部通过，覆盖 U1～U4、基础桌面、右键菜单、E2／E3／E4、LC10 与 LC20。见 [通过清单](../.work/ui-u5/final/verified-status.tsv)和 [日志](../.work/ui-u5/final/)。
- **待复验：** Windows x64 生产桌面、Release CLI 与实际 125%／150% 系统缩放。本批仅用隔离合成样本；未启动宿主全盘扫描、现场采集或处置。

**2026-11-24 · 阶段 U4：检视器与停靠栏提纯、键盘流及收官复评**

- 检视器 15 个模式收口为 4 个一级页签（`预览`、`字节与字符串`、`结构化`、`属性与固证`），导出路径改为标题栏 `导出…` 模态；`智能文本` 与 `内容探针` 自动有界读取并按会话代次丢弃迟到回包，重型解析与多算法哈希仍保持显式触发。底栏收口为 5 个领域工作区并区分 `primary`／`subpill` 样式，移除顶栏重复开关与搜索底部重复历史条，仅对明确不兼容的单卷或已释放会话置灰日志／磁盘工具。文件表支持 `↑`/`↓` 防抖游走预览，`Ctrl+J` 折叠/展开底栏，`TimelinePanel` 改用受控 `YYYY-MM-DD` UTC 校验输入。
- **验证：** `pnpm check`（60 文件、408 项通过、4 项跳过）、`impeccable detect --json apps/desktop`（115 文件 0 告警）及 28 项生产桌面冒烟（含 `smoke-ui-u1`～`u4` 与 `smoke-search-batch-desktop`）全部通过。WSLg `smoke-ui-u4` 实测 `1440×900` 文件表 12 行、时间线 5 行；三视口双主题 14 项 CDP 审计 0 告警、0 `pageErrors`、0px 水平溢出。[U4 验证回执](PLAN-UI-REFINEMENT-0.10.0.md#u4-验证回执2026-11-24) · [实测与截图](../.work/ui-u4-desktop-lGmoZ2/) · [回归日志](../.work/ui-u4/)。
- **收官复评（`/impeccable critique`）：** 归档于 `.impeccable/critique/2026-11-24T07-17-50Z__apps-desktop.md`，双代理评分为 **25 / 40（Acceptable）**（基线 `24 / 40`，未达 `≥ 33 / 40` 目标）。基线无障碍与布局溢出告警已清零，但复评暴露 `1024×768` 窄屏检视器正文区被底栏与常驻页脚挤至 `<50px`（P0）、检视器子标签溢出与三层嵌套（P1）及主界面工程术语泄漏（P1），待后续收口；Windows x64 生产桌面／Release CLI 与实际系统缩放待复验。

**2026-11-24 · 阶段 U3：任务浮层、首屏空间与窄屏分栏**

- 任务中心从状态栏浮出，显示进行中和正在取消的任务数，关闭不挤压工作区；沿用原刷新定时器。检材登记移入案件检材栏，目录操作保留直达，显示时区改为徽章浮层，空选择不占高。NTFS 时间线默认只显示统计摘要，展开再查时间桶；压缩检材与派生镜像表单留白。
- **WSLg 生产实测：** 1440×900 下，默认打开停靠栏可见 16 个完整文件行，停靠栏达到默认上限 320 px 时仍有 13 行；NTFS 时间线首屏 5 个完整事件行。1024×768／960×720 支持图标与 Ctrl+K 搜索、Escape 焦点归还、检材栏／检视器全宽切换；无工作台水平溢出。宽屏分隔条支持键盘步进、Home 复位并保存尺寸。
- **验证：** `pnpm check`、Impeccable 静态检测及 15 项定向桌面回归通过；8 个窄屏双主题 CDP 状态 0 告警、0 `pageErrors`。[U3 验证回执](PLAN-UI-REFINEMENT-0.10.0.md#u3-验证回执2026-11-24) · [实测与截图](../.work/ui-u3-desktop-TiAIH3/) · [检查及冒烟日志](../.work/ui-u3/)。Windows x64 生产桌面／Release CLI 与实际系统缩放待复验。

**2026-11-24 · 阶段 U2：双轨案件、事实可读性与能力矩阵**

- 「案件概览」区分工作区案件和各检材的原生派生库；「案件事实与标签」「卷索引」「分析与插件」用普通状态引导首次开案。实际失败仍保留底层错误码与原始消息。标签整表覆盖与删除卷索引统一使用 `UiDialog`。
- 文件事实表补充当前会话已知文件名；缓存未命中时保留节点 ID 并显示「未解析路径」，不增加补名 IPC。卷索引展示原生卷键、可匹配分区和发布记录；由于发布记录与检材元数据均无 `volId`，反查卷 ID 留空，不使用分区序号代替。书签、单文件操作记录与原生标签／哈希／类型结果标明归属。
- 「关于」按下方台账标记 153 项注册能力的接入和平台范围，并提供开源许可入口；引擎模块和检材内的 iOS 审计均新增中文摘要，可展开上游原文。
- **验证：** `pnpm check` 通过（388 项通过、4 项跳过），Impeccable 静态 0 告警。WSLg 固定 CLI／生产 Electron 六项定向冒烟、18 个暗／亮主题状态通过，0 `pageErrors`、0 指定对比度及无障碍问题。详见 [U2 验证回执](PLAN-UI-REFINEMENT-0.10.0.md#u2-验证回执2026-11-24)。当前 Windows x64 Release CLI、生产桌面及系统缩放待复验。

### U2 能力矩阵接入台账（153 个注册编号）

本台账只统计固定工作台中有操作路径、经应用端口与原生适配器可用的注册能力（包括标明范围的替代流程）。CLI 独立项（如时区、字符串、目录树）及本地扩展不加到 153 项中。历史 Windows 试用与当前 Linux 回执仅证明下列限定范围；不把先前试用称为当前 Windows x64 发布复验。

| 平台档 | 已接入编号（LC- 前缀省略） | 对应接入及平台证据 |
| --- | --- | --- |
| both | 003 006 024 025 048 049 053 056 | 核心检材链路（2026-11-11 Windows、阶段 1.2 Linux 通用冒烟）；分页与有界 files read 替代、原生文件任务导出，范围见 [核心与替代入口](acceptance/LC-SUPERSEDED-0.10.0.md)。 |
| both | 027 028 033 034 151 | Windows 试用深路径搜索与 Linux 阶段 1.2：索引准备及文件名分页、内容搜索及命中页；后者走 searches jobs create／searches records list 本地扩展。 |
| both | 038 039 042 044 075 076 | Linux 阶段 1.2 与 [Windows 时间线试用](acceptance/NTFS-TIMELINE-TRIAL-0.10.0.md)；USN 走有界分页替代。 |
| both | 012 013 014 020 021 022 023 | Linux 阶段 1.2／1.3 与 [Windows 恢复试用](acceptance/FILE-RECOVERY-TRIAL-0.10.0.md)；限定 NTFS 删除文件与签名雕刻合成样本。 |
| both | 079 080 081 082 083 | Linux 阶段 1.3 与 [Windows 结构化预览](acceptance/STRUCTURED-PREVIEW-GATE-0.10.0.md)；SQLite／Realm 有界结构、行与来源。 |
| both | 005 008 015 016 017 018 019 035 036 037 | 阶段 1.8（E1）＋第 4A 补验 E1：扫描历史（最新项复用列表）、搜索历史／CSV、RAW 导出；LC-005 为健康镜像的坏区查询（0 处），实坏区未复验。 |
| both | 026 030 031 032 040 041 043 045 046 058 064 | 阶段 1.9（E2）＋第 4A 补验 E2：ext4 递归浏览／定位与 Magika、NTFS 时间线统计及 mactime 导出。 |
| both | 063 065 066 067 068 069 070 071 072 073 074 147 148 | 阶段 1.10（E3）＋第 4A 补验 E3：哈希、类型、标签、原生案件选项与回读。 |
| both | 004 029 047 054 055 104 110 135 153 | 阶段 1.11（E4）＋第 4A 补验 E4：检材信息、卷索引、智能文本／内容探针、iOS 审计、整盘哈希、模块与会话内 Docker；Docker 在已开原生案件时仍受固定 CLI 限制。 |
| linux | 131 | E4 仅核对合成非 Windows 检材的「未找到映射」回包；Windows x64 未用有效 SYSTEM 数据实测原盘符映射。 |
| both | 009 010 101 102 105 106 107 108 109 | 阶段 1.12（E5）＋第 4A 初验 E5：合成 RAID、加密容器、VSS、BitLocker VMK 及明文导出。 |
| both | 007 142 143 146 149 | E6-A ＋第 3 步 E6-A：会话检材、原生登记簿、移除派生案件、原生改名、检材台账。 |
| both | 050 051 052 | E6-B ＋第 3 步 E6-B：4 GiB 以上范围读取（`files read`）、原生媒体准备与释放。 |
| limited | 111 112 | E6-B：检视器「预览 → 媒体与识别」显式运行；轻量错误已验，完整构建缺 OpenCV contrib／离线 Cargo 依赖。 |
| both | 136 | E6-A ＋第 3 步 E6-A：受控工作区路径查询，覆盖存在、缺失与边界。 |
| limited | 137 | E6-A：受控路径定位仅接受工作区根；固定 Linux CLI 仅确认进程启动，工作台明确拒绝定位。第 3 步已核对 Explorer 定位；Linux 桌面仍拒绝。 |
| limited | 150 | E6-A：原生案件检材台账仅移除已加载的登记；固定 CLI 不支持用离线台账 ID 绕过检材解析。合成镜像 Linux 差分通过。 |
| both | 113 114 115 116 117 118 119 120 121 122 123 124 125 126 127 128 129 130 133 134 | 阶段 1.7 ＋第 4A 补验 LC16／LC17：真实插件宿主、系统识别、插件任务与分析结果，以及 `tasks list/get`。 |
| both | 059 060 061 062 077 078 | 阶段 1.6 ＋第 4A 补验 LC08／LC12：NTFS ADS、目录统计、ext4 jbd2 合成日志与分页。 |
| both | 084 085 086 087 089 | 阶段 1.4 ＋第 4A 初验 LC10：PE／ELF／Mach-O、GGUF、ZIP 目录／成员、Vim Swap。 |
| limited | 001 002 088 | BCP／CSV 已接入原生预览；[Windows 结构化预览](acceptance/STRUCTURED-PREVIEW-GATE-0.10.0.md)覆盖所列样本。 |
| limited | 098 099 100 103 132 138 139 140 141 144 145 152 | BitLocker／iOS 后台解锁、任务取消、逐检材原生案件／索引准备；[逐入口证据](acceptance/LC-ENTRY-EVIDENCE-0.10.0.md)、[核心与自动索引](acceptance/LC-CORE-REVIEW-0.10.0.md)记录各自的验证范围。 |
| limited | 057 | 递归目录导出走应用任务与原生读端口，不调用 files directories export，见 0.7.1 与阶段 1.3。 |
| windows | 011 090 091 092 093 094 095 096 097 | E6-C：检材分析 → 添加检材 → 物理磁盘枚举；案件检材 → 只读挂载与共享。Windows x64 VM-2 真机实测通过。 |

台账共接入 153／153 项（含替代流程）。本次只迁移有对应 Windows x64 实测的 Linux 条目，限定于台账所列样本和入口。

| 平台档 | 校准前 | 校准后 | 变化 |
| --- | ---: | ---: | ---: |
| `both` | 31 | 123 | +92 |
| `linux` | 93 | 1 | −92 |
| `windows` | 9 | 9 | 0 |
| `limited` | 20 | 20 | 0 |

第 4A 的 U1–U4 核验界面与真实调用链，不按界面可见性另计通过项；LC20 时区另属独立 CLI。第 4B 的搜索、批量文件等回归补强既有链路；BCP／CSV、目录导出、BitLocker／iOS、案件生命周期相关条目保留原有限档及替代入口说明。报告、证据包、交付摘要与缩放检查不新增 LC 编号。VM-2 的九个 Windows 专属条目维持 `windows`。

**2026-11-24 · 阶段 U1：桌面无障碍与组件收口**

- 修复 `pnpm dev:web` 的契约别名，统一建案／改名、检材登记、采集报告导入以及四个删除／卸载确认的原生模态行为。支持键盘焦点锁定与归还，忙态保留当前对话框；任务中心可单独用 Escape 关闭。
- 暗／亮双主题改善主按钮、活动导航、选中检材标签、次要文字与错误横幅对比度；统一标题、表单和字符串表格，修复原生分析标签吸顶缝隙。检视器属性页保留一份时间与来源信息；哈希运行时显示秒级耗时并可直达任务中心，仍不把固定 CLI 的阶段状态显示成百分比。历史记录提供复制反馈，最近任务保留跨日日期。
- **验证：** `pnpm check` 通过（378 项通过、4 项跳过）；开发网页挂载及 Impeccable 静态检测通过。WSLg 生产 Electron 12 个双主题状态的 U1 指定渲染发现和 `pageErrors` 均为 0；四类取消/确认在固定 CLI 上复验，取消均无写入 IPC。详见 [U1 验证回执](PLAN-UI-REFINEMENT-0.10.0.md#u1-验证回执2026-11-24)。未运行 Windows 现场采集、处置或宿主全盘扫描；Windows x64 仍待复验。

**2026-11-24 · 桌面工作台双代理设计评审与分阶段改进计划（`/impeccable critique`）**

- 完成 `apps/desktop` 双代理隔离评审（Assessment A 未锚定设计走查 + Assessment B 静态扫描与 WSLg Electron 45 `--cdp 9222` 11 视图渲染扫描），基线总分 **24 / 40（Acceptable）**，快照存档于 `.impeccable/critique/2026-11-24T02-31-30Z__apps-desktop.md`。
- 将全部评审发现拆解为四阶段可执行路线图 [PLAN-UI-REFINEMENT-0.10.0.md](PLAN-UI-REFINEMENT-0.10.0.md)（**U1** 无障碍对比度、`<dialog>` 统一、组件样式收口与 `pnpm dev:web` `@contracts` 别名修复 → **U2** 双轨案件/标注概念澄清、节点文件名/`volId` 映射与 `CapabilityMatrix` 153 项真实状态及开源署名校准 → **U3** 检材分析垂直镀铬减负、浮层任务中心与 `≤1000px`/键盘分栏适配 → **U4** 检视器 15 按钮与底栏 12 标签信息架构提纯及键盘流打磨）。本轮仅新增规划文档并清理临时验证进程与缓存，未改动业务源码或固定上游基线。

**2026-11-24 · Impeccable 产品上下文初始化（`/impeccable init`）**

- 新增仓库根共享产品基线 `PRODUCT.md`（schema v1，平台 `web`，供 `apps/desktop` 及后续子应用继承），固化脉络智证的目标用户（实战 DFIR 分析人员兼顾竞赛演示与实训）、固定上游基线定位、原始证据只读与目录隔离、64 位整数与时间语义无损规则、诚实披露缺口原则及可访问性基线。
- 新增 `.impeccable/config.json`（`buildPath: "code"`，并经 `/impeccable hooks on` 启用设计检测钩子 `hook.enabled: true`）与 `.impeccable/live/config.json`（仅指向 `apps/desktop/index.html`，显式排除受限证据预览页 `apps/desktop/rich-preview.html` 与 `third-party/**`，标记 `cspChecked: true`）；确认本机同意记录于 `.impeccable/config.local.json` 并核验 `.github/hooks/impeccable.json` 清单。保留生产与开发 HTML 的原始 `<meta http-equiv="Content-Security-Policy">` 未做自动放宽，未改动应用源码、数据库 schema 或固定上游补丁。

**2026-11-24 · 阶段 1.12（E5）：9 个派生镜像入口，E4 审查收口**

E1–E4 检查点：`e190b7d`。在「检材分析 → 派生镜像」选择加密容器、NTFS 卷影副本、BitLocker 进阶或多盘 RAID；「活动只读视图」可回到原始镜像。原生派生会话随检材释放，保留主工作台最多四份同时打开的原生检材上限。

| LC 编号 | 工作台入口与固定 CLI | Linux 合成差分 |
| --- | --- | --- |
| LC-101／102 | 加密容器：`encrypted-volumes unlock`、`filevault get` | LUKS1／2、VeraCrypt 标准／隐藏卷、CoreStorage FileVault；明文字节与独立夹具相同，错误口令与错误格式保留原会话；LUKS 同时验证隔离会话中的源分区接入。 |
| LC-105／106 | NTFS 卷影副本：`shadow-copies list/open` | 相同 Store ID、原始 FILETIME 与快照字节；打开状态回读一致，文件预览、哈希、核验导出及回切通过。 |
| LC-107／108／109 | BitLocker 进阶：`bitlocker vmks scan/vmks unlock/export` | 登记内存镜像在 1337 字节处返回预期 VMK 候选；解锁与固定 CLI 一致，导出整盘与直接 CLI 逐字节一致且 NTFS 前缀与独立明文相同。跨案内存源、未解锁导出、已有目标／工作区／登记源目标均拒绝；取消不发布、无暂存残留；`task_runs` 成功及取消终态，schema v10。 |
| LC-009／010 | 多盘 RAID：`raid detect/assemble` | md 1.2 双成员 RAID1 自动识别、显式降级、手工几何与只读阵列回切；阵列字节与独立 NTFS 夹具相同。跨案成员拒绝，大于 JS 安全整数的事件计数无损。 |

- **E4 收口。** 原生案件已加载且锁定时拒绝可能写入缓存的 Windows 盘符调用；活动快照任务阻止目标卷索引删除。开原生案件保留卷索引及案件事实子标签；长任务占用时关闭相应工具入口并延后自动读取。iOS 审计经顺序读门控；平铺定位的目录可读取相对子路径；重启恢复中断任务保留任务类别。
- **验证。** Ubuntu x64／WSL2：`pnpm check`（375 项通过、4 项跳过）、`pnpm test:native`、`pnpm test:desktop`、E4 原生差分和生产桌面复验通过。E5 固定 CLI 9/9 对账通过；单独在未设置 `LD_LIBRARY_PATH` 时验证引擎探测、模块清单和原生检材打开。生产 Electron 核验回切、导出回执跨标签可见、切检材／释放会话后丢弃迟到回包，0 `pageErrors`。全部合成源的 SHA-256 前后不变。
- **回执。** 阶段日志：`.work/stage-1.12-ve2LL3/`；[E5 原生结果](../.work/lc-raid-crypto-e5-native-hqpK8o/result.json)、[E5 桌面结果与 6 张截图](../.work/lc-raid-crypto-e5-desktop-QZFPNU/)；E4 复验：`.work/lc-inspect-e4-native-KdINgx/`、`.work/lc-inspect-e4-desktop-G9HiGK/`。复跑 E5 使用 `scripts/verify-lc-raid-crypto-e5.ts` 和 `scripts/smoke-lc-raid-crypto-e5-desktop.ts`；夹具 Python 需 `cryptography`、`pycryptodome`，用 `MAILUO_FIXTURE_PYTHON` 指定环境。
- **待复验。** Windows x64 Release CLI、生产 Electron、路径／junction 与同卷硬链接发布；真实转储、实际 VSS 卷、大型多卷、不同 BitLocker 保护器与扇区几何、固件 RAID／复杂降级布局。此轮没有启动任何宿主物理磁盘或内存扫描，也未验收驱动挂载。

**2026-11-24 · 阶段 1.11（E4）：11 个 LC 编号／12 条 CLI 命令，E3 审查收口**

「检材分析 → 检材与索引」提供实时检材信息、Windows 盘符、整盘多算法哈希、有界目录树、卷索引反查及删除、iOS 审计和 Docker 容器视图。选中文件后从检视器进入「智能文本」或「内容探针」；「能力矩阵与引擎状态」显示固定 CLI 模块清单。

- **LC-004／110／131／135。** 合成 ext4 的几何及盘符报告与直接 CLI 一致（非 Windows 镜像未找到映射）。8 MiB 逻辑镜像的 MD5／SHA-1／SHA-256／SM3 与直接 CLI 一致，前三种另与 Node 流式计算一致；`task_runs` 以 `image-multi-hash` 保存成功终态，`workspace.sqlite` 实测保持 v10。固定 CLI 不连续回传字节进度，桌面显示真实任务状态并跨标签保留回执。
- **LC-054／055／LC-NATIVE-021。** GBK 与带 BOM 的 UTF-16LE 文件均由原生正确识别并逐字符还原中文；有界文本的截断按节点大小及读取上限区分。PNG 内容探针、目录树与直接 CLI 一致，真实渲染验证了目录树的嵌套节点与触限提示。
- **LC-029／153。** 卷建索引后，由真实 MetaAddr 反查目标节点。查找／删除在未开案时返回 `CASE_NOT_OPEN`；锁定时删除返回 `CASE_LOCKED`；未确认删除拒绝。桌面取消确认后索引仍在，确认后原生 `indexes list` 回读为空。
- **LC-104／047。** 明文 iOS 合成备份审计与直接 CLI 逐字段一致；非目录原生错误后会话仍可用。两个 Docker 命令在合成 Ext4 宿主镜像的 Overlay2 容器中结果一致，合并视图可枚举。固定 CLI 隐藏 `caseDir`，已打开原生案件时实测返回 `cancelled`；现有入口仅支持未开原生案件时的会话级视图，不保存派生索引。OCI 镜像归档的浏览保持原入口。
- **E3 审查。** 切文件时保留案件事实面板的标签草稿；整表覆盖成功提示在回读后仍保留，并同步检视器。5,000 节点的点查不逐节点调用 `files get`，孤儿标签可直接删除；新写入仍核对节点归属。E3 原生差分与生产桌面均复跑通过。
- **环境与回执。** Ubuntu 24.04.5／WSL2 x86_64／WSLg，固定 JSONL v3 CLI，Node 26.13.1、ONNX Runtime 1.24.2、生产 Electron 45。锁定补丁、插件子模块、`pnpm check`、`pnpm test:native`、`pnpm test:desktop` 和 E4／E3 专项均通过；Vitest 新增 18 项，52 个文件，361 项通过、4 项跳过。生产桌面切文件／切检材时丢弃迟到回包，0 `pageErrors`；全部合成源样本 SHA-256 前后不变。
- **证据位置。** 日志：`.work/stage-1.11-RWOswy/`；E4 差分：`.work/lc-inspect-e4-native-imGPxx/result.json`；生产桌面回执与 7 张截图：`.work/lc-inspect-e4-desktop-bGB4X5/`；E3 复验：`.work/lc08-lc14-e3-native-4bSXl2/`、`.work/lc08-lc14-e3-desktop-BwEvvY/`。
- **待复验。** Windows x64 Release CLI／生产 Electron、实际 Windows SYSTEM 盘符映射、坏区严格读取及补零、已解锁加密 iOS 备份审计，以及真实大型多卷检材。整盘严格模式的坏区拒绝已用契约回归验证，未以真实坏区样本实测。

**2026-11-22 · 阶段 1.10（E3）：13 个原生入口接入，E2 审查收口**

选中原生文件后，右侧检视器可一次计算 MD5／SHA-1／SHA-256／SM3、运行 Magika 并保存结果，也可读取、保存或移除原生标签。底部「案件事实与标签」支持按节点查询哈希与类型、增删标签、二次确认整表覆盖，以及按前缀查询和写入原生案件选项。

- **LC-063／065–067：哈希。** 8 MiB 合成 ext4 镜像内的 68 字节 PNG，其四种摘要均与直接 CLI 一致；MD5、SHA-1、SHA-256 另与 Node crypto 一致。字节数和读故障从原生回执无损传输。已保存的算法值在派生案件的检材 `facts.db` 中按算法合并。
- **LC-068–070／071–074／147–148：类型、标签、选项。** Magika PNG 报告写入检材 `facts.db`；原生标签和选项写入派生案件 `case.db`。固定 CLI 与应用 13/13 差分一致；12 个案件操作在未打开时返回 `CASE_NOT_OPEN`；锁定时拒绝全部 5 个写操作（`CASE_LOCKED`），7 个查询仍可读，解锁后恢复写入。关闭并重新打开检材与原生案件后，持久化结果与直接 CLI 一致。`workspace.sqlite` 实测保持 v10，原生标签与工作区书签及文件操作历史分离。
- **E2 审查。** 平铺查询忙时锁定扩展名与定位根选择，准确标注非文件节点；类型识别／字符串不再显示初始预览的字节范围；mactime 回执只显示当前子树发起的任务。搜索 CSV 和 RAW 导出持有独占许可至任务结束，RAW 取消发布仍可用。E2 与 E1 原生差分复跑通过。
- **验证环境及结果。** Linux x86_64／Ubuntu 24.04.5 WSL2／WSLg，固定 JSONL v3 CLI、ONNX Runtime 1.24.2 与生产 Electron 45。锁定补丁核验、插件子模块干净检查、`pnpm check`、`pnpm test:native`、`pnpm test:desktop` 和两项 E3 专项均通过。Vitest 新增 21 项，51 个文件，343 项通过、4 项跳过。生产桌面实测取消整表覆盖不写入、确认后持久化，切文件／检材／工具标签及释放会话时丢弃迟到回包，0 `pageErrors`。差分和桌面专项的合成源镜像 SHA-256 前后不变。
- **证据位置。** 日志：`.work/stage-1.10-I0F7OO/`；E3 差分：`.work/lc08-lc14-e3-native-tN0hJ3/result.json`；生产桌面回执及 4 张截图：`.work/lc08-lc14-e3-desktop-4xp0KH/`；E2／E1 差分回执分别在 `.work/lc08-lc12-e2-native-vuJaF5/` 和 `.work/lc11-lc13-lc14-native-SOAT8d/`。
- **已知边界。** 固定 CLI 在派生存储读取失败时也可能回空映射，JSONL 回执无法区分这类失败与真实空表；不能据空结果认定记录不存在。Windows x64 Release CLI、生产 Electron 和锁定／重开流程，以及实际坏区、损坏派生库和大型多卷检材待复验。

**2026-11-22 · 阶段 1.9（E2）：LC08／LC09／LC12 接入，E1 审查收口**

- **递归浏览／定位（LC-026／030／031／032／045／046）。**「检材分析 → 递归平铺」按子树分页、关键词和扩展名筛选；目录子项与空目录状态来自原生索引，未覆盖时显示未知。合成 ext4 的 4 个文件、4 种扩展名、空目录和目录计数与固定 CLI 一致；相对路径能跳转到节点，祖先链对照通过。未打开原生案件返回 `CASE_NOT_OPEN`；路径不存在返回原生业务错误，之后仍可读。
- **内容检视（LC-064／LC-NATIVE-025）。** PNG、JSON、文本的 Magika 字段逐项一致；桌面区分模型与规则，显示原生置信度。ASCII／UTF-16LE 夹具分别在文件字节偏移 6／8 命中。桌面支持四种编码，单次扫描上限 1 MiB、命中上限 10,000 条，原生读故障和截断保留。
- **时间线与导出（LC-040／041／043／058）。** 合成 NTFS 的类型统计为 534 条文件事件，原生起止 Unix 秒均为 `1674506712`，日桶 `2023-01-23` 为 534 条。目录／卷 mactime 独立于事件库导出，实测 532 行、45,995 字节，与直接 CLI 逐字节相同；独立 SHA-256 一致。拒绝已有目标、登记证据源和工作区，字节数不符或父目录更换不发布；`task_runs` 记录 `mactime-export` 成功终态，`workspace.sqlite` 保持 v10。
- **E1 审查。** 取消期间实际错误保留状态和错误码，暂存清理失败同时报告主错误或已发布目标。搜索不显示不可取消任务的取消按钮；扫描历史回看保留当前会话的诊断和卷，预览上限按正在查看的扫描模式判断；RAW 导出使用任务台账恢复跨标签进度、取消发布及回执。 E1 原生差分、生产桌面与 ADS 差分均复跑通过，见阶段日志 08–10。
- **Linux x86_64／Ubuntu 24.04.5 WSL2／WSLg。** 使用固定 JSONL v3 CLI 与锁定 ONNX Runtime 1.24.2，生产桌面为 Electron 45。固定补丁核验、插件子模块干净检查、`pnpm check`、`pnpm test:native` 和 `pnpm test:desktop` 均通过；Vitest 新增 28 项，50 个文件、322 项通过、4 项跳过。12 个入口的差分和生产 Electron 专项通过；切文件和切检材时分别丢弃迟到的识别／字符串回包，0 `pageErrors`，两组源镜像的 SHA-256 前后不变。
- **证据位置。** 日志：`.work/stage-1.9-pgA8HD/`；12 入口差分：`.work/lc08-lc12-e2-native-W59JoC/result.json`；生产桌面结果与 5 张截图：`.work/lc08-lc12-e2-desktop-ENml87/`。
- **已知边界。** 祖先链依赖索引；固定 CLI 的扩展名计数没有独立截断标记。安全导出要求目标文件系统支持硬链接。Windows x64 Release CLI／生产桌面、目标路径及 junction、真实大型或多卷样本与异常介质仍待复验。

**2026-11-22 · 阶段 1.8（E1）：9 个入口已接入，固定基线限制待复核**

- **搜索（LC-035／036／037）：**「检材搜索 → 原生搜索历史与 CSV」提供原生历史、筛选／去重导出和确认删除；工作区既有搜索摘要与书签保留。Linux 固定 CLI 和应用对照为 2 条、407 字节，CSV 内容和独立 SHA-256 一致；确认了无 `force`、案件未打开和锁定删除的拒绝路径。原生列表最多返回 100 条。
- **恢复（LC-015 至 LC-019，清单共用一入口）：** 32 MiB 合成 RAW 上实测运行 → 暂停 → 继续 → 完成 → 删除；51 条 PNG 候选按 50／1 分页。禁止删除活动扫描；未知扫描删除失败后原会话和结果仍可读。扫描历史随原生会话释放。
- **镜像（LC-005／008）：** 128 MiB 合成 ext4 镜像回报 0 处坏区；`source` + `strict` 导出与直接 CLI 及源镜像的独立 SHA-256 一致（134,217,728 字节）。CSV 和 RAW 均拒绝覆盖、证据源和工作区目标；取消 RAW 发布后没有目标或暂存残留。两份源样本 SHA-256 前后不变，SQLite schema 仍为 v10，导出成功和取消终态在 `task_runs` 可查。
- **检查与复现：** Linux x86_64 WSL2／WSLg 上按序通过固定补丁、插件子模块干净检查、`pnpm check`、原生及桌面通用回归、E1 原生差分和生产 Electron 专项（0 `pageErrors`；切检材时丢弃延迟坏区回包）。新增 22 项 Vitest；全套 49 个文件、294 项通过、4 项跳过。日志与变更清单：`.work/stage-1.8-6DXPRC/`；原生差分：`.work/lc11-lc13-lc14-native-i4cdQp/result.json`；桌面截图：`.work/lc11-lc13-lc14-desktop-dMpDji/`。共用导出暂存路径的 ADS 原生差分另行通过。
- **待复核：** 固定 CSV 命令只报告记录数，因此核对逻辑记录数并独立流式计量字节，无法与原生字节数对账。固定 JSONL 对 RAW 导出串行处理，不能在写入期间执行原生 `tasks cancel`；当前「取消发布」会等待原生写入退出后清理。实际坏扇区上的补零／严格失败、`unlockedPartitions` 明文逐字节差分及 Windows x64 尚未实测。

**2026-11-22 · 阶段 1.7：LC16 插件系统／LC17 系统识别、调度与分析**

进入「检材分析 → 分析与插件」，可识别操作系统与平台、选取可信的 `.lcpkg` 安装、选择分析器和目标并提交原生任务。打开此检材的原生案件后，任务台账和已发布结果才可查询。结果树支持按运行及类型筛选、排序、分页，记录详情和运行审计保留原生字段；旧结果标为只读。

- **Linux x86_64 · WSL2／WSLg：** 固定上游补丁核验、插件子模块干净检查、`pnpm check`、`pnpm test:native`、`pnpm test:desktop`、专项差分和生产 Electron 冒烟依次通过。新增 16 项 Vitest；全套 48 个文件、272 项通过、4 项跳过。命令日志和变更清单：`.work/stage-1.7-mNpENp/`。
- **LC-113 至 LC-130 + 原生 `tasks list/get`：** 固定 CLI 与 `createApplication()` 对比覆盖 18 个入口和两项查询。固定插件子模块编译的真实 `lc-plugin-host` 与 `linuxinfo.lcpkg` 成功安装、运行及卸载。识别出 Linux 17 和 `fstab` 挂载；`/etc/passwd` 的 4 条用户记录中，关键词命中 3 条，按 UID 降序、每页一条，第 2 页为 `mailuo_bob`（UID 1002）；另核对 `/etc/os-release` 及运行审计，卸载后结果仍可读。损坏包拒绝后会话正常，镜像与插件包 SHA-256 前后不变。差分摘要：`.work/lc16-lc17-native-wc7KaJ/result.json`。
- **调度与案件：** 新任务由原生自动派发，单实例命中返回 `created: false`。以关闭后预置暂停历史任务的合成案件验证「启动」和「取消」，并实测重启、确认删除以及后置动作配置的写入／清除。任务与后置配置存检材的派生 `case.db`，结果与审计存原生 `records.db`，不并入主应用任务中心；锁定拒绝写入，`workspace.sqlite` 保持 v10。
- **专项生产桌面：** 通过真实安装、系统任务、筛选与分页、键盘打开记录详情、运行审计及二次确认卸载；换工具页、换检材和释放会话三种迟到回包均丢弃，零 `pageErrors`。截图：`.work/lc16-lc17-desktop-yvWZ9v/`。
- **复现与待复验：** 常规回归继续使用原 debug CLI。它会把插件子模块源码中的 `linuxinfo` 识别为不可替换的内置包；专项用 `bash scripts/build-lc16-lc17-cli.sh` 从同一固定源码构建生产发现行为的 CLI，再令 `MAILUO_LC_CLI="$PWD/.work/lc17-cli/debug/lovelycarve-cli"`，运行两条专项脚本。Linux 实测为合成 ext4 和系统作用域分析器；文件作用域第三方插件、真实镜像及真实旧案件、具体后置动作处理器，以及 Windows x64 的安装隔离、构建、打包与实机运行待复验。安装根无法确认在工作区时拒绝安装和卸载。

**2026-11-22 · 阶段 1.6：LC08 命名数据流／目录统计，LC12 ext4 jbd2**

在「检材分析」里，选中 NTFS 文件后打开「数据流」查看名称、驻留状态、文本／十六进制和逻辑来源；填入新文件的绝对路径可导出，结果显示独立 SHA-256。目录工具栏的「目录统计」汇总当前目录，明确标出 20,000 项遍历上限造成的截断。底部「ext4 日志」展示日志摘要、事务序列和按原生游标翻页的历史块引用。

- **Linux x86_64 · Ubuntu 24.04.5 WSL2／WSLg：** 固定上游补丁核验、`pnpm check`、`pnpm test:native`、`pnpm test:desktop`、原生差分和专项生产 Electron 冒烟按顺序通过。新增 12 项 Vitest；全套 47 个文件、256 项通过、4 项跳过。日志和变更清单：`.work/stage-1.6-YB1PJJ/`。
- **LC-059／060／061：** 合成 NTFS 的默认 $DATA 与 3 个命名流列表逐字段通过；3 个流的预览字节与 CLI 和夹具原值一致，覆盖字面 U+FFFD、无效 UTF-8、NUL 与 1 MiB 有界读取。长流导出与 CLI 逐字节一致，独立 SHA-256 与夹具一致。成功和失败均在 `task_runs` 留终态；拒绝证据根、工作区和已存在文件，失败不发布半成品。SQLite 保持 v10。
- **LC-062：** NTFS 分区根及 ext4 目录与 CLI 逐字段一致。ext4 多层子树经独立遍历核对为 4 个文件、3 个子目录、24 字节；20,001 文件夹具实触上限（起始目录也占一项，报告 19,999 个文件并标记截断）。固定 CLI 对合成 NTFS 的嵌套目录返回 `directory node not found`，应用保留错误。
- **LC-077／078：** 1 KiB 块 ext4 合成镜像解析出 3 笔事务、36 条历史块引用，4 个原生游标页逐字段一致；非 ext4、无内部日志和非法游标返回明确错误，健康会话保持。原生差分和生产 Electron 两组各 3 份源镜像的 SHA-256 在前后均未变化。生产桌面还核对 ADS 来源、导出回执、切文件后的迟到回包、目录统计键盘关闭、日志上一页／下一页，零 `pageErrors`。截图：`.work/lc08-lc12-desktop-ZdvT2j/`。
- **已知限制与待复验：** 固定 CLI 最多读取 64 MiB jbd2 日志，不返回完整日志头，也不能从 `truncated: false` 确认完整性。另一个 4 KiB 块合成 ext4 镜像有 journal inode 8，但固定 CLI 两个入口均报无内部日志，详见 `07-ext4-4k-limit.log`。导出目标文件系统须支持硬链接。真实大型 NTFS／ext4 镜像与 Windows x64 仍待复验；固定上游、锁定基线和历史验收回执未改。

**2026-11-22 · 阶段 1.5：LC20 显示时区与原始时间溯源**

原生检材文件表上方打开「显示时区」，可查看有效时区、自动检测依据及未解析卷，选择会话策略或持久设置。切换后刷新当前目录和选中文件；列表、属性和检视器页脚保留引擎给出的偏移及精度，源修改时间与书签／文件操作身份不随显示设置变化。无已知偏移的时间标为「未转换」，原串保留。

- **持久设置范围：** 当前检材和原生案件设置均写入该检材绑定的 LovelyCarve `case.db`。原生案件未加载或已锁定时拒绝写入；关闭重开后按原生优先级加载。案件范围不跨检材同步，显式会话策略优先于持久设置。工作台 SQLite 保持 schema v10。
- **Linux x86_64 · Ubuntu 24.04.5 WSL2 / WSLg：** 上游补丁核验、`pnpm check`、`pnpm test:native`、`pnpm test:desktop` 和两条 LC20 脚本按顺序通过。新增 8 项 Vitest；全套 46 个文件、244 项通过、4 项跳过。日志与变更清单：`.work/stage-1.5-gCvy2h/`。
- **原生差分：** 固定 CLI 与应用的时区状态、目录及文件属性一致。纽约冬夏分别为 `-05:00`／`-04:00`，纳秒原样保留；验证 UTC、`+05:45`、原始 TZif、文本候选、冲突与未知 UTC 回退、FAT12 无偏移时间。在宿主 `TZ=Pacific/Honolulu` 下，切换时区后书签定位与文件操作历史仍使用源时间。两种持久范围均验证重开生效，锁定写入被拒绝；14 个样本文件的 SHA-256 不变。差分结果：`.work/lc20-native-0YaVIh/result.json`。
- **生产 Electron：** 键盘打开面板并查看 TZif 依据，切换上海／`+05:45`／UTC，核对列表、提示和检视器。无效时区不影响继续浏览；重开后检材设置生效；释放会话后不接受迟到的 get/set 回包。零 `pageErrors`。截图与结果：`.work/lc20-desktop-90dRtS/`。
- **已知限制与待复验：** 固定 CLI 对有效 `/etc/localtime` TZif 优先于文本配置；本次另用两份文本配置冲突验证回退。多卷混合索引映射及 `-00:00` 保留由单测覆盖；Linux 原生差分用合成逻辑目录与 FAT12 镜像。Windows x64 的注册表时区能力边界、真实 NTFS 样本与 Release 构建仍待复验；历史验收回执不变。

**2026-11-22 · 阶段 1.4：LC10 剩余结构化预览**

在检材分析中选择原生可读文件，打开「结构化」并读取。LC-084（二进制 PE／ELF／Mach-O）、LC-085（GGUF）、LC-086／087（ZIP 目录与成员读取）、LC-089（Vim Swap）均经固定 LovelyCarve CLI 接入。保留原生诊断和截断标记；大小、偏移与地址无损传输。来源为结构化逻辑定位；ZIP 成员同时显示归档节点和归档内路径。SQLite workspace 保持 schema v10。

- **Linux x86_64 · Ubuntu 24.04 WSL2 / WSLg：** 上游补丁核验、`pnpm check`、`pnpm test:native`、`pnpm test:desktop` 和两条 LC10 验证脚本按顺序通过。新增 7 项 Vitest；全套 45 个文件、236 项通过、4 项跳过。日志：`.work/stage-1.4-x4Yl7h/`。
- **原生差分：** 固定 JSONL CLI 与 `createApplication()` 的 6 份合成报告逐字段一致（ELF64、PE32+、Mach-O 64、GGUF v3、ZIP、Vim Swap）；5 次 ZIP 成员读取与独立明文逐字节一致，包括 UTF-8、二进制、嵌套路径、5 字节截断和默认 1 MiB 上限。8 个原生失败的错误码和信息一致；12 份样本 SHA-256 未变。差分明细：`.work/lc10-structured-native-Zo5p7U/result.json`。
- **生产 Electron：** 从登记原生目录到五入口预览，覆盖键盘、ZIP 文本／十六进制、截断提示、加密标记与损坏成员校验错误、Vim Swap 行和来源面板；换文件、换视图和释放会话后的晚到回包不复现旧内容。零 `pageErrors`。截图与结果：`.work/lc10-structured-desktop-E02QY1/`。
- **已知限制和待办：** ZIP 成员只预览 Stored／Deflate 的普通文件，默认最多 1 MiB；达到上限的结果不代表通过完整 CRC 校验。原生 ZIP 归档读取上限为 128 MiB，中央目录超出读取窗口时不能解析。Vim Swap 文本由原生扫描数据块提取，行序不是原缓冲区顺序。本轮未覆盖复杂真实样本（如 Mach-O universal、复杂 PE 导入／资源、大型 GGUF、ZIP64／大型目录或真实加密归档、不同 Vim Swap 布局），Windows x64 固定 Release CLI 与生产桌面待复验；不更新历史验收回执。

**2026-11-22 · 阶段 1.3：任务中断留痕与结构化来源**

前置提交：`553daeb`（阶段 1.1，P0-09 内存修复）和 `649fd7f`（阶段 1.2，LovelyCarve 补丁收口）。

- **P1-08 持久任务：** schema v10 新增 `task_runs`；v1–v9 先用 `VACUUM INTO` 备份（包含已提交的 WAL），再在同一事务中建表、建索引并更新版本。递归目录导出、批量及单文件哈希/导出、恢复扫描/导出、交付导出在执行前登记，结果存储后提交终态。终态写入失败显示错误，保留未确认记录；启动只将 PID 探测为 `ESRCH` 的运行中或取消中记录标为中断，不自动续跑或清理可能已写出的文件。旧整检材哈希登记独立保留，中断记录合并去重后进入任务中心（终态最多 200 条）。
- **P1-05 来源定位：** 保留现有字符串、文件级来源和数据结构，另提供结构化 `SourceRef`。签名结果标记检材流字节区间；NTFS 恢复标记 `$Bitmap` 已分配的非连续卷内簇、截断与未知状态。SQLite 表行保留当前查询的行序；恢复候选保留关联、rowid、页及页内偏移、WAL 帧、溢出页。Realm 保留原生表号与行号。桌面可查看行/候选来源并选择字段；无物理映射显示「仅逻辑定位」，不会生成绝对物理偏移。
- **Linux WSL2 / WSLg 实测：** `pnpm check`（229 项通过、4 项跳过）、`pnpm test:native`、`pnpm test:desktop` 通过。测试子进程强制终止后，8 类新登记任务可见中断；活跃 PID、迁移失败回滚、旧哈希日志清理及终态写入失败均有回归。四份 NTFS 合成镜像通过恢复冒烟，界面、任务终态、报告和字节均核对，原镜像不变。真实 CLI 与生产 Electron 另验证了 SQLite 表记录、恢复候选和 Realm 的来源定位。日志位于 `.work/stage-1.3-TqLhXj/`。

**待 Windows x64：** 真实应用强退/断电复验、原生 Release 重建及版本 30 验收回执重绑。

**2026-11-22 · 阶段 1.2：LovelyCarve 候选补丁收口**

固定提交不变。以下补丁按顺序复制到 `third-party/patches/` 并锁定为 LovelyCarve 第 12–17 项，历史候选原件、Cargo.lock、`collectorArtifact` 和 7 条本地 CLI 扩展保留。

12. `lovelycarve-search-long-path.patch`：保留 Windows SQLite 扩展路径；搜索建库失败可查到真实终态。
13. `lovelycarve-ntfs-time-source.patch`：区分 NTFS 目录索引与 MFT 的修改时间来源。
14. `lovelycarve-usn-window.patch`：64 MiB 窗口截断时不报告完整总数。
15. `lovelycarve-ntfs-timeline.patch`：时间线与 CSV 保留原始时间和源记录；USN 视图区分日志缺失和截断。
16. `lovelycarve-ntfs-recovery-allocation.patch`：在候选、预览与导出报告披露 NTFS 簇复用风险或未知状态。
17. `lovelycarve-case-workflow.patch`：修复普通目录快照缺省时间来源的二进制编码；快照 schema 升至 4。

**Linux WSL2 / WSLg 实测。** 工作树校验和干净 CRLF 基线逐阶段重放通过（17 份 LC + 3 份 WI，共 77 个不同文件）。`just run-cli system get` 重编并返回 JSONL v3 / 181 条命令；`just test --lib` 的证据数据库、任务管理、USN 解析与分页、时间线投影、卷快照和文件系统恢复共 79 项通过。`pnpm run doctor`、`pnpm check`（220 项通过、4 项跳过）、`pnpm test:native`、`pnpm test:desktop` 通过。

- **深路径与普通目录：** 275 字符路径下生成目录索引、搜索命中并在重开后独立核对 SQLite；261 字符路径下故意阻止建库，轮询仍返回原始存储失败，另验证取消。Electron 在 262 字符路径完成搜索、定位与 1,000 字节核验导出；普通目录不显示 NTFS 时间来源。
- **时间线与 USN：** pytsk3 独立区分目录索引和 MFT 修改时间；Electron 核对时间线筛选、分页、来源定位、CSV 不覆盖、关案重开，以及 USN 三条已知记录、日志缺失和 V3 窗口截断时总数未知。
- **恢复：** 簇 4001 已分配时，候选与预览显示覆盖风险，导出报告保留分配诊断；位图不足显示未知，短读拒绝导出（0 字节、无残留文件）。四组均核对原始镜像字节不变。

本地复验使用 `verify-lc-search-long-path.py --local-cli`，以及 `smoke-ntfs-time-candidate.ts`、`smoke-ntfs-timeline-candidate.ts`、`smoke-ntfs-recovery-variants.ts` 的显式 `--local` 模式（恢复加 `--allocation`，可用 `MAILUO_PYTHON` 指定带 pytsk3 的解释器）。历史候选构建仍在隔离源码副本上重放原候选链。

**Windows x64 待办（该批历史记录）。** 重建 LovelyCarve Release / Debug CLI，配套 `dokan2.dll`，复验 Windows 扩展路径与 WAL，并重绑受影响 Windows 回执。执行计划已由本页 P5／P6 的版本 31 重绑。`acceptance_registry_test.py` 实跑 26 项、4 项失败：执行计划仍绑定旧 `baseline.lock.json`，Linux 工作区也缺少既有 Windows 回执及候选构建产物。历史登记未改写。LovelyWinInspect 的 `wi-event-diagnostics.patch` 和 `wi-offline-event-file.patch` 保持候选原状，待在 Windows MSVC / EVTX 环境构建实测。

2026-11-21 定位并修复 P0-09 Electron 主进程与渲染进程内存增长问题（Linux WSLg 环境验证）：在 Linux WSL2（WSLg `DISPLAY=:0` + 固定 Linux `lovelycarve-cli`）下通过 40 轮混合负载与 200 次交接摘要压测及 `/proc/smaps` 采样确认，原生 C++ / `partition_alloc` 稳定在 `2.2 MiB` 无泄漏，增长主要来自 `[anon:v8-sandbox]` 的高分配率 `new_space` 扩容与大载荷 IPC 轮询。已完成 4 项修复：（1）`packages/modules/delivery/src/service.ts` 消除 `clean()` 递归临时数组、`pickClean`/`pickKeys` 中间数组及 `batches` $O(N^2)$ 扩展拷贝，保持快照字节语义不变；（2）`packages/adapters/src/delivery-output.ts` 将 HTML 转义表与分片拼接外提并改为 `hashFileStream()` 流式回读校验，不再将整份 `summary.json`/`summary.html` 多次 `readFile` 读回内存；（3）`packages/modules/tasks/src/service.ts` 为已终态任务增加按完成顺序的 `maxSettled = 200` 有界淘汰并消除内部 `list()` 复制，同步扩展 `CaseLifecycleService` 保留最近关闭任务快照以防止重复关案回归，并在 `NativeSearchAdapter` / `NativeEvidenceAdapter` 会话释放时清理 `nameRuns`；（4）扩展 `workspace.get` 支持 `includeStatic?: boolean` 并在 `apps/desktop/src/stores/workspace.ts` 缓存首次静态 `capabilities`/`baseline`，新增 `tasks.get` 供 `RichPreview.vue` 定向轮询单任务状态。新增 `tests/memory-stability.test.ts`（5 项单测）。Linux 复测结果：1,000 次 `workspace.get` 轮询引起的渲染进程无 GC `Private_Dirty` 增量由 `+112.5 MiB` 降至 `+7.3 MiB`（`-93.5%`）；200 次带历史记录的 `delivery.prepare`/`export` 主进程 `Private_Dirty` 峰值由 `178.5 MiB` 降至 `129.5 MiB`（`prepare` 段稳定在 `109.8–110.4 MiB`）；40 轮混合负载第 40 轮主进程 `new_space` 为 `48 MiB`、GC 后 `heapUsed` 收敛在 `9.46–9.67 MiB`，渲染进程 GC 前 `Private_Dirty` 由 `185.6 MiB` 降至 `135.4 MiB`。`pnpm check`（42 文件 220 项通过、4 项平台跳过）、`pnpm test:native` 与 `pnpm test:desktop` 均在 Linux WSLg 通过；Windows 8 小时正式 soak 与 P0-09 整项门槛仍待在 Windows x64 环境复验。

2026-11-21 从开发源码快照建立 Git 仓库。保留固定上游子模块和独立补丁；Python 缓存与源码打包生成的 `SOURCE_MANIFEST.json` 留在本地，不纳入版本控制。

2026-11-19 桌面端 UI 第三批改造完成：拆分 `EvidenceBrowser.vue`（1,536 行收口至 314 行），新增 `apps/desktop/src/features/evidence/` 下的 `useEvidenceWorkspace.ts`、`FileListPane.vue`、`EvidenceDock.vue`、`EvidenceHistoryStrip.vue`、`AddEvidenceModal.vue` 与 `context-menu.ts`，并为 `UiSplitPane` 增加 `collapsed` 模式以消除原双份三栏模板重复及收起工具面板后丢失原生工具栏与勾选列的问题。收口 `apps/desktop/src/ui/` 未使用组件：删除零引用透传封装 `UiButton.vue`、`UiIconButton.vue`、`UiToolbar.vue`；将 `UiTabs.vue` 接入底部工具停靠栏 `EvidenceDock`（`focusgroup="tablist nomemory"` + `aria-selected` 边框指示器）；将 `UiMenu.vue` 升级为基于 Popover 顶层、零尺寸固定锚点 + CSS Anchor Positioning 自动翻转、`focusgroup="menu nomemory"` 与 `<hr>` 分隔线的上下文菜单并接入 `EvidenceSidebar`（活动/已移除检材右键与键盘菜单）和 `FileListPane`（文件/目录/符号链接行右键与键盘菜单，覆盖预览、十六进制、属性、批量清单、SHA-256、导出、书签、会话释放/重开、移除登记确认与复制路径/名称），当前 `src/ui/` 保留 9 个组件全部在用。新增 `tests/evidence-context-menu.test.ts`（8 项单测）与 `scripts/smoke-evidence-context-menu.ts` 桌面端冒烟。`check:boundaries`、`typecheck`、`vitest`（41 文件 218 项通过、1 项跳过）、生产构建（`vite build`、`copy-rich-assets`、`build-electron`）及 6 项合成桌面端冒烟（`smoke-evidence-context-menu`、`smoke-desktop`、`smoke-directory-desktop`、`smoke-search-batch-desktop`、`smoke-case-bookmarks-desktop`、`smoke-case-lifecycle`）通过；其余冒烟及正式验收复验未重跑。

2026-11-19 桌面端 UI 第二批改造完成：交付摘要 `DeliveryPanel.vue` 改为结构化引用头 + `UiKeyValue`（含 `compact` 模式与完整 `原始记录（JSON）` 折叠区）展示各分类条目与异常缺口，替换原先直接铺排的原始 JSON；修复 `ReportBrowser.vue` 中 `.report-sec-btn` 缺少 `position: relative` 导致 `.sr-only` 脱离容器引起根文档溢出及右边缘裁切的问题（同步在 `base.css` 约束 `html/body/#app` `overflow: hidden` 与 `.app-shell` 定位上下文），并将有摘要时的报告浏览改为视口高度独立双栏滚动；新增 `apps/desktop/src/ui/UiDataTable.vue`（固定表头、拖拽列宽、数字右对齐等宽、无边框/边框双模式），替换全部 15 处功能区裸 `<table>`。`check:boundaries`、`typecheck`、`vitest`（40 文件 210 项通过、1 项跳过）、生产构建（`vite build`、`copy-rich-assets`、`build-electron`）通过；合成桌面端冒烟 `smoke-delivery-desktop` 在最终改动后复跑通过，`smoke-report-desktop`、`smoke-bundle-desktop`、`smoke-bcp`、`smoke-csv`、`smoke-desktop`、`smoke-search-batch-desktop` 在最终仅改动 `DeliveryPanel` 子字段标签前全部通过；其余冒烟及正式验收复验未重跑。

2026-11-19 桌面端 UI 第一批视觉与布局收口：`UiSplitPane` 新增内容自适应 `fit` 模式并将悬停高亮改为 `::before` 伪元素过渡，修复底部检材工具停靠区空内容时占高过大及切换浅色主题瞬间分栏线残留深色的问题；`SelectionBar` 零勾选时隐藏禁用按钮并保留计数、提示与导出父目录输入；空案件概览页垂直居中并隐藏顶栏重复的「创建案件」按钮；采集页空状态去掉多余外边距与上方横幅对齐。`check:boundaries`、`typecheck`、`vitest`（40 文件 210 项通过、1 项跳过）、生产构建（`vite build`、`copy-rich-assets`、`build-electron`）及 4 项受影响的合成桌面端冒烟（`smoke-desktop`、`smoke-directory-desktop`、`smoke-search-batch-desktop`、`smoke-case-lifecycle`）通过；其余冒烟及正式验收复验未重跑。

2026-11-18 桌面端 UI 与工作台布局按评审重构：替换为中性灰暗/亮双色与语义色令牌（仅 Logo 保留青绿），字号收口为 11/12/13/14/16 px，去掉英文 eyebrow、概览 Hero 光环、写死状态点、建设进度与开发者指标卡；建立 `apps/desktop/src/ui/` 基础组件。重构为 40 px 顶栏（案件切换与 `Ctrl K` 原生文件名搜索）、52 px 左侧活动栏与 24 px 真实状态栏；检材分析拆分为三栏可拖拽工作区（左检材列表、中文件表与批量操作条、右文件检视器）及底部工具停靠区（搜索、时间线、文件恢复、BCP、操作记录）；重排案件概览并改版结构化报告双栏分类与风险/错误语义呈现。同步更新 13 个冒烟脚本中的空案件标题及案件切换定位文本。`check:boundaries`、`typecheck`、`vitest`（40 文件 210 项通过、1 项跳过）、`vite build`、`copy-rich-assets`、`build-electron` 及 8 项合成桌面端冒烟（基础桌面、结构化报告、交付摘要、BCP、CSV、案件生命周期、书签、搜索加选）通过；其余桌面端与外置样本冒烟及正式验收复验未全部重跑。

2026-11-18 案件书签支持独立 HTML 交接清单：在案件概览勾选后点「导出所选书签」。仅写入所选引用和备注，已移除登记标为历史引用，不重新核验原文件；拒绝跨案、缺失书签、证据源内目标及覆盖已有文件。两个小型合成案件通过取消、案件切换后忽略旧保存对话框及实际导出打开；中文、多行备注和标记文本正确显示。`pnpm check` 通过（210 项通过、1 项跳过）。工作区 schema 与交付摘要格式不变，未重打试用包或补跑正式验收。

2026-11-18 案件工作流代码收尾：批量清单的作用域与迟到命中处理可独立测试，保留同名异目录文件并按节点去重。补齐书签重复收藏、跨案件隔离、源及文件身份变化回归；v8→v9 迁移同时核对备份和迁移后的操作历史。`pnpm check` 通过（206 项通过、1 项跳过），小型合成目录的生产桌面搜索加选与核验导出通过。未重打试用包，未执行压力测试或正式验收复验。

2026-11-18 要求版本 30 更新 14 份受影响回执、39 个既有场景。百万 FAT32 页面筛选／翻页 P95 为 235.8／30.0 ms，低于 300 ms。其余 9 份回执尚未重绑，正式发布校验退出 1。[复验与待办](acceptance/REVALIDATION-20261118.md)

2026-11-18 已合并交付[案件工作流 Windows x64 试用包](acceptance/CASE-WORKFLOW-TRIAL-0.10.0.md)。实际 ZIP 通过书签、v8→v9 备份迁移、搜索加选及批量核验导出；262 字符搜索路径、NTFS 时间线／USN、归档与恢复链路复验通过。独立候选修复普通目录索引的二进制快照解码，固定 CLI 保持默认。

2026-11-18 P1-04 [五个 v9 强退场景](acceptance/CASE-ARCHIVE-CRASH-0.10.0.md#v9-检材登记与原生会话释放)通过：移除及恢复登记的提交点、归档原生会话释放中断均可恢复原归属、书签和历史。短程[内存对照](acceptance/DESKTOP-SOAK-0.10.0.md#2026-11-18-短程任务历史对照)两组各 24 轮；限制任务历史后私有内存仍增长，问题范围收窄到 Electron 主进程和渲染进程，P0-09 长时场景仍待验。

2026-11-18 新增案件书签：从原生检材原始视图的文件预览或搜索命中收藏并备注，在案件概览定位、编辑或移除；重复收藏保留原备注，来源变化或检材移除时保留记录，不打开替代文件。工作区 schema v9（v8 自动备份后迁移）。使用合成原生目录通过桌面主流程、重启、同路径替换、移除登记和跨案件拒绝；迁移检查通过。整体验收状态不变。

2026-11-18 原生检材的文件名与内容搜索支持「加入批量清单」：命中经现有定位接口核对后，与目录勾选共用清单；重复命中按原生节点去重，同名文件按来源目录区分。桌面构建与小型合成文件的加选、哈希、核验导出、过期／变化命中及切换检材的迟到回包检查通过。整体验收状态不变。

2026-11-18 原生检材支持跨目录批量选取：进入子目录、返回上级、翻页或筛选时保留勾选；「查看已选文件」按目录区分同名文件，可逐项取消后执行批量 SHA-256 或核验导出。切换案件、检材或原生视图及重开会话时清空选取。桌面构建和实际跨目录批处理通过；不改变整体验收状态。

2026-11-18 P1-04 归档与恢复的 SQLite 提交边界四个强退场景通过：提交前保留原状态，提交后保留新状态；重启后归属、历史和原生 ID 保持，重试成功。已登记为限定证据。[结果与复现](acceptance/CASE-ARCHIVE-CRASH-0.10.0.md)

2026-11-18 案件改名、检材移除登记、归档与恢复的现有桌面复验已作为限定证据纳入 [P1-04 总体验收登记](acceptance/REPORT.md)。试用包覆盖正常桌面流程，不增加正式场景覆盖。

2026-11-18 逐文件 NTFS 簇分配警告已通过独立 Windows x64 试用包验收：已复用簇 4001 在候选、预览与导出报告中可见；位图不足标为未知，短读仍拒绝导出。固定基线和原试用包不变。[验收范围与试用包](acceptance/NTFS-ALLOCATION-TRIAL-0.10.0.md)

2026-11-18 实际文件恢复试用包复验：NTFS 非驻留删除文件完整导出 1,000 字节；截断镜像报错、0 字节且无残留文件；已重分配簇的候选导出混合内容，未给出逐文件覆盖警告。覆盖风险区分待补。[复验结果](acceptance/NTFS-RECOVERY-VARIANTS-0.10.0.md)

2026-11-18 文件恢复 Windows x64 试用包已通过实际解包桌面验收。NTFS 删除记录恢复的 31 字节和签名雕刻导出的 75 字节 PNG 均与合成样本一致，来源及 SHA-256 报告核对通过；拒绝跨检材候选和向证据源内导出。保留 512 字节签名对齐等范围，整体验收状态不变。[试用包与证据范围](acceptance/FILE-RECOVERY-TRIAL-0.10.0.md)

2026-11-18 案件归档 Windows x64 试用包已生成并通过实际解包桌面复验。两个隔离案件登记同一路径，只移除目标登记；归档跨重启保持，摘要只读，恢复原检材 ID 后仍能查看原时间线与操作历史，原始字节不变。工作区 schema v8；这是试用包，不改变整体验收状态。运行包及回执：`artifacts/mailuo-forensics-0.10.0-case-archive-win-x64-trial.zip`、`artifacts/mailuo-forensics-0.10.0-case-archive-win-x64-trial-verification.json`。

2026-11-18 功能优先第一批交付：Windows x64 试用 ZIP 新增 NTFS 时间线和独立 USN 视图，含已验证的案件改名。实际 ZIP 在生产桌面通过筛选、分页、定位、CSV 导出及关案重开；USN 日志正确区分三条已知记录、缺失与 V3 窗口截断。固定程序和应用 schema v7 保留。下一批是保留历史的检材移除与案件归档，再接恢复与雕刻。[试用包与回执](acceptance/NTFS-TIMELINE-TRIAL-0.10.0.md)

2026-11-18 交付独立 Windows x64 试用 ZIP，包含 NTFS 时间来源及深路径搜索修复。实际 ZIP 在 262 字符搜索库路径走通搜索、定位、1000 字节导出及关案；独立读取 `$I30` 更正先前按同值归因的结论。[试用候选](acceptance/NTFS-TIME-TRIAL-0.10.0.md)

2026-11-18 试用包交付后新增案件改名。两个隔离案件在生产 Electron 验证改名、关案、重开及重启；原生案件 ID、检材归属和历史记录不变，作为限定证据记录。当前工作区登记检查仍拒绝已经变化的历史输入绑定；正式发布要求不变。[改名与持久化](acceptance/CASE-RENAME-0.10.0.md)

2026-11-18 八小时生产桌面混合负载正常完成240轮、1,920项任务，取消、退出及清理通过。空闲私有内存长期稳定性待确认，P0-09长时场景暂不计为通过。[运行结果与资源趋势](acceptance/DESKTOP-SOAK-0.10.0.md)

2026-11-17 要求版本29登记 WI 采集失败传播与 BITS 的限定差分。固定／候选合成分支分别通过8／11项；三份已验工作副本共27,482条 EVTX 记录与 .NET 读取结果一致。生产桌面保留5条错误，交付摘要标为部分，旧式报告的诊断仍为未知。八小时旧运行因虚拟机关闭停在181／240轮；三轮试跑通过后已从头启动正式运行，完整回执待取得。[WI 差分](acceptance/WI-FAILURE-0.10.0.md) · [长时验证](acceptance/DESKTOP-SOAK-0.10.0.md) · [验收总表](acceptance/REPORT.md)

2026-11-17 要求版本28复验17份受影响回执，原范围39个场景均通过，旧回执原样保留。百万文件页面筛选、翻页 P95 为239.0／16.2毫秒，低于300毫秒门槛。总表登记场景76／76通过，整项通过3／22，正式发布仍拒绝。[本轮复验](acceptance/REVALIDATION-20261117.md) · [验收总表](acceptance/REPORT.md)

2026-11-17 深路径搜索在独立修复候选验证通过。原生 251／252／261／275 字符均通过；生产 Electron 四类核心链路在短、深两档离线重建后通过，真实建库错误在任务中心可见。固定 CLI 仍为默认，P1-12 未整项验收。见[深路径修复候选](acceptance/ARCHIVE-CANDIDATE-0.10.0.md#深路径修复候选)。

2026-11-11 要求版本27登记两份候选归档及本机离线重建。短路径解包后自有检查189通过／1跳过，生产 Electron 四类核心链路通过。深层解包路径出现原生搜索空任务详情，仍待诊断。[候选归档](acceptance/ARCHIVE-CANDIDATE-0.10.0.md)

2026-11-11 要求版本26登记五个当前 Windows 结构化预览场景。固定 CLI 和生产桌面复验通过，SQLite WAL 三页共125行与独立 SQLite 调用逐格一致。Realm 缺独立解析器，SQLite 恢复仍有6个已知标记缺失。[结构化预览验收](acceptance/STRUCTURED-PREVIEW-GATE-0.10.0.md)

2026-11-11 要求版本25登记四条固定 CLI 及生产 Electron 核心检材链路。目录、FAT12、NTFS 非驻留及 iOS 明文均通过登记、范围读取、命中定位、哈希、导出和关闭。只读 SQLite 核对归属和记录，NTFS 两类修改时间经 TSK 核对。物理设备及原生 GUI 待验。[核心检材链路](acceptance/CORE-EVIDENCE-CHAIN-0.10.0.md)

2026-11-11 要求版本24登记同名案件菜单修复。生产桌面按可见 ID 选择五个合成案件，普通同名、ID 前缀冲突和唯一名称均核对通过。自有检查189通过／1跳过，七份受构建影响的回执已复验。[案件隔离](acceptance/CASE-ISOLATION-0.10.0.md) · [百万索引](acceptance/INDEX-SCALE-0.10.0.md)

2026-11-11 要求版本23登记 P1-10 当前 Windows 生产桌面三场景。通过错归属拒绝、反序摘要和迟到关闭。实测切换后原案的哈希仍在运行，结果独立核对一致。同名菜单缺可见区分字段，保留待处理。[案件隔离](acceptance/CASE-ISOLATION-0.10.0.md)

2026-11-11 要求版本22登记 LovelyCarve x64 轻量 Release CLI。锁定构建、版本、独立 JSONL v3、精确字节读取及随附 DLL 的 PE 核对通过。完整可选构建、原生 GUI、依赖分发及干净机器待验。[原生 Release](acceptance/NATIVE-RELEASE-0.10.0.md)

2026-11-11 要求版本21登记当前 Windows 输出边界三个场景及 LovelyWinInspect x64 Release 场景。固定 CLI、独立 SQLite 和摘要核对通过，36 项输出相关测试通过。LovelyWinInspect 锁定构建、版本／帮助与 PE 独立核对通过。[输出边界](acceptance/OUTPUT-BOUNDARY-GATE-0.10.0.md) · [原生 Release](acceptance/NATIVE-RELEASE-0.10.0.md)

2026-11-11 启动P0-04两个固定源码Release构建。LovelyWinInspect和LovelyCarve轻量CLI分别使用独立目录和现有MSVC工具链，等待产物运行及PE独立核对。完整可选构建所需OpenCV contrib及CUDA在当前配置中缺失。[原生Release验证](acceptance/NATIVE-RELEASE-0.10.0.md)

2026-11-11 整检材哈希接入持久登记及中断恢复。实测读取中退出、逻辑哈希提交后退出及生产Electron任务中心，独立SQLite确认schema v7、已提交原文和中断状态。重新发起使用新ID，从头计算。其他任务族和断点续跑仍待验。[整检材哈希恢复](acceptance/HASH-RESTART-0.10.0.md)

2026-11-11 要求版本19绑定生产桌面八小时执行计划。三轮混合负载试跑通过，24项任务均进入终态，退出后已知临时文件为0。正式八小时运行已启动，完整结果待核对。[长时验证](acceptance/DESKTOP-SOAK-0.10.0.md)

2026-11-11 要求版本18登记同磁盘重读取限制。固定CLI合成案件验证默认争用、关闭释放、内容扫描和SQLite恢复重试，以及并发上限设为2。实机同盘跨卷及异盘仍待验证。[同磁盘重读取验收](acceptance/SEQUENTIAL-READS-0.10.0.md)

2026-11-11 要求版本17登记100 GiB RAW物理哈希和取消，复验50 GiB。完整哈希分别为85.679和42.802秒，独立SQLite核对摘要和取消终态。同卷不同检材可同时推进读取，复现默认限流缺口。200 GiB因工作卷空间不足停在写入前。[规模验证](acceptance/SOURCE-SCALE-0.10.0.md#版本-17-复验)

2026-11-11 文件名查询提交后短时检查任务完成状态。百万FAT32生产页面两次筛选P95分别为288.60及248.30毫秒，翻页为33.00及40.70毫秒。要求版本16登记当前主机页面延迟场景，并复验新构建的搜索、关闭、摘要及桥接。完整规模门槛继续待验。[百万索引验证](acceptance/INDEX-SCALE-0.10.0.md#版本-16-复验)

2026-11-11 要求版本15登记P0-09的百万FAT32索引、应用桥分页和生产Electron显示三个场景。独立SQLite核对百万个唯一文件及父目录，索引未截断。应用桥三组P95低于300毫秒，实际页面筛选P95为934.14毫秒，页面翻页105.39毫秒，筛选目标仍未达到。[百万索引验证](acceptance/INDEX-SCALE-0.10.0.md)

2026-11-11 要求版本14登记P0-09的50 GiB RAW物理哈希与取消两个场景。固定CLI登记实际分配53,687,091,200字节的自有镜像，应用完整哈希42.902秒，进行中取消115毫秒观察到终态。独立只读SQLite核对两条记录。100／200 GiB、百万索引、冷启动、同盘限流和八小时负载仍待验收。[规模验证](acceptance/SOURCE-SCALE-0.10.0.md)

2026-11-11 要求版本13登记P1-03四个当前Windows场景。固定CLI核对任务终态及进程锁重取，生产Electron核对正常关闭时CLI进程已退出、旧租约返回404及异常关闭后重试。自有检查186通过／1跳过。其他目标系统的句柄和进程锁仍待验证，整项通过数为3／22。[案件会话验收](acceptance/CASE-SESSION-GATE-0.10.0.md)

2026-11-10 P1-02桥接验收通过。IPC限制为主窗口的入口文档，应用原生会话在转发操作前核对JSONL v3。生产Electron拒绝两类未授权调用者及非法请求，固定CLI已知范围读取通过。10项合成协议测试和模块边界通过，交付摘要在新构建上复验。要求版本12，总表3／22，发布仍退出2。[桥接验收](acceptance/BRIDGE-GATE-0.10.0.md)

2026-11-10 核对22个父项及600条固定盘点，另单列129处WI界面引用。56个子场景记录样本、入口、步骤、正负判据和环境前提。要求版本11绑定执行计划，验收仍按实际回执判定，2／22通过。[可执行验收计划](acceptance/SCENARIO-PLAN.md)

2026-11-10 USN非驻留稀疏V3实测通过。固定CLI在64MiB边界漏报截断已复现。隔离候选对相同样本正确标为截断并省略未知总数，恰好达到上限、稀疏V3和驻留V2分页结果一致。要求版本10分别登记固定CLI与候选证据。默认固定程序保持原身份，发布检查仍拒绝。[USN窗口核验](acceptance/LC-USN-WINDOW-0.10.0.md)

2026-11-09 新增固定CLI自有样本验证，27条命令关联28行。25条限定场景通过，2条仅核对拒绝。驻留V2 USN三条、NTFS命名流、ZIP／GGUF／PE、PNG雕刻及FAT12恢复、线性RAID和四份加密容器明文均有实测。前批143行中缺运行或替代证据的数量降到78。要求版本9增加P0-02／P0-07限定场景，总表仍为2／22，发布退出2。[自有样本验证](acceptance/LC-FORENSIC-FIXTURES-0.10.0.md)

2026-11-09 完成P0-02剩余143行盘点。固定CLI通过25条合成差分，另证实1条缺少活动案件时拒绝。21行关联应用替代流程，103行仍缺运行或替代证据。P1-11按已批准的摘要与引用范围通过4个场景，27项定向测试及新合成案件生产Electron通过，既有私有结果沿用原验收回执。要求版本8，总表2／22，发布退出2。[LC剩余入口](acceptance/LC-RESIDUAL-0.10.0.md) · [交付摘要验收](acceptance/DELIVERY-GATE-0.10.0.md)

2026-11-09 P0-02补齐22行逐入口证据，覆盖19行应用调用、1行JSONL传输及2行独立CLI。固定CLI验证181条命令发现、四种Shell补全输出和12次JSONL请求。iOS及合成4Kn固定VHDX复测通过，其余按限定范围关联既有回执。修正两处静态误计后，187行中42行有源码引用，143行仍待定位应用入口或替代流程。要求版本7登记的6个限定场景均有证据，总表1／22，发布退出2。[逐入口证据](acceptance/LC-ENTRY-EVIDENCE-0.10.0.md)

2026-11-09 自动索引取消与搜索取消分离。5,001个合成条目经固定CLI实际取消自动索引，显式构建后搜索命中通过，调用方取消回归通过。七替代CLI限定实测覆盖读写边界、USN空日志及雕刻历史隔离，逐项登记语义差异。181自有测试／1跳过、23登记测试、真实CLI及生产Electron搜索通过。要求版本6，总表1／22，发布退出2。[专项复核](acceptance/LC-SUPERSEDED-0.10.0.md)

2026-11-09 P0-02首批复核完成。187行固定映射、7替代及7本地扩展逐项核对，44行定位适配器引用。固定CLI实测核心浏览、搜索、三类哈希和导出，记录17个命令。首次索引准备偶发取消，十轮复测通过，待定位。要求版本5登记两个限定场景，总表1／22，发布退出2。[入口复核与缺口](acceptance/LC-CORE-REVIEW-0.10.0.md)

2026-11-09 P0-01固定来源、许可及插件子模块验收通过。三个固定源码树逐文件归档核对，14补丁／33文件及两份候选补丁重放通过，421文件源码试包通过清单、SHA和CRC核对。修正源码试包遗漏候选补丁。要求版本4，23项登记校验通过，总表1／22，发布检查返回2。[验收记录](acceptance/SOURCE-BASELINE-0.10.0.md)

2026-11-09 修复验收误放行。独立要求版本3固定门槛、来源和场景，22项校验测试通过。新WI候选Release及35项原生测试通过，三个既有EVTX共27,482条经真实Windows文件API与.NET逐条核对，异常与退出后释放通过。17项诊断和5条错误通过实际应用、SQLite摘要审计及生产Electron，旧报告未知和案件隔离有证据。178项自有测试通过、1跳过，报告／摘要／案件关闭回归通过。全项目22门槛仍待完成，发布检查返回2。[本轮验收](acceptance/OFFLINE-EVTX-0.10.0.md)

2026-10-31 开始执行总体验收收敛：新增22门槛／600盘点条目机器登记、证据SHA校验、报告和发布拒绝命令；10项登记校验测试通过。独立WI事件诊断／BITS候选补丁及重放入口已生成，10项合成API分支测试通过；不代表真实通道验收，独立候选35原生单测、Release构建及版本退出码探测通过，见artifacts/wi-candidate-build.json。自有32文件178测试／1跳过及构建检查通过。总表仍有未逐项评审和未细分场景，整体验收未完成；见[验收入口](acceptance/README.md)。原始程序／旧归档不变，未新采集。

2026-10-31 CSV／TSV结构化预览LC-088接入当前原生文件节点，自动／手选／Unicode单字符分隔符、50行界面分页、空值／缺列／宽行详情、原时间及行／字节截断分列。13新合成文件通过真实CLI、Python兼容子集预期和生产Electron，125行50／50／25、大整数／HTML文本、50000行／16MiB边界及迟到响应／关闭隔离有证据；固定引擎UTF-8替换、宽松引号及空引号末行丢失明确保留。32文件178自有测试通过、1跳过，schema v7及固定程序／旧归档不变，未新采集。见[限定验收](CSV-ACCEPTANCE-0.10.0.md)，全项目仍未验收。

2026-10-31 BCP目录与记录LC-001／002已接入登记普通目录原始视图，内存快照及服务端游标绑定检材／会话／表，源元数据变化拒绝旧页，声明计数与实际行数分列。新合成真实CLI及生产Electron通过100／100／5跨文件分页、GBK105行、大整数、异常输入、HTML文本、迟到响应和关闭隔离；静态源SHA／时间及schema v7核对通过。修复同进程缓存并发初始化争用；31文件175测试通过、1跳过，相关预览／案件／摘要回归通过。见[BCP限定验收](BCP-ACCEPTANCE-0.10.0.md)，全项目仍未验收。

2026-10-30 音视频改用核验租约URL直接播放，SDK兼容buffer预览限64MiB；修复加密ZIP密码表单被iframe sandbox阻止，并明确密码取消。13新合成文件通过：真实编码约72.5MiB WebM的800帧独立解码与首尾定位、MP4／WebM、小文件兼容播放、AES／ZipCrypto、嵌套／条目上限、大PDF、源SHA／时间及schema v7独立核对。受控ENOSPC／取消清理和配额释放通过，30文件／172自有测试通过、1跳过；文档／SQLite／Realm／案件关闭／摘要回归通过。未进行真实磁盘满或断电验收，原生与旧归档不变。见[实施计划](PLAN-MEDIA-ARCHIVE-0.10.0.md)、[限定验收](MEDIA-ARCHIVE-ACCEPTANCE-0.10.0.md)。

2026-10-30 案件会话管理闭环已接入：五个cases运行态／打开关闭／原生锁接口，逐检材派生映射、请求屏障、全任务等待、关闭不可取消、预览撤销及原生退出、逐资源失败与重试。29文件／170自有测试通过、1跳过；新合成双案件真实CLI、SQLite身份／锁／历史原文核对、异常退出及生产Electron故障回归通过；搜索、哈希、文件／目录导出、结构化／原类型预览和摘要回归通过。固定原生锁仍允许设置写入，界面与记录明确此边界；运行态仅内存。schema v7、固定原生及0.9.5归档不变，未新采集。见[限定验收](CASE-LIFECYCLE-ACCEPTANCE-0.10.0.md)。

2026-10-30 修复采集／附件任务将partial／interrupted归为failed及已保留结果隐藏问题说明的缺陷；任务保留sourceState，未知返回单列unknown，任务中心同时展示结果与问题。28文件／167自有测试通过、1跳过；真实CLI附件核验、生产Electron部分成功展示／迟到响应／重启及22记录摘要独立核对通过。schema v7和旧记录不变，未新采集。通用任务持久队列／恢复和原生案件完整映射仍未完成，见[任务复核](TASK-OUTCOME-REVIEW-0.10.0.md)。

2026-10-30 原类型扩展到11个合成文件，新增TXT／CSV／RTF、PNG已知像素、ZIP包内正文；非持久Electron session、归档／旧PPT缓存关闭及包内下载禁用已接入。真实子进程直接退出后的副本回收、正常关闭清空、保留活跃PID／未知目录、准备迟到后切换文件／案件撤销通过；修复并发初始化前配额未预留。27文件／165自有测试通过、1跳过，摘要与Realm生产Electron回归通过。仅更新限定矩阵，不完成P1-06或整体22门槛；旧无标记缓存、大文件／磁盘满／其他格式及环境仍缺。见[限定证据](RICH-PREVIEW-ACCEPTANCE-0.10.0.md)。

2026-10-30 原类型预览增量已接入独立Electron子框架与只读Range服务，DOCX／XLSX／PPTX／PDF已知合成内容、WAV解码播放、损坏DOCX错误、准备取消／撤销／缓存清除通过，源SHA不变、无用户文件导出历史。26文件／163自有测试通过、1跳过；SQLite恢复与Realm生产Electron回归、22记录交付摘要独立核对通过。自有pnpm锁为固定3.1.2 SDK更新，原生CLI／DLL／采集器及0.9.5两归档SHA未变。见[原类型限定矩阵](RICH-PREVIEW-ACCEPTANCE-0.10.0.md)。其他格式／复杂文档／大文件／崩溃缓存／完整环境仍未验收，全项目目标继续active。

2026-10-30 Realm LC-082／083结构与分页接入工作台，保留原始类型／截断／关系／错误及请求和实际偏移。三个固定官方9.9样本共8表321行13页，原生与应用传输逐字段一致，源SHA未变；生产Electron50行分页、纳秒时间原文、切换文件迟到页及末页控制通过。160自有测试／1跳过；独立Realm解析器对照仍缺，不标整体正确性通过。见[Realm矩阵](REALM-ACCEPTANCE-0.10.0.md)。全项目目标继续active。

2026-10-30 目标已由用户恢复active。SQLite LC-080恢复候选已接入，保留原生归属／置信度／页偏移／WAL帧／溢出链、notes与omitted，Electron每页50条。实际删除夹具140个已知删除标记恢复134个，不称全量；SQLCipher v3／v4／64字符raw密钥的结构、行和按页恢复解密通过，96字符附salt只通过结构／行、恢复明确不支持。修复错误密钥释放会话造成原节点无法更正重试的问题。156自有测试／1跳过、8项原生SQLCipher对照及真实CLI／Electron通过。见[限定矩阵](SQLITE-ACCEPTANCE-0.10.0.md)。全项目目标继续active，未完成，不再因结束范围阻塞。

2026-10-30 用户已明确“完成整个项目全部P0／P1能力与环境验收”。范围澄清已解除；按 [全项目计划](PLAN-P0-P1-FULL-ACCEPTANCE.md) 推进，不再以本轮摘要交付完结替代全目标。当前工作树为0.10.0开发中，旧0.9.5归档保持。SQLite结构／分页／排序／WAL／来源与SQLCipher参数入口已接入，154测试／1跳过、实际CLI125行WAL夹具通过；生产Electron结果见当前artifact。加密样本、删除恢复及P1-06其余类型未完成，整体未验收。见[实施](IMPLEMENTATION-0.10.0.md)。

0.9.5修复最终3/3进度回调取消仍返回成功的问题，新增取消节点红／绿复现，147测试／1跳过及实际CLI／Electron回归通过。原生与原记录不变。逐条核对本轮约定交付和全项目门槛，发现两种范围不可混用；已请求用户澄清“直到验收”的结束范围，目标继续active。见[取消修复](IMPLEMENTATION-0.9.5.md)、[范围核对](ACCEPTANCE-SCOPE-AUDIT-0.9.5.md)。

0.9.4 将已确认的固定采集器限制加入独立项目能力待办，并在快照预览、JSON与HTML同步显示；不增加案件错误、不更改原记录。prepare元数据数组复制，语义审计新增限制遗漏负例。145自有测试／1跳过、实际CLI22合成记录、29旧私有／30EVTX记录强审计与生产Electron通过；原生未改、未新采集，整体继续未验收。见 [实施](IMPLEMENTATION-0.9.4.md)、[复审](REVIEW-0.9.4.md)。

2026-10-30 实际事件字段差分：既有报告22条事件中9条System记录与原System.evtx经原始代码生成的投影全部11字段及重复数一致，12个篡改负例检出；其余13条因对应EVTX缺失未比对。属于单向来源支持，不证明JSON完整性。源码／原生／原EVTX未变，未重新采集。见 [实际字段审核](REVIEW-WI-SAVED-EVENT-FIELDS-20261030.md)。

2026-10-30 事件源投影补充：原始解析器／完整模型与投影代码在隔离工程中通过55项命名测试，覆盖16处查询的47个事件ID正向用例；原5条Security错误可按源码顺序约束分别归因，但不是直接调用点遥测。新复现通道错误过滤、BITS域名子串误排及异常XML／时间处理限制；生产固定程序未修复。见 [投影审核](REVIEW-WI-EVENT-PROJECTION-20261030.md)。总体继续未验收。

2026-10-30 封存后补充复核：原样提取WI事件查询函数的8个隔离分支测试通过，复现EvtNext／渲染／解析失败可返回空或部分Ok、上限无截断标记；这不是缺陷修复或现场能力验收，既有报告无法据此追溯是否实际漏读。生产源码／二进制与0.9.3归档不变，应用版本保持0.9.3；工作树新增审核脚本和文档另行作为补充交付。见 [分支审核](REVIEW-WI-QUERY-BRANCHES-20261030.md)。

当前工作树：0.10.0开发中；最近封存版：0.9.5。继续按全项目全部P0／P1范围推进。当前32文件／178自有测试通过，1平台跳过；SQLite／Realm／BCP／CSV／原类型预览、任务终态、案件会话及音视频／归档的限定实际CLI／生产Electron矩阵通过，还有明确未覆盖组合。schema v7及原生基线保持，自有pnpm锁为预览SDK更新；未新采集、未提权、未处置。整体尚未验收，完整22门槛保留，增量见[P0／P1复核](P0-P1-REVIEW-0.10.0.md)。

0.9.3 将既有3份EVTX从首事件检查提升为全部事件XML／通道／总数核对，原文件未改；摘要独立审计补齐字段、来源、状态、批次、清单和JSON／HTML全部条目一致性，12个负例通过。修复未知哈希范围误标、未知mode误分类与索引统计遗漏；22／29／30记录和生产Electron回归通过。其余门槛继续按ACCEPTANCE-GATES-0.9.3.md推进。

0.9.2 修正非采集型程序探测与旧状态说明，完成一次普通权限JSON／附件／整通道EVTX采集及独立核对：3／10通道可读，7导出警告，报告5错误／2缺口；运行保持partial，无重采。116源码基线ID与102报告ID映射，WI34原生测试通过；原生GUI结果见GUI-ACCEPTANCE-0.9.2.md。P0／P1完整流程、其他Windows、管理员及其余格式／分发矩阵仍未验收。

0.9.1 新增不可变案件快照、分页预览与 JSON／HTML／清单导出；22 条合成原记录与29条私有原记录独立核对通过，两份实际报告的5错误／2缺口及22附件保留，没有新采集或原记录更新。旧报告路径缺失、批次未保存项及未知运行状态明确列示。见 [实施](IMPLEMENTATION-0.9.1.md)、[审核](REVIEW-0.9.1.md)。

0.6.1 已解决样本工具阻塞，完成 RAW／固定 VHDX 的完整 NTFS／4Kn／XTS128 合成验收，并修复残留目录索引的删除标记及 Windows 长路径索引读取。见 [实施与验收](IMPLEMENTATION-0.6.1.md)、[审核记录](REVIEW-0.6.1.md)。

0.6.2 动态 VHDX／完整 4Kn 合成验收通过，见 IMPLEMENTATION-0.6.2.md 和 REVIEW-0.6.2.md。

0.6.3 完整 4Kn 三算法 × RAW／固定／动态 VHDX 九组合验收通过，新增搜索库版本读快照补丁；见 IMPLEMENTATION-0.6.3.md 和 REVIEW-0.6.3.md。

0.7.0 当前目录跨页批量哈希／核验导出、逐项历史和清单已完成；见 [实施与验收](IMPLEMENTATION-0.7.0.md)、[审核](REVIEW-0.7.0.md)。

0.7.1 目录递归导出、schema v5 和检材级终态记录已完成；见 IMPLEMENTATION-0.7.1.md、REVIEW-0.7.1.md。后续按 PLAN-0.7.1-0.9.1.md 连续推进。

0.7.2 单文件 RAW／VHDX 物理 SHA-256、实际进度／取消及重启历史已完成，见 IMPLEMENTATION-0.7.2.md 和 REVIEW-0.7.2.md。逻辑磁盘范围已在 0.7.3 接入。

0.7.3 原始逻辑磁盘异步 SHA-256 已完成，单文件 RAW／无父链固定及动态 VHDX，九组解锁前后、独立逻辑流、实际取消／竞态及 Electron 通过；见 IMPLEMENTATION-0.7.3.md、REVIEW-0.7.3.md。

0.8.0 LovelyWinInspect 未压缩 Release、本机非管理员／一天／十阶段采集、写入失败退出码及真实报告 API／Electron 导入通过；保留 5 条错误／2 条日志缺口，不代表覆盖完整。见 IMPLEMENTATION-0.8.0.md、REVIEW-0.8.0.md。应用内采集 worker 已在0.9.0接入。

0.8.1 主机概览／20 类分页筛选／原始行详情／按需原文已完成；固定模型 181 字段、未知与异常保留，已有实际报告 API／Electron／重启通过，本轮没有新采集。见 [实施](IMPLEMENTATION-0.8.1.md)、[审核](REVIEW-0.8.1.md)。

0.8.2 目录附件包、schema v6、原生警告落盘已完成；110 文件合成、真实 22 文件包、Electron、取消／关闭／迁移及只读复核通过。见 [实施](IMPLEMENTATION-0.8.2.md)、[审核](REVIEW-0.8.2.md)。

0.9.0 桌面采集 worker、schema v7、固定程序及原生输出目录已完成；JSON／附件各一次真实桌面采集与重启、取消及迁移测试通过。原报告各 5 错误／2 缺口保留。见 [实施](IMPLEMENTATION-0.9.0.md)、[审核](REVIEW-0.9.0.md)。

## 最近审核修复

0.5.1 交付后复审确认 P1：索引就绪后旧节点的删除状态可进入哈希／导出历史。0.5.2 在就绪转换时刷新当前目录，并在文件操作前获取最新原生节点；见 [REPAIRS-0.5.2.md](REPAIRS-0.5.2.md) 和 [REVIEW-0.5.2.md](REVIEW-0.5.2.md)。旧审核及旧交付包保留。

0.3.1 追加审核确认的条目截断完整性及刷新读取竞态，已在 0.3.2 修复并通过对应复现；见 [IMPLEMENTATION-0.3.2.md](IMPLEMENTATION-0.3.2.md) 和 [REVIEW-0.3.2.md](REVIEW-0.3.2.md)。

## 已实施

| 项目 | 状态 |
| --- | --- |
| [工作台实览与研判简报](SHOWCASE.md) | 2026-12-23 在 Windows 开发网页中以合成样例预览报告字节、核对 SHA-256、筛选 4 次写入、整理 3 条引用并回跳关联记录。另行试用离线草稿。导出的[简报](showcase/report/report.md)仅含笔记和引用两个章节，已核对 HTML、Markdown 和 JSON 的 SHA-256。未执行现场采集或原生镜像验证。 |
| [仓库首页与合成演示](../README.md#快速开始) | 2026-12-23 在 Windows 开发网页中创建案件，导入[四份合成报告](demo)，按文件名计算关联并将冲突项加入调查篮。深浅主题截图来自同一快照。未加载原生子模块，未采集主机数据。 |
| 0.9.1 案件交付摘要 | 同一快照、三类哈希、原记录 SHA、离线 HTML／清单、取消及失败不成功、真实 CLI／Electron／独立 SQLite 核对；P0／P1 逐项证据与缺口分列 |
| 0.9.0 桌面采集 | 119 自有／34 原生测试通过，固定程序、阶段日志、取消、schema v7、两真实桌面闭环；14 补丁／33 文件 |
| 0.8.2 附件包 | 108 自有／33 原生测试通过，真实 22 文件包与副本一致；报告 5 错误／2 缺口保留；schema v6，13 补丁／33 文件 |
| 0.8.1 结构化报告 | 17 文件／98 自有测试通过、20 类、50／100 分页、迟到响应隔离、实际报告及只读持久化复核；5 原生错误／2 缺口保留；schema v5 |
| 0.8.0 原生采集验收 | 原生单测 32／自有 89 通过、Release 实际运行、错误退出 1、真实报告导入／重启／只读持久化通过；当前权限覆盖有 5 错误／2 缺口；schema v5 |
| 0.7.3 逻辑磁盘 SHA-256 | 原始整盘密文字节、严格读取、持久终态；九组解锁前后独立差分、实际 CLI／Electron、25 条只读持久化复核；schema v5、11 补丁／31 文件、181 条 CLI |
| 0.7.1 递归目录导出 | 504 文件跨页、嵌套／空目录、实际取消／释放、4Kn 删除文件及 Electron 重启通过；NTFS 系统文件读取失败逐项记录；schema v5 |
| 0.7.0 批量文件操作 | 原生普通文件跨页勾选、串行 SHA-256／核验导出、逐项历史与清单；实际 CLI、九组合批量及 Windows Electron、受控故障和只读持久化复核通过；schema v4 |
| 0.6.1 完整 4Kn 合成 | 独立 NTFS-3G／libbde／pytsk3／libvhdi 对照；两来源各 132 文件／264 记录，实际 Electron、竞态及回归通过；九补丁／28 文件 |
| 0.6.0 VHDX 直接解锁 | 无父链固定／动态 VHDX、NTFS／512／恢复密码；真实 CLI、独立差分、Windows Electron 与来源／竞态通过，见 IMPLEMENTATION-0.6.0.md 和 REVIEW-0.6.0.md |
| 0.5.3 外部完整样本 | BelkaCTF 6 完整 RAW／NTFS／512／XTS-AES-128，独立 libbde／pytsk3 差分、21 文件／42 记录、10 删除元数据和实际 Electron 通过；见 IMPLEMENTATION-0.5.3.md |
| 0.5.2 索引缓存修复 | 就绪后当前目录第一页刷新；BitLocker 文件操作重新查询元数据；真实 CLI、受控浏览器及 Electron 回归分列于 REPAIRS-0.5.2.md |
| 0.5.1 算法兼容验证 | CBC-128／XTS-128／XTS-256 完整 NTFS、分区分页搜索、删除项、哈希导出及重启历史；独立字节比对与 Electron 流程通过，见 BITLOCKER-COMPATIBILITY.md |
| 0.5.0 BitLocker 分区闭环 | RAW／NTFS、48 位恢复密码、异步取消、分区索引／搜索、稳定来源及历史定位；自有合成样本与 Windows Electron 验证，见 IMPLEMENTATION-0.5.0.md 和 REVIEW-0.5.0.md |
| 0.4.0 iOS 解锁闭环 | 加密备份解锁／取消、原始及逻辑视图、稳定来源、搜索／定位／哈希／核验导出及重启历史；合成样本及 Windows Electron 验收通过，见 IMPLEMENTATION-0.4.0.md |
| 0.3.2 搜索修复 | 读取器上限传递至分页及索引；旧目录索引重建；刷新期间浏览明确忙碌且不取消搜索；关键真实 CLI 及 Windows 界面流程通过 |
| 0.3.1 命中文本及审核修复 | 按已保存 UTF-8／UTF-16LE 编码显示命中窗口；原生目录发布前核验身份、淘汰过期根索引及失败会话收束，见 IMPLEMENTATION-0.3.1.md |
| 0.3.0 原生搜索 | 文件名、UTF-8／UTF-16LE 单关键词、案件与索引准备、原生取消／分页／历史、字节定位及后续文件操作；schema v4，见 IMPLEMENTATION-0.3.0.md |
| 两个上游固定提交 | 已获取并盘点 |
| LovelyCarve 插件 gitlink | 已锁定并获取 |
| 后端和 CLI 生成矩阵 | 已生成，全部能力仍标记 inventoried |
| Windows 采集及处置公开函数盘点 | 已生成，不等于全部业务子项已经核查 |
| Electron 隔离桥接与 Vue 主界面 | Windows 真实桌面流程已验证隔离、IPC、SQLite、目录读取和 SHA-256 |
| SQLite 案件和逻辑检材 | 已实现 |
| 只读目录分页及范围预览 | 已实现 |
| 流式 SHA-256 和取消任务 | 已实现 |
| ScanReport 导入 | 已实现顶层校验、原始报告保存、哈希与案件隔离 |
| CLI 协议 v3 适配 | 已实现协议级行为；固定 CLI 的握手、打开逻辑检材、目录枚举、范围读取通过真实验证 |
| 大整数 JSON 边界 | 不安全整数转十进制原字符串，避免大小／偏移损失精度 |
| 原生检材工作台 | Windows 真实 CLI 及 Electron 原生流程通过；合成目录、FAT12、NTFS、iOS 及 BitLocker 等范围分列于各版本验证记录和兼容矩阵 |
| Windows 工程脚本 | 修复路径分隔符、Python UTF-8、Git blob 哈希跨平台一致性；补充无 Git 源码包打包支持 |
| 五项审查修复 | Windows 句柄边界补丁、持久指纹、会话代次、删除标记、根目录重开均已实现并通过对应验证；见 REPAIRS-0.1.1.md |
| 工作区迁移 | schema v2；v1 先生成完整 SQLite 快照，再事务迁移；WAL 数据及失败回滚已有测试 |
| 0.1.2 复审修复 | 普通目录／iOS 控制文件固定创建时的规范根；手动重开先释放旧会话；根替换、无错误重开与切换检材测试通过，见 REPAIRS-0.1.2.md |
| 0.1.3 打开身份绑定 | 目录返回实际根句柄的路径、设备号和文件 ID，与登记指纹比较；Windows 根句柄保持至会话释放，见 REPAIRS-0.1.3.md |
| 0.1.4 iOS blob 越界修复 | blob 的普通、范围、流式读取与缺失大小回退使用已验证的同一句柄；真实 CLI 的明文／无 Size junction 复现拒绝，见 REPAIRS-0.1.4.md |
| 0.2.0 原生文件闭环 | 单文件 SHA-256、核对导出、真实进度、取消、历史来源记录；实际目录／FAT12／NTFS／iOS 及 2 GiB 合成文件验证，见 IMPLEMENTATION-0.2.0.md |
| schema v3 | 原生文件操作结果落盘；v1／v2 完整备份、含 WAL 迁移、失败回滚和重启查看通过 |
| 本地功能扩展 | 原始 CLI 基线 174 条；文件任务、iOS、搜索及 BitLocker 共六条本地扩展，实际 180 条；十补丁独立记录，单列 localExtensions |
| 0.2.1 审核修复 | Windows 导出父目录与祖先句柄固定、目录身份绑定；释放响应代次隔离，真实 CLI 越界复现及延迟界面用例通过，见 REPAIRS-0.2.1.md |

## 尚未完成

- 全量镜像／文件系统／加密／恢复能力与新工作台的接入和验收。
- 现场处置、完整原生权限与驱动测试（桌面采集 worker 已接入，真实 EVTX 未验收）。
- SQLite、Realm、Office、音视频等原生类型预览。
- ZIP 证据包导入与附件内容解析（原生目录附件包已完成）。
- 内存现场采集；EX05 当前交付范围为离线分析。智能辅助见本页 EX06。
- 持久任务队列、崩溃恢复、完整迁移与安装分发。

## 当前运行边界

BitLocker 接入 RAW 与无父链固定／动态 VHDX／NTFS、恢复密码和所选分区搜索。0.6.3 已完成合成 NTFS／4096 扇区的 CBC128／XTS128／XTS256 × 三种来源九组合独立差分及实际 CLI／Electron 验收；0.7.0 增加九组合各三个文件的批量操作验收。512 三算法及 BelkaCTF 6 公开 RAW／动态 XTS128／512 样本另列。六算法 × 512／4096 读者向量不替代其他完整文件系统／算法验收。Windows 创建的真实 4Kn、其他凭据、差分父链仍未验收；释放、重开或重启后需重新解锁。0.7.1 升至 schema v5。

逻辑目录每次最多枚举 20 万项，超过则明确报错。单次预览最多 64 KiB；超过安全整数的逻辑文件偏移明确拒绝，不进行有损转换。符号链接不跟随。Report JSON 上限 32 MiB，导入仍验证固定版本顶层结构；0.8.1 为已知嵌套字段提供类型投影与异常提示，不将它作为所有字段严格导入校验或采集真实性验证。

iOS 解锁状态只在当前会话有效，释放、重新打开或重启后需再次输入密码。原始视图与解锁逻辑视图区分，历史来源保留；密码不主动持久化，JavaScript 字符串不承诺物理清零。密钥派生取消需等待原生确认，索引不完整仍拒绝完整成功。

任务运行态保留在内存，不提供重启续跑；原生文件操作终态及来源保存在 SQLite，可按案件／检材分页查询。UI 的目录筛选仅作用于当前页，不宣称全局检索。Windows 桌面开发入口已验证，不等于安装包、干净机器、驱动或写入监测验收。

原生入口仅接受普通文件／目录，最多四个独立会话，不开放物理设备、任意命令、挂载或处置。每份检材同时一个长任务，单文件及当前目录跨页普通文件的批量 SHA-256／核验导出已接入；目录递归导出已在0.7.1、物理源文件及原始逻辑磁盘哈希已在0.7.2／0.7.3接入；0.10.0支持同一原生检材跨目录手动勾选。批次串行，重启只保留已执行项历史，不续跑。原生目录 total 可能未知，truncated 不完整标记可见；目录读取器保留 25 万条内部条目上限（含合成根等记录），触顶导致遗漏时搜索明确拒绝完整成功。节点使用有界 LRU；证据源或视图变化明确报错，不能据此作证据不存在结论。

原生源指纹只进行元数据核验，不默认读取整份镜像做哈希。旧记录首次建立指纹时保留 legacy 标记；历史一致性未知。变更后的源不能沿用旧指纹，可恢复原源或以新路径登记。Windows 目录补丁验证实际根身份及读取句柄的最终目标；会话期间根目录不能改名／删除，需先释放会话。其他平台没有计为同等级句柄验证通过。镜像文件仍使用原有元数据策略，本轮没有实现所有容器的打开句柄身份绑定。

## 下一个可验收增量

0.6.2 动态 4Kn、0.6.3 完整三算法九组合和 0.7.0 批量普通文件操作已完成。后续优先独立验收 Windows 创建的真实 4Kn 样本；目录递归导出已在 0.7.1 完成，物理文件／原始逻辑磁盘哈希分别在 0.7.2／0.7.3 完成；0.8.0 原采集器构建与本机只读验收已完成，0.8.1 结构化报告浏览已完成，0.8.2 目录附件包已完成，0.9.0 桌面采集 worker 已完成，0.9.1案件交付摘要和总体复核已完成；后续按P0-P1-REVIEW-0.9.1.md明确的未验收项继续推进。

0.4.0 加密 iOS 备份最小解锁闭环已实施并复审，见 [IMPLEMENTATION-0.4.0.md](IMPLEMENTATION-0.4.0.md)。其余加密格式和完整 iOS 矩阵仍待逐项接入、验收。


0.2.0 审核的两项最小修复已在 0.2.1 完成，实施及验收见 REPAIRS-0.2.1.md。

1. 接入原生文件名／内容搜索、命中偏移和定位，并逐项记录差分结果。
   本轮最小范围已接入并验证，见 IMPLEMENTATION-0.3.0.md；完整搜索 LC11 的其余能力继续待办。
2. 扩展容器／文件系统样本及异常样本，继续接入其他加密格式解锁；iOS 最小入口已完成，不据代表性样本宣称全部格式已验收。
3. 扩展 ScanReport 嵌套 schema 与证据包附件导入。
4. 原采集器无界面构建／实际运行已在 0.8.0 验收；桌面worker已在0.9.0接入；原生GUI和权限矩阵继续分开验证。

具体运行证据见 VERIFICATION.md，长期工作按 PLAN.md 执行。

