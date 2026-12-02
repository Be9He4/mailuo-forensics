# 脉络智证

Windows 优先的一体化电子数据取证工作台。主应用采用 Electron、Vue、TypeScript 和 Node.js；原生取证通过固定版本引擎接入。

当前工作树为 0.10.0 开发中，最新封存版为 0.9.5。用户已确认推进全项目全部 P0／P1 能力与环境验收，目前尚未完成。见 [全项目验收计划](docs/PLAN-P0-P1-FULL-ACCEPTANCE.md)、[开发状态](docs/STATUS.md)、[P0／P1 复核清单](docs/ACCEPTANCE-GATES-0.9.5.md) 和 [完整计划](docs/PLAN.md)。

在案件概览点击“生成交付摘要”，查看同一快照的分类、状态和未完成项，再选择目录导出 summary.json／summary.html／manifest.json。只输出摘要与原记录引用，保留完整身份与路径，不复制报告、附件或检材；真实摘要保持私有。源文件／原始逻辑盘／单文件哈希分列，旧记录缺口明确保留；见 [实施](docs/IMPLEMENTATION-0.9.1.md)、[审核](docs/REVIEW-0.9.1.md)。

## 交付文档

- [用户手册](docs/USER-GUIDE.md)：登记和保护检材、定位来源、采集／处置授权、调查与报告。
- [开发与扩展手册](docs/DEVELOPER-GUIDE.md)：层次、固定引擎、LPP v2、验证与扩展。
- [复现验收与发布限制](docs/PARITY-REPORT.md) · [验收总表](docs/acceptance/REPORT.md)：逐项证据、已知缺口及正式放行条件。

## 已实现

- 0.9.0 接入本机 Windows 采集 worker：固定程序、默认一天／JSON、可选附件及 EVTX、取消、阶段日志及 schema v7 历史。仅 JSON／普通附件各一次真实桌面验收通过，真实 EVTX 未验收；见 [实施](docs/IMPLEMENTATION-0.9.0.md)、[审核](docs/REVIEW-0.9.0.md)。

- 0.8.2 增加原生目录附件包、逐项大小／SHA 核验、不匹配副本保留、原生警告落盘和 schema v6；真实 22 文件包及 Electron 验收通过。采集报告仍有 5 错误／2 缺口，见 [实施](docs/IMPLEMENTATION-0.8.2.md)、[审核](docs/REVIEW-0.8.2.md)。

- 0.8.1 增加主机概览、20 类报告分页筛选、原始行详情与按需 JSON；保留未知字段、精确整数、源时间及采集缺口。复用已有实际报告验收，没有新采集，见 [实施](docs/IMPLEMENTATION-0.8.1.md)、[审核](docs/REVIEW-0.8.1.md)。

- 0.8.0 完成原采集器 Release、本机一天实际采集、JSON 写失败退出码及真实报告导入／重启验收；原始数据仅在私有运行目录，当前权限下有 5 条错误／2 条日志缺口。应用内采集 worker 继续待办，见 [实施](docs/IMPLEMENTATION-0.8.0.md)、[审核](docs/REVIEW-0.8.0.md)。
- 0.7.3 增加原始逻辑磁盘异步 SHA-256，与物理源文件范围分列；单文件 RAW／无父链固定及动态 VHDX 的实际 CLI／Electron、九组独立对照及重启历史通过，见 [实施](docs/IMPLEMENTATION-0.7.3.md)、[审核](docs/REVIEW-0.7.3.md)。
- 0.7.0 增加当前目录跨页普通文件批量哈希、核验导出和逐项清单／历史；真实 CLI、九组合批量及 Windows Electron 验收通过，见 [实施](docs/IMPLEMENTATION-0.7.0.md)、[审核](docs/REVIEW-0.7.0.md)。

- 0.6.3 完整 4Kn 三算法 × RAW／固定／动态 VHDX 九组合，真实 CLI、Electron 及落盘复核通过；见 [实施](docs/IMPLEMENTATION-0.6.3.md)、[审核](docs/REVIEW-0.6.3.md)。

