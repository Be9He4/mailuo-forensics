# 桌面工作台体验与设计系统分阶段改进计划（0.10.0）

编制日期：2026-11-24  
依据快照：`.impeccable/critique/2026-11-24T02-31-30Z__apps-desktop.md`（双代理独立评审基线分：**24 / 40 · Acceptable**）  
适用范围：`apps/desktop/`、`vite.config.ts` 及受界面定位器影响的 `tests/`、`scripts/smoke-*.ts`

---

## 1. 推进原则与架构红线

1. **零后端语义损耗与边界不变**：严格维持 `renderer → bridge → application → port → adapter` 单向依赖；不改动固定上游（`LovelyCarve` / `LovelyWinInspect`）源码、补丁锁 `baseline.lock.json` 或 `workspace.sqlite` 既有 schema v10 数据语义。
2. **证据只读与诚实披露**：所有视觉收口不得弱化原始检材只读标识、64 位十进制无损展示、多源时间戳角色（如 `$FILE_NAME(MFT)` 与 `$FILE_NAME(索引)`）、结构化 `SourceRef` 以及截断／坏区／权限缺口提示；未在 Windows 实机复验的显示缩放或交互项必须如实标记。
3. **风险从低到高、冒烟兼容先行**：先完成**不改变现有冒烟脚本按钮/标签选择器**的对比度、无障碍语义、弹窗统一、运行态修复与术语澄清（阶段 U1–U2），再推进布局减负与导航归并并同步更新对应冒烟脚本（阶段 U3–U4），每阶段独立闭环、独立可回退。
4. **最小必要验证**：每阶段必过 `pnpm check` 与 `impeccable detect`（含 WSLg Electron `--cdp 9222` 渲染扫描），并按改动面定向执行关联合成样本桌面冒烟脚本；不启动宿主全盘扫描，不触发本机现场采集或处置。

---

## 2. 四阶段路线总览

| 阶段 | 阶段名称 | 对应 Impeccable 命令 | 核心目标 | 对既有 `smoke-*.ts` 选择器影响 | 阶段验收门槛 |
| --- | --- | --- | --- | --- | --- |
| **U1** | 无障碍对比度、组件规范收口与开发入口修复 | `/impeccable audit` · `/impeccable harden` | 消除全部 WCAG AA 对比度硬伤与标题跳级，统一 `<dialog>` 弹窗与表单样式，修复 `pnpm dev:web` `@contracts` 报错与长任务计时 | 保留既有按钮与标签名；原生确认事件改测 `UiDialog` 按钮 | `pnpm check` 通过；`pnpm dev:web` 0 报错挂载；Electron CDP 扫描 `low-contrast` / `skipped-heading` / `tiny-text` / `side-tab` 归零 |
| **U2** | 双轨概念澄清、可读性补齐与能力矩阵校准 | `/impeccable clarify` | 消除未开原生库时的红字 `CASE_NOT_OPEN` 惊吓，补齐已知节点文件名与卷索引定位线索，校准 `关于` 页 153 项真实状态、中文化展示与开源署名入口 | 极低（仅状态徽章与空态引导文案优化，保留操作按钮名） | `pnpm check` + E3/E4/E5 及基础桌面冒烟通过；`CapabilityMatrix` 接入状态与 `STATUS.md` 逐项一致 |
| **U3** | 垂直镀铬减负、视口空间释放与窄屏/键盘分栏适配 | `/impeccable layout` · `/impeccable adapt` | `1440×900` 下打开底栏时中间文件表保底可见 ≥12 行、`NTFS 时间线` 首屏可见 ≥5 行；`任务中心` 改为浮层；修复 `≤1000px` 搜索与分栏及键盘调节 | 低（局部收起触发器调整，按清单同步受影响冒烟脚本） | `pnpm check` + 布局/时区/时间线/批量冒烟通过；`1440×900` 完整可见行数达标，`1024×768`／`960×720` 无工作台水平溢出 |
| **U4** | 检视器与底部停靠栏信息架构提纯及全键盘流打磨 | `/impeccable distill` · `/impeccable polish` | 将检视器 15 按钮收口为 4 个一级视图（支持轻量检视自动读取），将底栏 12 标签归并为 5 个领域工作区并按文件系统智能启停，支持文件表 `↑`/`↓` 游走 | 中（集中更新 `smoke-lc*` 等脚本的标签导航辅助函数） | 全套受影响桌面冒烟与 `pnpm check` 通过；复跑 `/impeccable critique` 目标总分 **≥ 33 / 40（Good）** |

---

## 3. 全量问题拆解与详细任务表

### 阶段 U1：无障碍对比度、组件规范收口与开发入口修复（基础底座）

