# 复现验收与发布限制

**0.10.0 开发构建 · 2026-12-02。当前不放行正式 Windows 发布。** [验收总表](acceptance/REPORT.md)计算当前可核验的正式场景；下文另列平台限定实测、历史回执和源码接入。三种证据不能互换。

## LovelyCarve：逐项入口已映射，完整环境矩阵仍开放

- **153 个注册能力**：桌面逐项操作路径、替代入口及平台范围见 [LC-001～153 台账](STATUS.md#u2-能力矩阵接入台账153-个注册编号)；[原生入口对照](acceptance/LC-ENTRY-MAP-0.10.0.md)同时索引 27 条独立 CLI 和 7 条本地扩展，三类分开计数。台账平台档位为 123 项双平台、9 项 Windows、1 项 Linux、20 项限定。原 CLI 目录 174 条，叠加本地扩展后 181 条。
- **双平台与 Windows 证据**：Linux 合成原生差分／Electron，与历史 Windows x64 Release CLI／Electron 45.0.0 的 4A 等复验，涉及浏览、索引、搜索、时间线、恢复、导出、结构化预览及插件等限定样本。11 月 30 日校准有 92 项从仅 Linux 调整为双平台。独立 VM-2 在 Windows 11 10.0.26100／Dokany 2.0.6.1000 验收 9 项物理盘枚举和只读挂载／共享：合成卷读回一致、写入拒绝、释放／关案／退出清理均有历史记录。历史 Windows 原日志未随当前 Linux 工作副本交付，不把这些测试重新绑定到新的 Windows 二进制。
- **27 条独立 CLI**：[逐条结果](acceptance/LC-NATIVE-CLI-0.10.0.md)为 Linux CLI 1.2.0 的 26 条直接和 1 条间接实测（`sessions serve` 由 `sessions open` 启动）。TTY 交互、MCP 客户端和本轮 Windows CLI 不在该证据范围。
- **限制**：LC-131 的 Windows 原盘符映射正例未验；LC-111／112 仅通过轻量构建的禁用错误；LC-137／150 有平台／已加载状态限制。真实 Windows 4Kn、差分父链、更多加密凭据与格式、真实坏区和复杂文件系统仍需样本；合成格式验证不能外推。固定 CLI 在打开原生案件时的 Docker 上下文限制，以及大 USN 截断标记的固定／候选差异继续保留。

## LovelyWinInspect：按来源、权限和构建验收

[WI01～WI14 盘点](acceptance/WI-INVENTORY-0.10.0.md)的 401 行是行为分类，旧台账另有 413 个固定子项、129 处 UI 引用和 114 个公开函数；各口径不累加。下表按当前实现与实际证据更新盘点中的历史状态。

| 能力 | 当前路径与验证边界 |
| --- | --- |
| WI01 主机、WI02 进程、WI03 网络 | W1 报告／逐源诊断已有普通令牌 VM；W2 第 2 批扩展主机、签名／进程、DNS 来源，只有合成与 Windows 目标类型检查。WI02 按需模块已接入只读检视，实际 Windows 查询待验。 |
| WI04 持久化、WI05 账户、WI06 事件 | 受控 VM 有账户及持久化快照、任务 XML 和 9 份 EVTX；Security 拒绝是 `partial`，不算完备。W2 新分支与管理员实源未验。保存 EVTX 的限定差分属历史独立候选，不替代默认端。 |
| WI07 文件、WI08 注册表、WI09 基线 | 保存记录可浏览；W2 第 2 批已接实际诊断生产者，尚待新版 Release 与普通／管理员矩阵。仅已加载 hive；不运行会写外部目录的 `secedit`，显式保留未知。 |
| WI10 研判 | W3 对保存快照用原始参考时钟生成独立研判与时间线；Windows x64 合成闭环具历史证据，原报告不变。不是重新扫描或重新跑基线。 |
| WI11 文件管理、WI12 导出与标注 | WI11 按需目录、限额搜索、文本／十六进制／PE 在 Linux 合成验证；Windows 实机待验。W3 JSON／HTML／CSV 重导出在旧锁定 Worker 上实测；独立标注已接入且原报告不变，含标注的新版 Windows 原生导出待验。 |
| WI13 无界面 | W1 Worker 在 VM-1B Windows x64 普通令牌切换为生产默认，旧版显式回滚验证过；不自动退回。本轮重新锁定含 W2 第 2 批和 WI02／WI11／WI12 的 Worker。Windows x64 已核对能力声明并用合成报告通过真实 W3 离线研判；按需检视用合成端口，实际数据源仍待专用环境复验。 |
| WI14 处置 | W4 默认拒绝，独立 Response 程序与生产端口已有只读探针和合成闭环；VM-3B 管理员真机矩阵 **0／19 未运行**。离线报告、普通采集 Worker 和独立采集端都不能发出处置。 |

**W1–W4 证据入口**：[W1 Worker 与 W2／W3 协议](acceptance/WI-W1-WORKER-PROTOCOL.md) · [W4 授权与审计](acceptance/WI-W4-RESPONSE-PROTOCOL.md) · [版本与环境记录](STATUS.md)。**独立采集端**已有 Windows x64 Console PE 交叉构建及 [Linux Electron 合成包导入回执](acceptance/receipts/p0-10-collector-import-linux-20261130.json)；未组装完整发布 ZIP，未在目标 Windows 执行便携采集。需用新版锁定 Worker 组包并实测通过、部分完成、取消和缺件拒绝。包结构见[采集端说明](../apps/collector/README.md)。

<a id="自主扩展linux-已有闭环windows-待配对复验"></a>

## 自主扩展：Linux 与 Windows 合成证据

2026-12-02 Windows x64 的桌面复验范围与跳过项见[本轮状态](STATUS.md#2026-12-02--windows-x64-标准版与独立采集端候选)。下表保留 Linux 证据范围。Windows 自动工作流用新版固定 Worker 对合成 ScanReport 执行 W3，关联因只有一份独立报告来源标为部分完成，调查草稿仍生成；原报告字节不变。

| 模块 | 实测与下一步 |
| --- | --- |
| EX01 [微信离线分析](acceptance/EX01-EX04-WECHAT-WORKFLOWS.md) | Linux／WSLg Electron 45.0.0 用合成目录及 ext4 验证 PC 微信限定布局、密钥拒绝、分析副本、定位及导出，原件摘要不变。Windows helper、4.x 布局和桌面链路待复验。 |
| EX02 [综合研判](acceptance/EX02-SYNTHESIS.md) | Linux／WSLg 两个合成 NTFS 与 WI 报告，验证精确时间归并、未知时区、关联冲突、引用、导出和迟到响应丢弃。Windows 需配对支持只读 `timeline get` 参数的 CLI。 |
| EX03 [调查工作区与报告](acceptance/EX03-INVESTIGATION-REPORTS.md) | Linux／WSLg 通过调查篮、跨来源回跳、笔记、三种导出及清单、重启，原件不变。离线报告需在原案件用定位码回跳；Windows 待桌面闭环。 |
| EX04 [自动工作流](acceptance/EX01-EX04-WECHAT-WORKFLOWS.md) | Linux／WSLg 验证微信流程、取消、重开及 NTFS 初筛；已导入 WI 报告后，Linux 的 W3 步骤因平台受限失败，依赖步骤跳过。Windows x64 须用锁定 W3 Worker 验证研判、关联与草稿。 |
| EX05 [离线内存分析](USER-GUIDE.md#检查离线内存镜像) | Linux 合成验证 RAW／LiME／ELF64 Core／PAGEDU64／PAGEDUMP、ASCII／UTF-16LE、精确地址与取消。WI 报告、独立进程数组和定位矛盾的结果均被拒绝；原始镜像内的报告片段仍可检视。内置 IOC 对照 WI 记录及合成 NTFS 文件的实算摘要，哈希文本命中只列为弱线索。真实 Volatility 3 2.28.2 验证探针及缺符号拒绝；真实 LovelyCarve 1.2.0 对合成磁盘和镜像验证 LC-107。[WSLg Electron 45.0.0 回执](acceptance/receipts/ex05-memory-desktop-linux-20261201.json)覆盖内置及合成 Volatility 分析、取消、入篮回跳、研判、带清单导出、重启与 680 px 深浅主题。休眠格式仅识别签名；带匹配符号的真实镜像、大镜像负载和 Windows x64 未验。 |
| EX06 [受控智能辅助](USER-GUIDE.md#用智能辅助起草调查笔记) | Linux 验证固定摘要与脱敏、回环 HTTP、外部模式的本机 TLS 测试端点、逐次确认与重放拒绝、取消、超时、响应上限、非 JSON、伪造引用、失效引用与草稿损坏拒绝。重开后复核笔记与来源信息留存；合成检材和原 WI 报告 SHA-256 不变。[WSLg Electron 45.0.0 回执](acceptance/receipts/ex06-assistant-desktop-linux-20261201.json)：离线与回环各完成三类草稿、编辑和采纳，任务建议可转入 EX04 而不启动任务，外发确认可取消。680 px 深浅主题零横向溢出、零页面异常。未向公网发送案件数据；真实模型质量与 Windows x64 未验。 |

EX06 复验：`pnpm check` 构建后运行 `pnpm test:assistant:desktop`。协议 peer 只在 `tests/assistant-peer.ts`；`tests/assistant.test.ts` 的远端正例使用临时证书与回环 TLS，不需外部服务或真实凭据。该正例需要 OpenSSL 命令及支持测试 CA 的 Node；缺少时单列跳过。

EX05 复验：运行 `pnpm check`，再运行 `pnpm test:memory:desktop`。要在测试中启用真实引擎，将 `MAILUO_EX05_REAL_VOL` 和 `MAILUO_EX05_REAL_LC` 分别指向本机 Volatility 与固定 LovelyCarve CLI，并将 `MAILUO_FIXTURE_PYTHON` 指向含 cryptography、PyCryptodome 的夹具环境。桌面冒烟始终使用合成 Volatility peer。

## Windows 装配配置与正式验收

[发布操作手册](RELEASE-RUNBOOK.md)区分标准、完整、独立采集端三档。[Windows x64 构建回执](acceptance/receipts/windows-x64-distribution-build-20261202.json)记录标准档原生程序、Electron 原始包和全部标准输入的 SHA-256，以及导入 DLL 审计。独立采集端桌面闭环使用合成 Worker 和报告验证，未运行真实现场采集。以下正式门槛不变。

## 正式 Windows 发布前的外部清零清单

| 阻断项 | 完成条件 |
| --- | --- |
| 签名安装包与分发（P0-04／P1-12） | 构建并验证签名 Windows x64 安装包、便携包和完整功能包；锁定 CLI、Worker、Response、插件宿主、微信 helper、驱动和运行库。验证独立采集端完整 ZIP；保留对应源码、第三方许可、版本清单和产物摘要。 |
| 干净 Windows 10／11（P0-04／P0-08／P1-12） | 在无开发工具的干净系统记录安装／首启、离线预览、挂载读与拒写、插件、独立采集、正常卸载、升级和回退。按目标支持范围另验 Server、令牌及通道。 |
| VM-3B 提权处置（P0-10／WI14） | 由获授权操作者在可回滚、无宿主共享的隔离 Windows VM，用当前锁定程序和专属测试对象验完 19 项，保存前后状态、身份变化拒绝、限制、审计及恢复回执。 |
| QR／OCR 完整构建（P0-04／LC-111、112） | 按固定上游完整配方准备模型、OpenCV contrib 与匹配依赖。在目标 Windows 用已知 QR／文字样本及异常样本从生产桌面验证启用态；保留轻量构建禁用行为。 |
| 修复后 Windows 八小时浸泡（P0-09） | 用当前目标构建完成 8 小时／240 轮，记录私有驻留趋势、P95、取消、子进程与临时文件清理。[Linux 40 轮诊断回执](acceptance/receipts/p0-09-soak-linux-20261130.json)显示修复后斜率下降、主进程仍为正，不替代阈值及 Windows 复验。200 GiB 与跨卷／异盘等仍按原指标验收。 |

封包还需交接设计／组件规范、样本清单、性能证据、迁移与回退及演示材料；以 [PLAN §18](PLAN.md#18-最终交付清单与完成标准) 和[原场景计划](acceptance/SCENARIO-PLAN.md)核对。`pnpm acceptance:check` 通过表示台账结构和可用证据一致；`pnpm acceptance:release` 当前退出 **2**，必须补齐当前证据及原门槛后才能放行。