- 0.6.1 完成 RAW／固定 VHDX 的 NTFS／4Kn／XTS128 合成闭环，修复残留目录索引删除标记和 Windows 长路径索引读取；见 [实施与验收](docs/IMPLEMENTATION-0.6.1.md)、[审核记录](docs/REVIEW-0.6.1.md)。

- 0.6.0 支持无父链固定／动态 VHDX 直接解锁；完整 NTFS／512、恢复密码、独立差分及实际 Electron 通过，见 [实施与验收](docs/IMPLEMENTATION-0.6.0.md)、[审核记录](docs/REVIEW-0.6.0.md)。

- 0.5.3 完成 BelkaCTF 6 外部完整 XTS-AES-128／RAW／NTFS／512 字节扇区验收；21 个普通／删除文件、独立参照、真实 CLI／Electron 与重启历史通过，见 [实施与验收](docs/IMPLEMENTATION-0.5.3.md)、[复审](docs/REVIEW-0.5.3.md)。

- 0.5.2 修复 BitLocker 索引就绪后旧目录和文件操作元数据缓存；见 [修复与验收](docs/REPAIRS-0.5.2.md)、[复审记录](docs/REVIEW-0.5.2.md)。

- 0.5.1 完成 AES-128-CBC、AES-XTS-128／256 的完整 NTFS／512 字节扇区流程验证；[兼容矩阵](docs/BITLOCKER-COMPATIBILITY.md)、[实现与验收](docs/IMPLEMENTATION-0.5.1.md)、[审核记录](docs/REVIEW-0.5.1.md)。

- 0.5.0 BitLocker RAW／NTFS 分区恢复密码解锁、分区搜索、来源、历史及文件操作；见 [实现与验收](docs/IMPLEMENTATION-0.5.0.md)、[审核记录](docs/REVIEW-0.5.0.md)。

- 0.4.0 加密 iOS 备份解锁：密码解锁／取消、逻辑视图、稳定来源、搜索定位、哈希／核验导出及重启历史；见 [实现与验收](docs/IMPLEMENTATION-0.4.0.md)、[复审记录](docs/REVIEW-0.4.0.md)。
- 0.3.2 搜索完整性及刷新竞态修复：见 [实现记录](docs/IMPLEMENTATION-0.3.2.md) 和 [审核记录](docs/REVIEW-0.3.2.md)。
- 0.3.1 命中文本预览及目录索引竞态修复：见 [实现记录](docs/IMPLEMENTATION-0.3.1.md) 和 [审核记录](docs/REVIEW-0.3.1.md)。
- 0.3.0 原生搜索：文件名包含、UTF-8／UTF-16LE 单关键词、案件／索引准备、进度取消、分页历史、字节定位及后续文件操作；见 [实现与验证](docs/IMPLEMENTATION-0.3.0.md)。

- 0.2.1 审核修复：Windows 导出父目录与祖先路径固定、实际目录身份核对；释放响应按请求代次隔离。复现、回归和交付说明见 [修复记录](docs/REPAIRS-0.2.1.md)。
- 独立设计的深浅主题工作台：案件概览、检材分析、采集报告、能力矩阵及任务抽屉。
- SQLite 案件及检材登记持久化，不复制源文件。
- 逻辑目录只读浏览、分页、文本及十六进制范围预览、流式 SHA-256 任务与取消。
- LovelyWinInspect ScanReport 顶层校验、原始 JSON 及未知字段保留、源文件哈希与案件隔离。
- LovelyCarve 协议 v3 进程适配：UTF-8 分帧、请求关联、错误、超时及会话关闭。
- 原生检材登记与工作台接入：固定 CLI 打开、游标目录分页、范围读取、原始元数据与来源、释放和重开会话；各格式仍需单独验收。
- 0.1.1 修复：Windows 原生文件句柄边界、持久化源指纹、会话代次隔离、删除状态显示、失败后从根重新打开；v1 工作区先备份再迁移至 v2。
- 0.1.2 修复：固定目录对象创建时的规范根路径；手动重开先关闭旧会话，正常会话新增文件后也能刷新。
- 0.1.3 修复：目录会话返回实际根句柄的路径和文件身份，与登记指纹比较；拒绝打开阶段替换来源。Windows 保留根句柄至会话释放。
- 0.1.4 修复：iOS blob 的普通、范围、流式读取及缺失大小回退使用经过边界核验的同一句柄，拒绝 blob 子目录 junction 越界。详见 [本轮修复记录](docs/REPAIRS-0.1.4.md)。
- 0.2.0 增量：原生单文件 SHA-256、带输出回读核对的导出、真实字节进度和取消、按案件／检材持久查看结果；schema v3 升级前完整备份。详见 [实施与验收](docs/IMPLEMENTATION-0.2.0.md)。
- 固定源码盘点：153 个后端注册入口、174 项 CLI 目录、27 项原生 CLI 及 7 项替代映射；Windows 模块公开函数另列。