| 编号 | 优先级 | 问题与现状定位 | 涉及入口与源码文件 | 具体修改方案 | 错误／边界与关联验证 |
| --- | --- | --- | --- | --- | --- |
| **U1-01** | P2（开发阻塞） | `pnpm dev:web` 加载 `ImageMultiHashPanel.vue` 等导入 `@contracts` 的组件时报 Vite `500` `script-error` | 开发网页入口；`vite.config.ts`、`tsconfig.json` | 在 `vite.config.ts` 的 `resolve.alias` 中同步注册 `@contracts`（指向 `packages/contracts/src/index.ts`），保持 `check:boundaries` 对渲染层禁止导入特权包的约束不变 | 验证 `pnpm dev:web` 在浏览器/CDP 下 `0` `script-error` 正常渲染，且 `pnpm check:boundaries` 通过 |
| **U1-02** | P1 | 暗色 `.button.primary`（`#ffffff` / `#4c8dff` = `3.2:1`）、激活侧栏 `.nav-item.active`（`3.8:1`）、选中检材 `.tree-item-kind`（暗 `3.1:1` / 亮 `3.7:1`）及 `--text-3`（`4.2:1`）低于 WCAG AA `4.5:1` | 全局双主题令牌与列表选中态；`src/styles/tokens.css`、`src/styles/base.css`、`src/styles/evidence.css` | 拆分实底按钮主色 `--accent-solid`（暗色如 `#2563eb` / 悬停 `#1d4ed8` 配白字 `≥4.8:1`）与文字强调色 `--accent`；`.nav-item.active` 文本改用 `var(--text)` 并去掉 `scale(0.92)`；`.tree-item-row.active .tree-item-kind` 改用 `var(--text-2)`；微调暗/亮 `--text-3` 使 `--pane` / `--pane-2` 上均 `≥4.5:1` | Electron `--cdp 9222` 在暗/亮双主题扫描全部视图，`low-contrast` 初级与提示项全部清零 |
| **U1-03** | P1 | `Overview.vue` 从 `<h1>` 直接跳至 `<h3>`（`skipped-heading`），且 `base.css` 中 `h2` 与 `h3` 字号字重完全相同；侧栏检材路径 `11px` 触发 `tiny-text` | 案件概览、检材侧栏；`src/features/Overview.vue`、`src/styles/base.css`、`src/features/evidence/EvidenceSidebar.vue`、`src/styles/evidence.css` | 将 `Overview.vue` 顶层分区卡片标题由 `<h3>` 修正为 `<h2>`；在 `base.css` 拉开 `h2`（`14px / 600`）与 `h3`（`13px / 600`）层级；将 `.source-note p` 源路径字号由 `11px` 提升至 `12px`（`--fs-sm`），并按检材类型区分图标（镜像 `HardDrive` / 备份 `Smartphone` / 目录 `Folder`） | CDP 扫描 `skipped-heading` 与 `tiny-text` 归零；`pnpm test:desktop` 与案件改名／重开回归；Windows 专用 `smoke-case-lifecycle.ts` 在发布门禁复验 |
| **U1-04** | P1 | 全应用混用 4 套确认交互；3 处 `.modal-backdrop` 无 `role="dialog"`、无焦点锁且按 `Escape` 不关闭；4 处删除/卸载使用原生阻塞 `window.confirm()` | 建案/改名、添加检材、导入报告、搜索/恢复/插件删除确认；新增 `src/ui/UiDialog.vue`，改造 `App.vue`、`AddEvidenceModal.vue`、`Acquisition.vue`、`SearchPanel.vue`、`RecoveryPanel.vue`、`PluginManagerSection.vue` | 基于原生 `<dialog>` 封装 `UiDialog.vue`（内置 `showModal()` 焦点锁定、`Escape` 取消、关闭后焦点归还触发按钮、统一深浅色遮罩与危险动作语义按钮），替换全部 3 处 `.modal-backdrop` 与 4 处 `window.confirm()`；同时为 `App.vue` 的 `任务中心` 补充 `Escape` 关闭 | 取消时绝不发起删除/覆盖请求；验证 `smoke-case-rename.ts`、`smoke-lc11-lc13-lc14-desktop.ts`、`smoke-lc16-lc17-plugins-desktop.ts` 及新增 `UiDialog` 单测 |
| **U1-05** | P1 | 后期面板漏写 `.input` 出现浏览器原生白框；`FileContentTools` 用裸 `<table>`；`PluginAnalysisPanel` 吸顶栏上方透出黄色边框；文件表右键行触发 `side-tab` 告警 | 插件与分析、字符串检视、文件列表；`PluginManagerSection.vue`、`AnalysisResultsSection.vue`、`FileContentTools.vue`、`PluginAnalysisPanel.vue`、`src/styles/evidence.css` | 补齐所有遗漏的 `.input` / `.button.small` 类名；将 `.strings-table` 替换为 `UiDataTable.vue`；修复 `.evidence-dock-body` 内吸顶标签栏背景与顶边距遮挡；将文件表 `tr.context-target` 改为与左栏一致的 `1px` 行内轮廓描边（消除 `side-tab`） | `impeccable detect --json apps/desktop` 返回 `0` 初级告警；`smoke-evidence-context-menu.ts`、`smoke-lc08-lc12-e2-desktop.ts` 通过 |
| **U1-06** | P2 | 检视器 `属性` 模式上下重复渲染两遍相同的 5 行时间与来源；整盘多算法哈希运行中无耗时计时与任务中心联动；底栏常驻 `linux / Node`；复制哈希无提示；跨天任务时间被 `.slice(11)` 截掉日期 | 检视器、整盘哈希、状态栏、历史条、概览；`InspectorPane.vue`、`ImageMultiHashPanel.vue`、`App.vue`、`CapabilityMatrix.vue`、`EvidenceHistoryStrip.vue`、`Overview.vue` | `InspectorPane` 在 `mode === 'props'` 时隐藏页脚重复的 `.time-provenance` 与 `.preview-source`；为 `ImageMultiHashPanel` 运行态增加秒级已耗时计时器与打开任务中心快捷入口；将 `platform / Node` 从底栏移至 `关于` 页环境卡；补齐复制成功轻量反馈与跨日时间完整格式 | 保持固定 CLI 无字节进度时的诚实阶段展示（不伪造百分比）；`smoke-lc-inspect-e4-desktop.ts` 通过 |

#### U1 验证回执（2026-11-24）

- **U1-01：** `pnpm dev:web` 通过回环 HTTP 桥接加载空工作区及关于页，未注入 Electron preload；HTTP、控制台和 CDP 的脚本错误均为 0。验证服务已停止，临时数据已清理。渲染层只新增 `@contracts` 别名，`check:boundaries` 通过。
- **U1-02／03／05：** 按色值计算，主按钮白字的常态／悬停对比度为暗色 **5.17:1／6.70:1**、亮色 **5.65:1／7.38:1**；三级字在三个基底上的最低值为暗色 **5.27:1**、亮色 **4.82:1**；选中检材类型文字分别为 **5.34:1**、**5.16:1**。Impeccable 静态扫描 0 告警；WSLg 生产 Electron 45（1440×900）对空工作区、案件概览、原生检材分析（含文件右键菜单）、现场采集及关于页执行暗／亮两套扫描，12 个状态的 `low-contrast`、`skipped-heading`、`tiny-text`、`side-tab` 和 `pageErrors` 均为 0。
- **U1-04／06：** 生产 Electron 验证原生模态焦点锁定、关闭后焦点归还、遮罩和 Escape 关闭、忙态阻止关闭，以及任务中心单独响应 Escape。原生搜索删除、恢复扫描删除、插件卸载与原生任务删除的取消路径均观察到 0 条对应写入 IPC，确认路径均完成。E4 在合成镜像上验证整盘多算法哈希的秒级计时、打开任务中心、无百分比进度条及最终哈希回执。基础桌面冒烟核对复制哈希和导出位置的传值与“已复制”反馈。
- **构建与证据：** `pnpm check` 通过（378 项通过、4 项跳过）。`pnpm test:desktop`、案件改名、检材右键菜单、LC08／LC12、LC11／LC13／LC14、LC16／LC17 和 E4 桌面冒烟通过。静态／开发入口／构建及定向冒烟日志见 [.work/ui-u1/](../.work/ui-u1/)；[生产 CDP 汇总和截图](../.work/ui-u1-desktop-gHH7vk/)。用 `node --import tsx scripts/smoke-ui-u1.ts` 可在 WSLg、固定 LC CLI 和生产构建就绪后复跑 CDP 与原生模态验证。
- **平台范围：** 仅使用隔离工作区和合成夹具；未运行宿主全盘扫描、Windows 现场采集或处置。`smoke-case-lifecycle.ts` 依赖 Windows 前置原生回执及 PowerShell 进程审计，WSLg 未执行其 Windows 流程；本轮用改名、关案、重开和重启的定向冒烟核验案件路径。Windows x64 与系统缩放仍待发布门禁复验。

---

### 阶段 U2：双轨概念澄清、可读性补齐与能力矩阵校准（认知减负）

| 编号 | 优先级 | 问题与现状定位 | 涉及入口与源码文件 | 具体修改方案 | 错误／边界与关联验证 |
| --- | --- | --- | --- | --- | --- |
| **U2-01** | P1 | 用户已在顶栏打开案件，但切入 `案件事实与标签`、`卷索引`、`分析与插件` 时直接迎面弹出红色 `CASE_NOT_OPEN · ...` 报错文本 | 原生案件依赖面板；`CaseRuntimePanel.vue`、`CaseFactsSection.vue`、`EvidenceInspectSection.vue`、`PluginAnalysisPanel.vue`、新增 `src/lib/error-present.ts` | 区分“尚未为当前检材挂载原生持久分析库”的**初始未就绪态**与真正的**操作失败态**：首次进入未挂载面板时展示克制的 `UiEmpty` / `UiCallout` 中文引导卡与就地 `打开原生案件` 按钮；将 `CASE_NOT_OPEN`、`CASE_LOCKED`、`CASE_BUSY`、`SOURCE_CHANGED` 格式化为“中文原因说明 + 等宽错误码徽章”（不吞掉底层错误码） | 未开案与锁定拒写契约行为完全保留，错误仍不伪装为空表；`smoke-lc08-lc14-e3-desktop.ts`、`smoke-lc-inspect-e4-desktop.ts` 通过 |
| **U2-02** | P1 | `案件事实与标签` 只显示 `ext4:part:0:13` 裸节点无文件名；`卷索引` 反查要求跨面板记忆 `volId`；工作区书签/哈希与原生标签/`facts.db` 存储边界易混淆 | 案件事实、检材与索引、检视器；`CaseFactsSection.vue`、`EvidenceInspectSection.vue`、`InspectorPane.vue`、`BookmarkPanel.vue` | 在 `CaseFactsSection` 表格中结合当前会话已知节点/路径缓存补充“文件名／路径”列（未枚举到的离线节点诚实标注 `未解析路径` 并保留原节点 ID）；在 `卷索引` 面板按真实 `volumeKey` 展示相符分区及原生发布字段；固定 CLI 发布记录及检材元数据均不含 `volId`，反查卷 ID 默认留空，只显示所选文件的原生节点与可用 inode；在书签/文件记录与原生案件事实面板增加清晰的存储归属微标签（如 `工作区记录 · 可单独导出书签` vs `原生派生库 · case.db / facts.db`） | 不为获取名称对 5,000 个节点逐个发起 `files get` 阻塞请求（严格遵守 E3 性能边界）；单测与 E3/E4 冒烟通过 |
| **U2-03** | P1 | `CapabilityMatrix.vue` 将 `基线已锁定` 标为黄色虚线未验证态，仅硬编码 9 个 E5 编号为 `已接入` 而将其余 144 项标为 `已盘点`，裸露英文模块说明且无界面内开源署名查看入口 | 左栏 `关于` 页与 iOS 审计；`CapabilityMatrix.vue`、`EvidenceInspectSection.vue`、新增静态接入映射表 `src/lib/capability-status.ts` | ① 将 `基线已锁定` 改为 `tone="ok"` 实线状态；② 建立与 `docs/STATUS.md` 对齐的真实能力状态映射表，如实区分 `已接入（Linux 差分已验 · Windows 待复验）`、`已接入（双平台已验）`、`已接入（平台范围见验证回执）` 与 `已盘点（待接入）`（严禁虚标未接入项）；③ 为 `engines.modules` 与 iOS 审计条目提供准确中文摘要，并将上游英文原串保留在 `UiDisclosure` 折叠区；④ 在 `关于` 页增加 `第三方开源许可与署名` 折叠面板展示 `AGPL-3.0-only`、两个上游仓库及 `Noto Sans CJK SC`（SIL OFL 1.1）完整声明 | 新增单测校验 `capability-status.ts` 中的编号全部存在于基线注册表且无越界虚标；`smoke-lc-inspect-e4-desktop.ts` 通过 |

#### U2 验证回执（2026-11-24）