目录适配器是独立 Node 能力，不等于镜像解析已完成。报告导入不等于 Windows 现场采集已完成。矩阵中的“已盘点”不等于验证通过。

## 启动

要求 Node.js 24 或更高、pnpm 11.25.0。生成源码盘点需 Python 3.11 或更高；首次恢复上游源码需 Git 及网络。

```bash
pnpm install --frozen-lockfile
pnpm run doctor
pnpm dev
```

桌面开发运行 Electron。Linux Cloud 无图形环境时，可启动同一真实应用服务的浏览器验证入口：

```bash
pnpm dev:web
```

访问本机 `http://127.0.0.1:5173`。网页入口仅用于开发验证，文件路径指向运行服务的机器，不是浏览器所在设备。服务默认只监听回环地址，不是公网部署。Electron 正式使用隔离 preload 和 IPC，不依赖 HTTP 服务。

发布构建：

```bash
pnpm build
pnpm start
```

准备 Windows 候选包：按[发布操作手册](docs/RELEASE-RUNBOOK.md)构建并锁定原生产物，再运行 `pwsh -File scripts/build-release-windows.ps1`。Linux 可运行 `python3 tests/release_assembly_test.py` 排练三个档位；签名与干净 Windows 安装仍须另行验收。

## 固定上游

源码包若未附带上游 Git 工作树，运行：

```bash
python3 scripts/bootstrap_upstream.py
pnpm inventory
```

Windows 如使用 `python` 命令，可用它代替 `python3`。既有非 Git 目录、错误提交和未提交修改不应通过脚本强制覆盖。

LovelyCarve 的构建遵循其自己的 AGENTS.md 与 just 配方。默认探测其 debug CLI，或通过 `MAILUO_LC_CLI` 指定已构建的真实 CLI。程序不会下载未知二进制或伪造引擎在线状态。

固定提交及两套上游各自的顺序补丁记录于 [baseline.lock.json](baseline.lock.json)；bootstrap 按来源顺序应用，盘点与逐阶段重放核验哈希。原始 174 条 CLI 与本地七条扩展分列，当前实际构建 181 条。源码包需恢复固定上游并重新构建匹配 CLI；详见 [原生构建](docs/BUILD-NATIVE.md) 和 [0.5.0 说明](docs/IMPLEMENTATION-0.5.0.md)。


## 验证

```bash
pnpm check
pnpm test:ui
pnpm test:desktop
```

UI 测试需 Playwright 浏览器，可运行 `pnpm exec playwright install chromium` 安装。受限 Cloud 可通过 `MAILUO_TEST_CHROMIUM` 指定本地兼容 Chromium。上述常规测试使用明确的合成文件；协议 peer 仅存在于 tests，不在产品中使用。原生采集器的显式 live 验收使用本机实际数据，说明见下文。

`pnpm check` 覆盖模块边界、类型、真实文件及数据库测试、协议异常测试和构建。Windows 现场行为、挂载、OCR、各镜像格式和原生引擎的全面验收仍是独立工作。

台账自检用 `pnpm test:acceptance`、`pnpm acceptance:check`；桌面构建后运行 `python3 scripts/verify-release-readiness.py`。正式发布仍要求 `pnpm acceptance:release` 返回 0；当前退出 2，缺项见[发布限制](docs/PARITY-REPORT.md)。

## 数据与边界

Electron 工作数据默认在应用 userData 下；网页开发默认为 `.mailuo`，可用 `MAILUO_DATA_ROOT` 配置。逻辑检材根与工作目录不能相互包含，符号链接不跟随。首版目录枚举上限 20 万项，预览单次最多 64 KiB，报告导入最多 32 MiB。

任务运行态保留在进程内，不提供重启续跑；原生文件操作的已完成／失败／取消记录及当次来源保存在 SQLite，重启可查看。现场处置默认关闭；独立授权端口有合成与只读实测，提权真机矩阵待验。导入报告中的 PID、文件和服务不会在分析机上执行。

工作台的“打开原生检材”入口支持普通镜像文件或逻辑目录，依赖本机真实 CLI。没有 CLI 时明确失败，不登记成功或退回目录适配器。每份检材使用独立会话，最多同时四份；每份同时一个长文件任务。现已接入打开、枚举、预览、单文件 SHA-256 与导出，任务显示读取／写入和核对输出阶段，可取消。导出选择普通文件路径，拒绝覆盖已有目标、写入登记证据根及目标备用数据流。结果位于“文件操作记录（当前检材）”；原生节点 ID 不能作为宿主路径或重启后的读取入口。

原生源登记保存文件身份、大小和高精度修改时间；目录仅保存根身份。重开时元数据变化会报 `SOURCE_CHANGED`，不会更新旧指纹。元数据匹配不等于内容哈希验证通过。旧登记首次打开自动建立当前指纹并提示历史一致性未验证。工作区首次从 v1 升级时生成 `workspace.v1-backup-*.sqlite`，备份包含已提交的 WAL 数据。

当前 schema v4 保留 v3 文件操作记录并新增搜索摘要；v1／v2／v3 升级前保存一次对应版本的完整 SQLite 备份，再事务迁移。内容命中仍由原生案件保存，按上游规则保留最近 20 次；文件名历史保存查询条件。单文件哈希记录的是当次计算值和时间；导出回读匹配才记录输出验证时间，不能据此标记整个镜像已验证。历史记录不会自动重验当前源。加密 iOS 任务已在真实 CLI 解锁子会话验证，工作台解锁入口仍待接入。

构建真实 CLI 后，可运行 `pnpm test:native` 和 `pnpm test:native-app`。后者验证合成目录／FAT12、固定上游 NTFS 夹具、iOS 样本和 2 GiB 文件任务；覆盖范围按用例单列。设置 `MAILUO_LC_CLI` 后，`pnpm test:desktop` 追加真实原生 UI 流程。Windows 构建入口及当前验收见 [原生构建](docs/BUILD-NATIVE.md)。

## 许可与来源

自有代码采用 AGPL-3.0-only。保留两个上游项目的独立署名、固定版本与许可；复用范围见 [第三方说明](THIRD_PARTY_NOTICES.md)。上游代码没有被宣称为自主解析器成果。

## 原生采集器验收（Windows）

使用已安装的 Rust／MSVC 和固定依赖锁构建未压缩 Release：

```powershell
pwsh -NoProfile -File scripts/build-wininspect-windows.ps1
```

以下是显式本机实际采集验收；当前权限、一天、全部十阶段，并另跑一次输出失败复现。原始报告、日志、数据库和截图仅存 `.work/wininspect-<版本>-<运行标识>/`；`artifacts/` 仅脱敏摘要。先完成 live，再运行实际报告的桌面导入验收：

```powershell
pnpm test:wininspect:live
pnpm test:wininspect:desktop
```

默认 `pnpm check` 不启动现场采集。0.8.0 实测原生 32／自有 89 项通过，实际报告保留 5 条错误／2 条日志缺口；应用内采集 worker、附件及类型化分页浏览继续待办。完整范围见开发状态及本版实施记录。