- **U2-01：** 工作区案件与逐检材的原生派生案件分开展示。初始未打开有普通状态引导、`CASE_NOT_OPEN` 徽章和就地打开按钮；明确操作失败仍以告警展示中文原因、原始错误码和消息。E3 复验锁定拒写、原标签不变与解锁后可写。标签整表覆盖与卷索引删除使用 `UiDialog`；E3／E4 核对取消保留数据、焦点归还和确认生效。E2 平铺未更改，原告警断言保留。
- **U2-02：** 哈希、类型、标签表只使用当前目录页及所选文件已有名称，不为补名调用 IPC。生产桌面复验有名称和离开目录后的「未解析路径」，原节点 ID 始终可见。E4 核对固定 CLI 的发布快照与 `images get` 不含 `volId`，反查测试另从固定 CLI 的 `indexes volumes list` 读取真实 ID，界面不猜测；显示卷键、匹配分区、原始发布字段及所选节点信息。书签独立导出，未标为纳入交付摘要。
- **U2-03：** 153 个注册条目中，131 条有桌面接入：31 条有双平台限定证据，84 条为 Linux 差分已验／Windows 待复验，16 条平台范围见台账；其余 22 条已盘点、待接入。单测逐号比对 [接入台账](STATUS.md#u2-能力矩阵接入台账153-个注册编号)。引擎模块与 iOS 发现的中文摘要可展开上游原文；关于页展示锁定提交及开源许可、署名。
- **构建与冒烟：** `pnpm check` 通过（58 个测试文件，388 项通过、4 项跳过），`impeccable detect --json apps/desktop` 为 0 告警。WSLg、生产 Electron 45 与固定 CLI 下，基础桌面、E3、E4、E5、E2 及 LC16／LC17 六项定向冒烟均通过，0 `pageErrors`。日志见 [.work/ui-u2/](../.work/ui-u2/)。
- **实际渲染：** `scripts/smoke-ui-u2.ts` 在 WSLg 通过 CDP 9222 检查关于页、概览、案件事实及卷索引的 18 个暗／亮主题状态（1440×900）。低对比度、标题跳级、小字、侧边色条、彩底灰字与脚本错误均为 0；原有的层次与嵌套卡片建议不计入无障碍结果。[渲染结果与截图](../.work/ui-u2-desktop-FBoCfN/)。
- **平台边界：** 仅使用合成样本与隔离工作区。当前 Windows x64 生产 Electron、原生 Release CLI 与系统缩放待发布复验；未运行现场采集、处置或宿主全盘扫描。

---

### 阶段 U3：垂直镀铬减负、视口空间释放与窄屏/键盘分栏适配（空间重塑）

| 编号 | 优先级 | 问题与现状定位 | 涉及入口与源码文件 | 具体修改方案 | 错误／边界与关联验证 |
| --- | --- | --- | --- | --- | --- |
| **U3-01** | P1 | `App.vue` 的 `.task-drawer` 在主内容区下方纵向展开，与 `EvidenceDock` 上下叠罗汉挤压文件列表 | 全局壳层与状态栏；`App.vue`、`src/styles/tasks.css` | 将 `任务中心` 改为锚定于底栏上方的右侧/底部浮层面板（Overlay Popover，带 `Escape` 与点击外部关闭），打开时不再改变 `<main>` 与三栏工作区的布局高度；同时在底栏汇总显示进行中任务的清晰计数与阶段 | 保持轮询内存有界（遵守 P0-09 修复约束）；`smoke-desktop.ts` 通过 |
| **U3-02** | P1 | `检材分析` 中栏垂直堆叠 `.evidence-header`、面包屑栏、`.subtoolbar`、`TimezonePanel`、解锁条、`SelectionBar` 等多达 9 层横条，`1440×900` 下文件表仅剩 3–6 行 | 检材分析主视图；`EvidenceBrowser.vue`、`EvidenceSidebar.vue`、`FileListPane.vue`、`TimezonePanel.vue`、`SelectionBar.vue`、`src/styles/evidence.css` | ① 移除独立的 `40px` `.evidence-header`，将 `打开原生检材` / `登记文件夹` 整合至左栏 `案件检材` 头部紧凑操作区；② 将 `源文件 SHA-256`、`逻辑磁盘 SHA-256`、`导出当前目录`、`目录统计` 收拢进单行紧凑目录工具条/更多菜单；③ 将 `TimezonePanel` 改为文件工具栏上的紧凑“显示时区：`UTC+08:00`”触发徽章 + 弹出层；④ `SelectionBar` 在 `已选 0 个文件` 时完全隐藏（勾选 ≥1 项或存在导出提示时显现） | 实测 `1440×900` 视口且 `EvidenceDock` 默认高度展开时，中间文件列表可见行数 **≥ 12 行**；同步更新涉及顶栏/时区触发器的 `smoke-lc20-timezones-desktop.ts` 等脚本 |
| **U3-03** | P1 | `EvidenceDock` 内 `NTFS 时间线` 首屏被统计与筛选占满导致事件表 `0` 行可见；`多盘 RAID` 等面板首屏裁切 | 底部停靠栏各子面板；`TimelinePanel.vue`、`TimelineStatistics.vue`、`RaidCryptoSection.vue`、`src/styles/analysis.css` | 将 `TimelineStatistics` 默认收起为单行紧凑统计摘要条（点击“展开日桶分布”再查看明细），压缩筛选栏外边距，确保默认停靠高度下首屏直接露出 **≥ 5 行**时间线事件；压缩 `RaidCryptoSection` 与 `EvidenceInspectSection` 的冗余上下内边距 | `smoke-ntfs-timeline-candidate.ts`、`smoke-lc08-lc12-e2-desktop.ts`、`smoke-lc-raid-crypto-e5-desktop.ts` 通过 |
| **U3-04** | P1 | `≤1000px` 视口（含 `1920×1080` 150% 缩放分屏）直接 `display: none` 隐藏 `Ctrl+K` 搜索框；`UiSplitPane` 窄屏纵向堆叠仍保留固定像素宽度，且分隔条无键盘无障碍支持 | 响应式与分栏组件；`src/styles/responsive.css`、`App.vue`、`src/ui/UiSplitPane.vue` | ① 在 `≤1000px` 下将顶栏搜索收为搜索图标按钮，点击或按 `Ctrl+K` 展开浮层搜索框；② 为 `UiSplitPane` 增加响应式窄屏断级模式（窄窗下右栏检视器可折叠/抽屉切换，重置固定像素宽为 `100%`）；③ 为 `.ui-split-handle`（`role="separator"`）补齐 `tabindex="0"`、`aria-orientation`、`aria-valuenow/min/max` 及方向键/`Home` 步进调节 | 新增 `UiSplitPane` 键盘与窄屏单测；CDP 复测 `1024×768` 与模拟 `150%` 缩放等效视口无错位、无水平溢出 |


#### U3 验证回执（2026-11-24）

- **U3-01 · 任务中心：** 从状态栏打开底部浮层，按钮汇总进行中／正在取消的任务数。打开、按钮关闭、Escape 及点击外部均未改变 `<main>`、三栏工作区和文件表高度（分别为 **836 / 591.4 / 483.4 px**）；Escape 归还焦点，活动模态拥有自己的 Escape 与遮罩交互。沿用 P0-09 的有界任务快照和既有刷新定时器。
- **U3-02 · 检材分析：** 案件检材栏承接登记入口；两个 SHA-256、递归导出和目录统计保留直接按钮，导出设置可编辑原有父目录。时区徽章展开后保留原始 TZif、作用域与错误；文件列表仍区分源时间与显示时间。无勾选且无活动导出时不渲染选择条。**1440×900** 默认展开搜索停靠栏时可见 **16** 个完整数据行，停靠栏达到默认上限 **320 px** 时仍可见 **13** 行（门槛 **12**）。
- **U3-03 · 停靠栏：** 默认统计摘要显示事件数、类型数与源时间跨度；展开才查询日桶，可切换粒度和分页。**1440×900**、默认停靠高度下，时间线首屏 **5** 个完整事件行，保留完整时间戳、时间角色与回源；E5 在同一视口核对多盘 RAID 成员选择、自动识别和手工几何入口均在停靠栏首屏。
- **U3-04 · 窄屏与键盘：** 搜索在 **≤1100 px** 收为图标，点击或 `Ctrl+K` 打开，Escape 后归还焦点。**≤1050 px** 切换为保留状态的单栏工作区，案件检材和检视器按需全宽显示，不套用宽屏的固定宽度。宽屏分隔条可用方向键步进 10 px、Shift 步进 40 px、Home 恢复默认值，并将尺寸写回原有存储键。**1024×768** 和 **960×720** 下文档／主区／工作台的 `scrollWidth` 均不超过 `clientWidth`；搜索浮层与检视器的 8 个暗／亮状态 CDP 均为 **0 告警、0 pageErrors**。
- **构建与冒烟：** `pnpm check` 通过（59 个测试文件，393 项通过、4 项跳过），Impeccable 静态 **0 告警**。15 项指定生产桌面回归通过，包含基础桌面、任务中心／U1、附件包、原生搜索、目录／批量／两个哈希、右键菜单、LC08／LC12、LC20、NTFS 时间线／E2、E4 及 E5。逻辑磁盘哈希用 4Kn XTS256 动态 VHDX，以 libvhdi 完整解码流复核密文。日志见 [.work/ui-u3/](../.work/ui-u3/)，[U3 实测 JSON、CDP 与截图](../.work/ui-u3-desktop-TiAIH3/)；生产构建与固定 Linux CLI 就绪后可运行 `node --import tsx scripts/smoke-ui-u3.ts`。
- **验证范围：** WSLg 生产 Electron 45、隔离工作区与合成样本。Windows x64 生产 Electron／Release CLI 和实际系统缩放仍待发布复验；960×720 为视口模拟。未启动宿主全盘扫描、现场采集或处置。

---

### 阶段 U4：检视器与底部停靠栏信息架构提纯及全键盘流打磨（精密仪器感收官）

| 编号 | 优先级 | 问题与现状定位 | 涉及入口与源码文件 | 具体修改方案 | 错误／边界与关联验证 |
| --- | --- | --- | --- | --- | --- |
| **U4-01** | P1 | 右栏 `InspectorPane.vue` 堆叠 15 个分段按钮（折两行）+ 常驻导出路径框，且切到 `智能文本`/`内容探针`/`类型识别` 需每次手动再点读取 | 右侧文件检视器；`InspectorPane.vue`、`FileContentTools.vue`、`StructuredPreview.vue` | ① 将 15 个模式整合为 **4 个一级页签**：`预览`（文本 / 智能文本 / 原类型，切文件或切到有界只读模式自动触发读取并绑定会话代次丢弃迟到回包）、`字节与字符串`（十六进制 / 内容探针 / 字符串）、`结构化`（根据当前文件扩展名或探针自动高亮 SQLite / Realm / CSV / 二进制 / ZIP / Swap / 命名流）、`属性与固证`（属性、时间溯源、单文件及多算法哈希、书签与原生标签）；② 移除常驻导出路径长条，改为检视器头部紧凑 `导出…` 按钮 | 严格遵守有界读取上限（如智能文本/探针轻量读取可自动触发，重型全表扫描与整文件多算法哈希仍保持显式点击触发，不增加后台 I/O 负担）；验证迟到回包丢弃零回归 |
| **U4-02** | P1 | 底栏 `EvidenceDock.vue` 平铺 9–12 个标签，与右上角 `打开 NTFS 时间线`/`打开文件恢复` 分裂；`检材搜索` 底部重复嵌入 `EvidenceHistoryStrip`；非 NTFS/ext4 检材仍亮起不兼容日志入口；一二级 `UiTabs` 样式完全同构 | 底部工具停靠栏；`EvidenceDock.vue`、`EvidenceBrowser.vue`、`SearchPanel.vue`、`src/ui/UiTabs.vue` | ① 移除顶栏独立的时间线与文件恢复开关，统一收口为底栏 **5 个一级领域工作区**：`检索与平铺`、`时间线与日志`、`恢复与派生`、`深度分析`、`操作审计`（移除 `SearchPanel` 底部的重复 `EvidenceHistoryStrip`）；② 为 `UiTabs` 增加 `variant="primary" \| "subpill"` 视觉区分并补齐 `aria-controls` / `role="tabpanel"`；③ 根据当前检材/选卷已识别的文件系统类型，对明显不适用的日志子页（如逻辑文件夹上的 `ext4 日志`）置灰并给出明确悬停/行内原因说明 | 未识别卷类型（如加密未解锁或原始未知分区）保守保持可点或给出明确引导，避免误判拦截合法镜像；集中更新 `scripts/smoke-*.ts` 的停靠栏导航选择器 |
| **U4-03** | P2 | 文件列表缺少 `↑`/`↓` 方向键连续浏览预览，底部停靠栏缺少键盘快速折叠快捷键，时间线日期输入框在英文 Locale 下显示 `mm/dd/yyyy` | 键盘效率与细节打磨；`FileListPane.vue`、`EvidenceBrowser.vue`、`TimelinePanel.vue` | ① 在 `FileListPane` 支持表格聚焦时 `↑` / `↓` 键移动当前选中行并防抖刷新右侧预览；② 增加 `Ctrl+J`（或面板折叠快捷键提示）一键展开/收起 `EvidenceDock`；③ 统一 `TimelinePanel` 日期/时间范围输入控件样式与 `YYYY-MM-DD` 占位提示 | 执行全套受影响桌面冒烟、`pnpm check`、`impeccable detect --cdp 9222`，最后复跑 `/impeccable critique` 生成对比快照并归档至 `docs/STATUS.md` |

#### U4 验证回执（2026-11-24）

- **U4-01 · 检视器提纯：** 15 个模式收口为 **4 个一级页签**（`预览`、`字节与字符串`、`结构化`、`属性与固证`），常驻导出路径条改为标题栏 `导出…` 模态与系统保存框。轻量只读视图（`智能文本`、`内容探针`）按文件与视图切换自动触发有界读取，并经会话代次在切文件、切模式、切检材与释放会话时丢弃迟到回包；重型解析（SQLite／Realm／CSV／二进制／多算法哈希／Magika／字符串）保持显式点击触发，选文件或切页签 **0 次**后台自动调用。`结构化` 按文件扩展名高亮推荐对应子视图；`属性与时间溯源` 保留单份时间与来源元数据。
- **U4-02 · 停靠栏领域化：** 移除顶栏独立的时间线与文件恢复开关，底栏收口为 **5 个一级领域工作区**（`检索与平铺`、`时间线与日志`、`恢复与派生`、`深度分析`、`操作审计`），移除 `SearchPanel` 底部重复的 `EvidenceHistoryStrip`。`UiTabs` 区分 `primary` 与 `subpill` 样式并补齐 `aria-controls`／`role="tabpanel"`。仅对已明确识别为不兼容单卷（如逻辑目录上的磁盘工具、NTFS 单卷上的 `ext4 日志`）或已释放原生会话置灰并给出悬停与行内原因；未知分区、多卷及目录仍在加载中的镜像保守保持可点。
- **U4-03 · 键盘流与日期控件：** 文件表支持 `↑`/`↓` 防抖（150 ms）游走预览，勾选框聚焦时不误抢行移动，`Enter` 聚焦检视器视图标签；`Ctrl+J` 在非文本输入焦点与无活动模态时展开/收起 `EvidenceDock` 并归还焦点；`TimelinePanel` 改为受控 `YYYY-MM-DD` UTC 文本输入，拒绝非法或倒挂日期并验证传给 `timeline.page` 的闭区间 Unix 秒范围。
- **构建、回归与 CDP 扫描：** `pnpm check` 通过（60 个测试文件，408 项通过、4 项跳过）；`impeccable detect --json apps/desktop`（及 `--no-config`）在 115 个文件上均为 **0 告警**。WSLg 生产 Electron 45 下，28 项受影响与专题桌面冒烟（含 `smoke-ui-u1`～`u4`、`smoke-search-batch-desktop`、`smoke-case-bookmarks-desktop`、E2／E3／E4／E5、LC10／LC16–17／LC20、BCP／CSV／SQLite／Realm／Rich Preview／NTFS 时间线等）全部通过。`smoke-ui-u4.ts` 实测 `1440×900` 文件表可见 **12** 个完整行、时间线 **5** 行；`1440×900`／`1024×768`／`960×720` 深浅双主题 **14 个 CDP 状态**均为 **0 告警、0 `pageErrors`、0px 水平溢出**。日志见 [.work/ui-u4/](../.work/ui-u4/)，[U4 实测与截图](../.work/ui-u4-desktop-lGmoZ2/)。
- **收官双代理复评（`/impeccable critique`）：** 归档于 `.impeccable/critique/2026-11-24T07-17-50Z__apps-desktop.md`（趋势 `24 → 25 / 40 · Acceptable`，未达到计划设定的 `≥ 33 / 40` 目标）。基线全部对比度、标题跳级、小字、`side-tab` 与 `script-error` 已清零；非锚定评审新暴露 1 项 P0（`1024×768` 窄屏打开检视器抽屉时下方 Dock 仍展开且底部元数据页脚常驻，正文区被挤至 `<50px`）及 2 项 P1（检视器子标签横向溢出裁切与 Dock 局部三层嵌套、主界面仍残留 `READ ONLY`／`类型: file`／`case.db / facts.db` 等工程术语），另在 U1／U2 视图检出 `CapabilityMatrix` `.engine-item` 嵌套卡片。后续收口见该快照。
- **平台范围：** 全部实测基于 WSLg 生产 Electron 45、固定 Linux CLI 与隔离合成样本；Windows x64 生产桌面／Release CLI 与实际 125%／150% 系统缩放待复验，未运行宿主全盘扫描、现场采集或处置。

---

### 阶段 U5：修复 U4 复评问题并准备收官复评

| 批次 | 覆盖与完成条件 | 结果 |
| --- | --- | --- |
| U5-01～U5-03 | 窄屏抽屉独占高度；溯源条默认单行；检视器与停靠栏三级标签减负 | 第一批已验证；[状态回执](STATUS.md#开发状态)保留原始记录 |
| U5-04（P1） | 中文类型及状态、原生分析库业务命名、原始错误码和时间可复查、卷索引填写指引 | 映射及无损 UTC 投影单测通过；E2／E3／E4 实测时间原值、错误码及拒写 |
| U5-05（P2） | 添加检材、窄屏按钮、目录跳级／Backspace、两处清空、页脚浮层、搜索命中与时间线 | U1／U3／U4、搜索／批量、目录／哈希、右键菜单、NTFS／USN 通过 |
| U5-06（P2） | 概览与能力矩阵无嵌套卡片；非 Windows 采集表单收起；调查员速查 | 目标视图 14 个 CDP 状态均无 `nested-cards`；U1 键盘焦点及表单禁用验证通过 |

#### U5 第二批验证回执（2026-11-25）

- `pnpm check`：413 项通过、4 项跳过；静态 Impeccable：0 告警。WSLg 生产 Electron 45 与固定 Linux CLI 的 34 项定向桌面冒烟通过，详见 [回执](../.work/ui-u5-batch2/verified-status.tsv)。
- U1～U4 的 52 个 CDP 状态共 **0 warning、0 pageErrors**；16 条 `flat-type-hierarchy` 为 advisory，保留在原始结果。[各次 CDP 审计（含初跑）](../.work/ui-u5-batch2/cdp-index.json)。1440×900 下默认停靠栏显示 5 条完整搜索命中与 5 条时间线事件；文件表仍显示 12 行，页脚浮层不改变 35 px 页脚高度。
- Windows x64 发布复验、实际系统缩放和收官评分另行验收。此批实现与回归不改写 U4 的 25 / 40 历史评审。

#### U5 收官复评回执（2026-11-26）

- **24 / 40 · Acceptable，未达 ≥ 33 / 40。** 趋势 **24 → 25 → 24**。沿用历史 Nielsen 10 维、逐项 0～4 分；A 为独立盲评分，B 提供渲染证据、不另计分。[收官快照](../.impeccable/critique/2026-11-26T11-20-16Z__apps-desktop.md) · [扫描覆盖矩阵](../.work/ui-u5-critique-BdqO4l/b/assessment-b.json)。
- 三种 WSLg 视口及暗／亮两套主题下，已测检视器正文均达到 380 px；窄窗正文挤压未复现。剩余高优先项是检索破坏浏览上下文，以及结构化检视将未识别的格式误导为加密。任务中心成功态仍可露出处理中阶段或原始 JSON；亮主题成功徽章 **4.4:1**、宽屏暗色移除登记确认按钮 **4.3:1**，均低于 4.5:1。
- 仅复评 Linux WSLg 生产 Electron 45 与固定 Linux CLI，使用隔离合成夹具；本轮不改业务代码。Windows x64 生产桌面、Release CLI、125%／150% 实际系统缩放待复验。未覆盖的对话框及限制见快照。

### 阶段 U6：保持调查上下文，明确失败与下一步

| 编号 | 优先级 | 状态 | 问题与改进范围 | 验收方式 |
| --- | --- | --- | --- | --- |
| **U6-01** | P1 | 已实施（Linux 验证） | 检索刷新重置浏览目录、预览及批量上下文；命中「定位」与文件表位置不一致。区分「查看命中」与「在目录中定位」，提交前说明实际检材／卷范围。 | 在已有合成检材的两层子目录选文件并勾选，从文件行及勾选框焦点触发 Ctrl+K，并从停靠栏检索；无显式定位时目录、当前文件、批量选择及显示时区保留。核对「查看命中」保留原处且明确来源；「在目录中定位」时选中行、面包屑及检视器指向同一文件；复验跨卷、切源和迟到回包。 |
| **U6-02** | P1 | 已实施（Linux 验证） | SQLite 读取失败时不要把无法判定格式或加密状态当成「已加密」；保留底层原码，并给出格式核对与已知加密时的不同下一步。 | 用现有非 SQLite、明文 SQLite、加密／错误密钥合成样本跑真实有界只读预览；无法判定时不宣称加密、不要求取密钥，原始引擎诊断可展开，不写入原检材。 |
| **U6-03** | P2 | 已实施（Windows 验证） | 任务中心终态展示可理解的结果，按语义区分索引文件与时间线事件；为亮色成功徽章和暗色移除登记确认按钮修正对比度，并明确窄窗浮层与底层工具的关系。 | 三视口、双主题实测搜索及时间线成功／失败／取消；成功态不显示「等待自动索引」等运行态，原始 JSON 可展开；两处文字对比度均 ≥4.5:1；Escape 返回触发处，浮层关闭后底层状态不变。 |
| **U6-04** | P2 | 已实施（Windows 验证） | 把添加检材变成空画布的下一步，说明镜像与文件夹两种入口；区分物理空目录与当前页无匹配，窄窗空检视器提供可见的返回动作。 | 按初次办案流程仅用键盘从无检材到打开文件；辨认两种登记方式。不离开当前目录可从零命中恢复，空检视器可返回文件表且归还焦点。保留检材只读和原始来源提示。 |
| **U6-05** | P2 | 已实施（Windows 验证） | 将目录工具、选中文件和分析停靠栏分出主次；书签等多阶段操作保留就近线索，不用顶层软化术语来丢掉专业来源。 | 同一合成文件，从检索结果或文件表到标注、回看，核对命名及上下文一致。按原六组合检查可达性、对比度与正文 ≥380 px；不牺牲 1440×900 的文件表／时间线首屏门槛。 |

本轮仅实施 U6-01／02，保留固定基线、renderer → bridge 边界和工作区 schema v10，不做评分复评。其余条目统一后置。

#### U6 Linux 验证回执（2026-11-26）

- **U6-01：** [生产桌面回执](../.work/ui-u6-p1-GCoez2/smoke-ui-u6.json)使用固定 Linux CLI 和 WSLg Electron 45.0.0。在两层子目录中分别从文件行、勾选框触发 Ctrl+K，并从停靠栏提交内容搜索；三次都保留目录、当前文件、两项勾选和会话时区 `+05:45`。查看命中只换检视器，标出检材、卷、文件与偏移；目录定位同步面包屑、选中行和检视器。切检材后的迟到命中被丢弃，0 `pageErrors`，4 个源文件 SHA-256 前后一致。跨卷、换源视图和释放会话另由作用域单测覆盖。
- **U6-02：** [原生](../.work/ui-u6-p1-GCoez2/sqlite-0.10.0-native.json)及[生产桌面](../.work/ui-u6-p1-GCoez2/sqlite-0.10.0-desktop.json)通过。复评原样本是 24 字节纯文本；用其原始字节验证格式引导和可展开的原始 `internal · SQLITE_LOCKED`，另用有效的 125 行明文 WAL 夹具验证预览。原生覆盖截断头、已声明的 SQLCipher 无／错／正确密钥，桌面正确密钥回读 3 行；9 个源文件及伴随文件 SHA-256 前后一致，0 `pageErrors`。附加的[恢复原生](../.work/ui-u6-p1-GCoez2/sqlite-recovery.log)和[恢复桌面](../.work/ui-u6-p1-GCoez2/sqlite-recovery-desktop.log)回归也通过。
- **检查：** [`pnpm check`](../.work/ui-u6-p1-GCoez2/check.log)通过（63 个测试文件、426 项通过、4 项跳过）。[9 项既有桌面回归](../.work/ui-u6-p1-GCoez2/verified-status.tsv)全部通过：搜索、搜索批量、批量、U1～U4、检材右键菜单和基础桌面。只在 Linux WSLg 验证；Windows x64 生产桌面、Release CLI 和实际系统缩放待复验。

---

### 阶段 U7：新增工作区与主工作台使用同一套门槛

**2026-12-01，WSLg 生产 Electron 45.0.0 通过。** [逐状态回执](acceptance/receipts/ui-u7-linux-20261201.json) · [桌面截图](../.work/ui-u7-Puv3lX/)。综合研判（含关系图）、调查与报告、微信专项、自动工作流、内存分析、智能辅助（含设置与外发预览）共 **20 个界面状态 × 3 个视口 × 2 套主题 = 120 个状态**。

- **看得清：** 逐个测量可见文字，包括禁用控件、占位文字、图例、SVG 节点及确认按钮。3,360 次文字测量最低 **4.516:1**、最小 **12 CSS px**，未检出标题跳级。关系图在缩放后按实际 SVG 变换补偿字号；长标签的完整内容保留在节点详情。
- **找得到：** 1440×900、1024×768、960×720 的页面与受审容器均为 **0 px 水平溢出、0 pageErrors**。报告实测含三种文件及清单的完整 SHA-256；微信实测带源时间、精确消息标识和附件的记录。窄窗列纵向排列；专项入口放在文件区页脚，不挤占原文件表及时间线的首屏行数。
- **键盘可返回：** 使用同一 UiDialog 处理移除、拒绝草稿、取消运行和外发确认。审计通过键盘打开编辑、解密、移除、拒绝与外发对话框和工作流步骤，检验 Tab 与 Shift+Tab 不离开模态、Escape 关闭并回到触发按钮。内存分析与微信专项返回后，焦点回到对应入口。真实外发未授权，测试只预览并取消。
- **知道结果的边界：** 事件保留原始时间，未知时区不归并；微信提示原始检材只读、只处理副本；智能辅助区分「AI 草稿 · 待人工复核」和已采纳；内存引擎不可用时展示安装／重新探测指引并可展开诊断。

复跑：在 WSLg 中执行 `pnpm build`，再运行 `node --import tsx scripts/smoke-ui-u7.ts`。脚本走生产 preload／IPC，用隔离合成材料建案、制图、导出报告、运行工作流及生成离线草稿；从 CDP 核实实际视口，在 Chromium 内测量，不以 CSS token 静态比值代替渲染结果。既有 U1～U4、U6-P2 另行回归；Windows x64 与系统实际缩放未在本轮复测。

---

## 4. 进度追踪台账

| 阶段 | 状态 | 完成日期 | 验证回执／备注 |
| --- | --- | --- | --- |
| 基线评审（`/impeccable critique`） | 已完成 | 2026-11-24 | `24 / 40`（`.impeccable/critique/2026-11-24T02-31-30Z__apps-desktop.md`） |
| **阶段 U1**：无障碍对比度、组件规范与开发入口修复 | 已完成 | 2026-11-24 | 构建、开发入口、WSLg 双主题与固定 CLI 定向冒烟通过；Windows x64 待发布复验 |
| **阶段 U2**：双轨概念澄清、可读性补齐与能力矩阵校准 | 已完成 | 2026-11-24 | 构建、静态检测、6 项固定 CLI 定向冒烟与 WSLg 双主题通过；Windows x64 待发布复验 |
| **阶段 U3**：垂直镀铬减负、视口空间释放与窄屏/键盘分栏 | 已完成 | 2026-11-24 | 文件表 16 行（320 px 停靠栏时 13 行）、时间线 5 行；WSLg 双主题与 15 项定向回归通过；Windows x64／系统缩放待复验 |
| **阶段 U4**：检视器与停靠栏架构提纯、键盘流及收官复评 | 实施与回归已完成；复评未达标 | 2026-11-24 | `pnpm check`、28 项桌面冒烟与 14 项 U4 CDP 扫描 0 告警通过；双代理复评 `25 / 40`（目标 `≥ 33 / 40`，见 `.impeccable/critique/2026-11-24T07-17-50Z__apps-desktop.md`，待后续修复窄屏检视器高度 P0 及 P1 项） |
| **阶段 U5**：复评整改（U5-01～U5-06） | 收官复评未达标；余项转 U6 | 2026-11-26 | 收官复评 **24 / 40**（目标 ≥33 / 40）；[评分及实测](../.impeccable/critique/2026-11-26T11-20-16Z__apps-desktop.md)。Windows x64／实际系统缩放待复验 |
| **阶段 U6 · U6-01／02**：检索现场、SQLite 诊断 | 已实施（Linux 验证） | 2026-11-26 | [U6 Linux 验证回执](#u6-linux-验证回执2026-11-26)；Windows x64 待复验 |
| **阶段 U6 · U6-03～05**：任务终态、空态和工具层级 | 已实施（Windows 验证） | 2026-11-27 | Windows x64 Electron 45.0.0 实测：亮色成功徽章 5.82:1、暗色确认移除按钮 6.30:1，三视口×双主题 0 溢出、窄屏正文 ≥421 px，0 `pageErrors` |
| **阶段 U7**：新增工作区统一精修与无障碍 | 已实施（Linux WSLg 验证） | 2026-12-01 | [120 个状态实测](acceptance/receipts/ui-u7-linux-20261201.json)；Windows x64 待复验 |
