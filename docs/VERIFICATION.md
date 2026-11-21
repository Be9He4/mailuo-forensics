# 当前验证索引

2026-10-30：0.9.5，23文件／147测试通过／1跳过。最终3/3回调取消由红例返回complete改为取消、撤除成功清单；1／2／3三个节点通过。真实CLI22合成、29旧私有／30EVTX记录审计及生产Electron通过。无新采集、未改原生；结束范围待用户澄清，见IMPLEMENTATION-0.9.5.md和ACCEPTANCE-SCOPE-AUDIT-0.9.5.md。

2026-10-30：0.9.4，23文件／145自有测试通过／1跳过；实际CLI合成、29旧私有／30EVTX记录强审计和生产Electron通过。已确认采集器记录限制进入独立项目能力待办及快照预览，元数据复制和限制遗漏负例通过。未改原生、未新采集，P0／P1整体未完成。见IMPLEMENTATION-0.9.4.md、REVIEW-0.9.4.md、ACCEPTANCE-GATES-0.9.4.md。

2026-10-30：0.9.3，23文件／143自有测试通过／1跳过，类型／边界／生产构建通过。独立审计新增来源、状态、范围、批次、manifest及HTML全文对照，负例重算两摘要和SHA后仍被源语义审计拒绝。真实CLI22合成记录、旧29私有记录与30EVTX记录、生产Electron通过；三个既有EVTX全部事件XML读取、计数与通道核对，错误通道和截断副本被拒绝，原件未变，无新采集。详细证据见IMPLEMENTATION-0.9.3.md、REVIEW-0.9.3.md和ACCEPTANCE-GATES-0.9.3.md。P0／P1整体仍未完成。以下保留历史索引，不追溯扩大旧版覆盖。

# 开发验证记录

最新验证日期：2026 年 10 月 29 日。最新增量为 0.9.2，详见 IMPLEMENTATION-0.9.2.md 和 P0-P1-REVIEW-0.9.2.md；以下按版本保留历史记录，不能当作全格式验收。

## 0.9.1 案件快照与总体复核

pnpm check：21文件／127通过／1平台跳过，模块边界、类型、生产构建通过。pnpm test:delivery：新合成案件实际CLI串联登记、浏览、哈希、单文件／批次／目录导出、报告／附件导入、冻结快照及22原记录独立SQLite核对；pnpm test:delivery:desktop：生产Electron预览、目录导出、离线HTML、缓存替换及逆序迟到响应通过。

pnpm test:delivery:private 与 scripts/smoke-delivery-desktop.ts --private 只复用0.9.0数据，原库只读生成工作副本，两份报告各5错误／2缺口、两本机任务及外来运行关联、22附件、共29原记录核对；原表内容不变，真实摘要和截图只存私有.work，无新采集。

实际native-app、报告API／Electron、目录Electron、附件API／Electron及14补丁／33文件重放通过。原生本轮未重建；固定提交、baseline和二进制SHA与0.9.0相同。逐入口盘点为153 LC注册／27原生CLI／7本地扩展／114 WI公开函数，不把盘点数当验收数。完整缺口见P0／P1清单。最终证据索引为artifacts/final-0.9.1-verification.json，交付清单为artifacts/delivery-0.9.1.json。

## 原源码包中的 Linux 验证记录

以下至“本次 Windows 增量验证”之前的原始记录来自输入源码包，不作为本次 Windows 实测结果。Windows 增量验证在本文件后段单独列出。

- Linux x64，Node.js 24.22.1，pnpm 11.25.0。
- 自有主应用：Electron 45.0.0、Vue 3.5.44、TypeScript 5.9.3；精确依赖见锁文件。
- 原生构建使用 Rust 1.99.1、just 1.59.0。
- 两个原项目和插件使用 baseline.lock.json 中的固定提交，未修改上游跟踪文件。

## 已执行验证

| 项目 | 结果及边界 |
| --- | --- |
| 源码盘点生成 | 153 个后端入口、174 项 CLI、27 项原生 CLI、7 项替代映射；114 个 Windows 模块公开函数入口 |
| 模块依赖检查 | 通过，renderer／业务模块不直接导入受限基础设施 |
| 类型检查 | 通过 |
| 自有自动测试 | 15 项，通过；使用真实临时文件、SQLite、已知哈希及明确的测试协议 peer |
| 前端与 Electron 入口构建 | 通过；不等于 Windows 安装包或原生桌面运行已验证 |
| 浏览器真实操作链 | 创建案件、登记目录、读取文本、SHA-256、导入报告、查看原内容、检索矩阵、切换主题通过，无页面脚本错误 |
| 开发桥接边界 | 缺少令牌的直接请求及不受信任 Origin 请求返回 403 |
| 界面检查 | 已查看深色概览、文件预览及浅色能力页；离线中文字体正常，未把合成数据作为真实案件预置 |
| 固定 LovelyCarve CLI | 已编译；真实握手返回 1.2.0、174 命令、JSONL 协议 3 |
| 原生最小数据链 | 通过真实 CLI 打开合成逻辑目录、找到已知文件并逐字节核对范围读取 |

自动测试覆盖：SQLite 重启保留、未来 schema 拒绝降级、只读文件内容、分页、UTF-8／二进制范围、空文件、大偏移拒绝、路径越界、POSIX 符号链接、工作目录重叠、哈希任务、报告 BOM／原时间／未知字段／来源哈希／案件隔离、协议分帧／错误／超时／损坏／缺失程序、取消确认，以及 u64 大整数编码与解析。

## 原生构建过程与边界

普通构建最初缺少 pkg-config。使用匹配的 Ubuntu 包补齐工具后，默认 ONNX Runtime 下载地址连接被拒绝。最终使用微软 ONNX Runtime 1.24.2 官方 PyPI 发布包中的同版本动态库，通过 ort-sys 的受支持环境配置构建，并提供正确 SONAME 链接。

实际使用 `just run-cli system get`，未改动取证解析器。原生核对使用 scripts/verify-native.ts。默认构建报告 OCR、二维码和 Dokan 挂载关闭；这些能力没有计为通过。

上述 Linux CLI 验证仅覆盖合成逻辑检材，不覆盖镜像格式、文件系统变体、恢复、加密、插件分析或全量功能。CLI 目前与新 UI 的集成仅为握手，其文件会话操作还需进一步接入。

## 未执行及不能宣称通过的内容

- Windows Electron 窗口、现场采集与处置、管理员权限及驱动。
- Windows 安装包、便携包、运行库完整分发和签名。
- 全部镜像、RAID、加密、恢复、数据库预览、挂载、OCR 及插件差分。
- 50—200 GB 大检材性能、百万记录、8 小时稳定性和崩溃恢复。
- 未实际运行的托管 CI；工作流文件存在不代表云端 CI 已通过。

源码包包含自有代码、锁文件、计划、状态和固定上游引用。它不包含开发依赖、系统工具链、Linux CLI 二进制、运行库或完整上游 Git 工作树；通过 bootstrap 脚本恢复准确上游版本。

## 本次 Windows 增量验证

日期：2026-10-25。输入：`C:/Download/mailuo-forensics-P0-P1-source.zip`。工作目录：`C:/code/mailuo-forensics`。输入包未修改；新的源码包单独输出。

- Windows x64，开发 Node 24.18.0，pnpm 11.25.0；保持原锁文件依赖版本。
- 两个上游及插件的固定提交已恢复；未修改上游跟踪文件。Git checkout 的 CRLF 不同于规范源码字节，因此盘点的文件哈希从固定 Git blob 计算，Windows 路径统一输出 `/`。
- `pnpm check`：模块边界、类型、自有测试及生产入口构建通过；20 项测试通过，1 项 POSIX 符号链接测试在 Windows 跳过。
- 新增测试使用明确的合成协议 peer，验证原生路由、cursor、未知总数、来源及未知元数据、范围字节、释放重开、SQLite 重启、失败不登记、同检材并发启动合并、u64 精度、短读、畸形返回及越界拒绝。它们不计为真实解析引擎验收。
- `pnpm test:ui`：真实浏览器到应用服务的原有九条流程通过，无页面异常。
- `pnpm test:desktop`（未设置 CLI）：真实 Windows Electron 窗口通过渲染隔离、preload／IPC、SQLite 创建案件、文件读取及独立 SHA-256 核对，无页面异常。仅自动化替代 OS 路径选择，未替代应用数据操作。截图：`artifacts/windows-desktop.png`。

原生 Windows 构建：默认 Rust 1.97.1 低于基线要求，另行安装 1.99.1 工具链，未更改默认工具链。just 1.59.0 与静态 OpenSSL 位于项目 `.tools/`。OpenSSL 来自固定 openssl-sys 0.9.117 的 vendored 构建；初次 Git Perl 缺少模块，改用项目内 Strawberry Perl 5.42.2.1 portable 后构建通过。便携包 SHA-256：`32d83be90cf04b807cfb9477482bc36302cdee6f5b04cf57e81adecbd8f07898`，来源为 StrawberryPerl 官方 GitHub 发布。构建日志分别为 `artifacts-openssl-build.log`、`artifacts-native-build.log`，不随源码包分发。

真实原生验收结果：

| 检查 | 本次 Windows 结果 |
| --- | --- |
| 固定 CLI 构建 | 通过；1.2.0、174 条命令、JSONL 协议 3；无上游跟踪文件修改 |
| `pnpm test:native` | 真实 CLI 握手、逻辑目录枚举、已知字节范围读取通过 |
| `pnpm test:native-app` | 生产应用服务＋SQLite＋真实引擎，合成目录与独立构造的 FAT12 RAW 均通过打开、游标分页、范围读取、来源、释放／重开及应用重启后重开 |
| 已知字节 | 合成文件 SHA-256 `f3ed58106ec8251f39a6b583c935cae2b443283b2a775c7f896e53ac06da81a4`；范围与独立缓冲区逐字节一致 |
| 合成 RAW | SHA-256 `aee1e65cdf35e6104b2d43ab8602d13ed6bbc98d22558a9ed11b474fefab9652`；源目录文件和镜像在流程前后内容／哈希一致 |
| 带真实 CLI 的 `pnpm test:desktop` | Windows Electron 界面实际打开、枚举、预览、释放、重开通过，无页面异常；截图 `artifacts/windows-native-desktop.png` |
| 可选能力 | 构建描述为 dokanMount=true、OCR=false、QR=false；未运行挂载、驱动或 OCR 验收 |

初次独立启动返回 Windows `0xC0000135`，而 `cargo run` 可用；`dumpbin /DEPENDENTS` 确认程序依赖 dokan2.dll，Cargo 会临时增加 DLL 搜索路径。将本次 dokan-sys 构建的 DLL 置于 CLI 同目录后，独立协议及桌面流程通过。未安装／启动 Dokan 驱动，未修改系统 PATH。`scripts/build-native-windows.ps1` 已包含同目录暂存与直接运行检查。

CLI SHA-256：`cde8d5365835df6975c07ce6c9cd7cd6fab835a2a65f191d6c119bc7b0e4d47d`。同目录 dokan2.dll SHA-256：`df3b64ff7e256f375786a50c90662cdd380ac231af77cc5c532904535f9da6aa`。构建有 OpenSSL 调试 PDB 缺失的链接警告，未导致失败。

机器可读结果在 `artifacts/native-app-verification.json`。本次不是全量格式验证、写入监测验收、现场采集验收、安装包或干净系统验收。其余完整计划任务继续公开未完成。

## 0.1.1 审查修复后的验证

本节为上述 P1 增量之后的最终修复结果，日期仍为 2026-10-25。五项问题和修复语义详见 REPAIRS-0.1.1.md。上游提交保持固定；此版本有一份明确登记的本地补丁，不再将运行的原生引擎描述为“无本地修改”。

| 验证 | 结果 |
| --- | --- |
| `pnpm check` | 模块边界、类型、构建通过；自有测试 26 项通过、1 项 POSIX 符号链接测试在 Windows 跳过 |
| `just test folder_image` | 12 项目录／iOS 读取器定向测试通过，其他 1335 项原生单元测试被过滤，未宣称全量原生回归通过 |
| `pnpm test:ui` | 原有流程与删除标记展示夹具通过；删除标记为测试中明确注入，读取仍使用实际文件，不计作真实 NTFS 删除项解析验收 |
| 真实 `pnpm test:native-app` | 合成目录、FAT12 RAW、字节核对、会话重开／应用重启、junction 逃逸拒绝、流式逃逸拒绝、镜像变化拒绝及指纹保留均通过 |
| 真实 CLI 的 `pnpm test:desktop` | Windows Electron 正常流程、嵌套读取失败后从根重开、旧登记首次建立指纹及提示通过，无页面脚本异常 |
| schema v1→v2 | 完整 SQLite 备份包含已提交 WAL、原报告保留、备份完整性、只迁移一次、失败回滚通过 |
| 补丁与固定基线 | 补丁及 LF 规范化源码哈希核验通过；在独立临时目录重放原始 Git blob，产物符合锁定哈希；重复 bootstrap 不覆盖已应用补丁 |

修复后 CLI SHA-256：`abc90e26f9eb60b5bd06fb0d7e78c72e3c8cf4f14b020d36ea1b4056b737cb99`。CLI 描述仍为上游版本 1.2.0、协议 3；补丁身份通过 baseline.lock.json 和二进制哈希记录。Dokan DLL 未改动；未安装驱动或执行挂载。原生构建仍有 OpenSSL 调试 PDB 缺失警告，构建和定向测试成功。

首次桌面回归遇到测试循环在目录响应完成前判断文件是否存在的等待竞态；已调整测试等待顺序，产品数据路径未因此改变。修复后桌面验证通过。

日志与结果：`artifacts/native-folder-tests.log`、`artifacts/native-repair-final-build.log`、`artifacts/native-app-verification.json`；截图：`artifacts/deleted-row-fixture.png`、`artifacts/windows-legacy-fingerprint.png`。所有样本位于测试创建的临时目录，未使用用户真实案件。元数据指纹不能替代内容哈希或写入监测，本轮范围未扩展到完整格式及发布验收。

## 0.1.2 复审修复后的验证

日期：2026-10-25。固定根路径和真实会话重开的实现与测试细节见 REPAIRS-0.1.2.md。公共 API、schema v2、指纹策略不变。

- `pnpm check`：26 项自有测试通过、1 项 POSIX 符号链接测试在 Windows 跳过；边界检查、类型和构建通过。
- `just test folder_image`：13 项定向测试通过，其他 1335 项单元测试被过滤。新增 iOS 控制文件 Manifest.db 的普通读取及流式读取与文件字节一致。
- 真实 `pnpm test:native-app`：原有目录／FAT12 流程通过；受控时序下，在适配器前后元数据检查之间替换整个根为根外 junction、读取后恢复，范围与流式请求都拒绝，无根外字节返回。测试只控制真实原生请求的时序，没有伪造结果。
- 带真实 CLI 的 `pnpm test:desktop`：正常会话新增文件后直接重开，新文件出现；稳定检材 ID 不变、原生 image ID 改变；原有读取失败恢复与 legacy 指纹提示通过。
- 带真实 CLI 的 `pnpm test:ui`：延迟真实关闭响应时切换检材，旧操作不再发起加载；明确的关闭失败响应夹具验证错误展示及停止加载。该时序验证使用浏览器开发入口，未冒充 Electron IPC 延迟注入。

原生 CLI SHA-256：`d687729928dd8c9987d42ad0fc31946f59997feba53393afae6f9bd6fcf1e30e`。补丁及两个修改文件的哈希记录在 baseline.lock.json，固定上游提交未改变。构建继续存在 OpenSSL 调试 PDB 缺失警告，构建和定向测试成功。

首次浏览器测试的功能断言通过，但旧清理方式遇到 SQLite 文件占用；修正 Windows 测试进程树退出方式后完整重跑通过。自动审批阻止了一次手动组合清理命令，旧临时目录保留，未重试删除。此问题及保留路径记于修复记录。

## 0.1.3 目录会话身份绑定后的验证

日期：2026-10-25。本轮实际根句柄身份、Windows 根句柄保留及应用比较的实现见 REPAIRS-0.1.3.md，预先制定的计划见 FIX-PLAN-0.1.3.md。业务请求、schema v2 及文件型镜像元数据指纹策略不变。

- `pnpm check`：27 项自有测试通过、1 项 POSIX 符号链接测试在 Windows 跳过；模块边界、类型、构建通过。协议 peer 分别验证目录身份缺失、路径／设备号／文件 ID 不符、失败关闭、不登记、重开不覆盖指纹及正确重试。
- `just test folder_image`：13 项目录／iOS 定向测试通过，1335 项其他原生单元测试被过滤；普通目录及 iOS 控制文件普通／流式读取正常。
- 最终 CLI 的 `pnpm test:native-app`：在真实 images open 期间替换整个源为根外 junction、返回前恢复，应用依据实际根身份拒绝，错误为 SOURCE_CHANGED、无成功登记。失败会话释放根外句柄，恢复正确来源后读取原字节；显式释放后根改名及重开通过。合成目录／FAT12 RAW 原有回归通过。
- 读取阶段子目录 junction 仍由真实 CLI 的 SOURCE_OUTSIDE_ROOT 拒绝。整根替换在 Windows 改名步骤就被保留的根句柄拒绝，此时并未发出被拦截的原生读取；范围／流式入口均无根外字节返回。区分此行为与 0.1.2 的原生读取时拒绝。
- 最终 CLI 的 `pnpm test:desktop`：真实 Windows Electron 正常重开新增文件、稳定检材 ID／新 image ID、嵌套读取失败恢复、legacy 提示及原有链路通过，无页面异常。
- `pnpm test:ui`：原有流程、删除标记夹具、延迟真实关闭时切换检材及关闭失败夹具通过，无页面异常；时序测试仍在浏览器开发入口进行。
- 原生补丁现覆盖四份文件，哈希核验、Windows CRLF 干净重放及源码盘点通过；上游提交、依赖和盘点数量未变。

最终 CLI SHA-256：`f7612ab5af6244e67bba0b8c801a26cc5cfcaca3605bd26fbe796a36233986ce`。定向原生测试后已按开发配方重建，并对该产物完成上述真实验收。OpenSSL 调试 PDB 缺失仍为非致命链接警告。日志路径见本轮修复记录；所有样本为临时合成数据，不计为全部容器、写入监测或发布验收。

## 0.1.4 iOS blob 同一句柄修复后的验证

日期：2026-10-25。依据 REVIEW-0.1.3.md 的已确认 P1，实施 FIX-PLAN-0.1.4.md。详细改动及日志路径见 REPAIRS-0.1.4.md。业务接口、schema v2、指纹及会话策略保持不变。

- `pnpm check`：27 项自有测试通过、1 项 POSIX 符号链接测试在 Windows 跳过；模块边界、类型和生产入口构建通过。
- `just test folder_image`：15 项目录／iOS 定向测试通过，其他 1335 项单元测试被过滤。新增句柄打开后替换路径的明文／加密、有／无 Size 验证；普通、范围和流式仍读取原句柄。独立明文 oracle 核对包含非零偏移、跨块与多块 CBC 流式；原有短读等用例保留。
- `just test-ios-backup --test streaming`：3 项通过，覆盖原路径兼容入口及原有范围、大小、流式、取消／前缀行为；未声称整个 vendor 工作区全测通过。
- 最终 CLI 的 `pnpm test:native-app`：原有合成目录／FAT12 回归通过；新增两个合成 iOS 备份的正常范围、控制文件及流式核对通过。枚举后替换 blob 子目录为指向工作目录的 junction，应用范围及真实 CLI 流式均返回 SOURCE_OUTSIDE_ROOT；缺失 Size 的重新打开也拒绝，恢复原目录后重开读取 tiny 成功，没有根外 LEAK 字节。
- 最终 CLI 的 `pnpm test:desktop`：Windows Electron 原有正常重开、异常恢复、legacy 指纹及 IPC／读取／哈希流程通过，无页面异常。本次 iOS 新增验收使用生产应用服务及实际 CLI，未在 Electron 自动化中单独操作 iOS 页面。
- 最终 CLI 的 `pnpm test:ui`：原有浏览器流程、删除标记与关闭失败夹具、延迟真实关闭时切换检材通过，无页面异常。
- 补丁七份文件均符合锁定哈希；独立临时 Git 目录按 Windows CRLF 重放固定原始 blob，修改产物符合哈希。源码盘点数量及上游提交保持不变。

最终 CLI SHA-256：`095a109d3e3cf33989d65bcab7beb56c311944a71bd96bddc7aa55a73271f7e0`。原生定向测试后按开发配方重新构建，再运行上述真实验收。OpenSSL 调试 PDB 缺失仍为非致命链接警告。所有新增样本为上游合成夹具的临时副本，不覆盖真实设备全部 iOS 版本、完整格式、驱动、写入监测或安装分发。

## 0.2.0 原生单文件闭环

日期：2026-10-25。实现、样本、日志与交付边界详见 IMPLEMENTATION-0.2.0.md，实施依据为 PLAN-0.2.0-HASH-EXPORT.md。

- pnpm check：33 项通过、1 项 POSIX 符号链接测试在 Windows 跳过；边界、类型和生产入口构建通过。
- just test file_jobs：2 项新任务定向测试通过，1350 项其他库测试过滤；just test folder_image：15 项通过，1337 项其他库测试过滤。覆盖读取短读不发布、核对阶段取消清理及原有目录／iOS 回归。
- just test-cli：固定引擎加补丁后的原始 CLI smoke 各组通过，包含 resident／导航／投影／时区／光盘／JSONL／读／哈希／导出／错误／退出等。其覆盖不等于新工作台已接通全部功能。
- 真实 test:native-app：目录、FAT12、NTFS 驻留／非驻留、明文／加密和缺失 Size 的 iOS 文件任务通过，独立字节／SHA-256 一致。iOS 加密在 CLI 解锁子会话验收，未计为工作台解锁界面验收。
- 2 GiB 全零文件处理超过单请求 1 秒时限，实际中间进度可见；真实取消后不发布目标且清理暂存；释放旧代次并发重开、新会话可读；活动任务期间关闭应用，取消结果保存后重启可查。
- 源变化、junction 越界、目标覆盖、证据内目标及 Windows 备用流目标拒绝；原有正常读取和重开继续通过。操作历史不使用旧 nodeId 重新读取。
- v1／v2→v3：完整快照含 WAL、备份仅一次、原始报告和指纹保留；迁移失败回滚；结果跨重启保存且案件隔离。确认成功／取消和数据库写入失败使用明确的时序／错误夹具验证。
- Windows Electron：真实 preload／IPC、原生哈希、导出回读核对、结果历史及原有恢复流程通过；浏览器回归通过，均无页面异常。操作截图保存在本轮材料中。
- 两份独立补丁共 14 文件，干净 Windows CRLF 重放及哈希核验通过。原始基线从 Git blob 盘点为 174 条 CLI，本地 1 条扩展单列；实际 CLI 175 条。

最终 CLI SHA-256：`dcf90c4865f7254afc3a6b14aa15793d3af4cb42caa7ace21ca8b53c5e7d64f1`。2 GiB oracle SHA-256：`a7c744c13cc101ed66c29f672f92455547889cc586ce6d44fe76ae824958ea51`。NTFS 合成夹具 SHA-256：`e3612c182b8010e3599b5eb93bff427c7d824e85bdc2ddbe46e378e3ba814eb9`。JSON 结果、运行时间及请求时限在 artifacts/file-job-samples-0.2.0.json。

仍未做全量格式、真实设备全版本、峰值内存仪器化、50—200 GB／长稳、写入监测、驱动或安装分发验收；活动任务重启续跑和崩溃恢复未实现。OpenSSL 调试 PDB 缺失仍为非致命链接警告。

## 0.2.1 导出目录与释放响应修复

实施及样本范围见 REPAIRS-0.2.1.md。schema v3 不变，无新增迁移。

- pnpm check：33 项通过、1 项 Windows 上的 POSIX 用例跳过；边界、类型和构建通过。
- 原生定向测试：file_jobs 4 项、folder_image 15 项、core::common::export 2 项通过。父目录身份替换在暂存前拒绝；Windows 导出期间父目录及祖先改名被阻止，结束后释放；原有短读、取消清理和读取回归保留。
- 最终真实 CLI 的受控越界复现拒绝，证据目录逐项核对无新增文件；失败记录没有成功摘要，恢复目标后同一会话正常导出并可改名目标目录。
- 当前 Vue＋真实后端的受控延迟释放成功／失败用例通过：同一检材切走再切回后的列表、错误和加载 busy 不被旧响应覆盖；等待时按钮禁用，当前关闭失败正确显示。
- 最终 CLI 的 test:native-app、Windows Electron 和浏览器回归通过：包括目录／FAT12／NTFS／iOS 合成样本、2 GiB 文件、取消、源变化、读取越界、历史重启、释放重开及实际导出。页面无异常。
- 干净固定基线的 Windows CRLF 顺序重放两补丁 14 文件通过，读取补丁未变；本轮没有重新执行全部上游测试或 just test-cli。

最终 CLI SHA-256：16273c1c4de2f671d5070eaf3d486f86ef45442083d4e272880376d14c2c5ab9。文件任务补丁 SHA-256：776fecbf6c25cf5e3e4ad9c35c3b90f219e8aca2ea8f87f0ae26a780ff5a81b5。日志、结果与交付哈希见 artifacts/delivery-0.2.1.json 及本轮独立验证包；既有平台与格式限制继续保留。

## 0.3.0 原生检材搜索

- pnpm check：40 项通过、1 项跳过，边界、类型及构建通过；v1／v2／v3 备份迁移至 v4 及失败回滚保留原记录。
- just test global_search：31 项通过、1323 项其他库用例过滤；之后重建最终 CLI。
- 真实 CLI 的目录、双卷 FAT12、上游合成 NTFS，UTF-8／UTF-16LE 中文、跨 4 MiB、重复命中、分页、准确定位、完整嵌套路径及后续哈希／核验导出通过。
- 运行中和启动即取消、活动分页、原生 20 次保留过期、重启历史及 2 GiB 长任务超过单请求 1 秒仍完成通过；源身份替换拒绝，旧匹配变化拒绝。
- Windows Electron 搜索／高亮／哈希／导出／重启历史及原桌面回归通过。0.2.1 两项复现保持拒绝／隔离。
- 三补丁 16 个最终文件，干净 CRLF 顺序重放各阶段及最终哈希通过；原始 CLI 174 条、本地 3 条，实际 177 条。

CLI SHA-256：b8ef0dca35e7bae0942e31d6b35282b733589059b41db4b3d3d49418cf9c9237。搜索补丁 SHA-256：8bd4e70b484311cfbc8fcd247d58f45def578db84be066f0fe2d1fc2b0c81336。实际样本、日志、限制与交付见 IMPLEMENTATION-0.3.0.md；本轮未执行全部原生测试、完整 iOS 搜索或真实设备验收。

## 0.3.1 命中文本及第二轮审核修复

- pnpm check：44 通过、1 跳过，10 个测试文件；边界、类型、构建通过。
- just test checked_source：2 通过、1354 个其他库测试过滤；之后重建最终 CLI。
- 真实 CLI：目录根 junction 替换在搜索刷新及已有案件重开两入口被拒绝；模拟旧客户端发布错误根索引后，恢复原根可淘汰派生索引并正常浏览；打开失败后恢复通过。
- 搜索回归：目录／双卷 FAT12／合成 NTFS、UTF-8／UTF-16LE、跨块、分页定位、哈希／核验导出、历史／过期及取消；2 GiB 完成时间见 search-0.3.1-verification.json。
- Windows Electron 命中文本高亮、非 BMP、字面 HTML、原始字节和历史保存编码通过，无页面异常；旧桌面、导出边界和延迟释放界面回归通过。
- 四补丁、19 份最终文件，CRLF 逐阶段重放及最终哈希通过；原始 174 条 CLI 加 4 条本地扩展，实际 178 条。

最终 CLI SHA-256：db4b6bc4ec5165e78e920253fae5f05fa69eb114fe05c442c0fc8c44b1cfb619。原始输入及历史包哈希核验见 artifacts/delivery-0.3.1.json；第二轮发现的竞态、修复和剩余范围见 IMPLEMENTATION-0.3.1.md、REVIEW-0.3.1.md。

## 0.3.2 搜索完整性及刷新竞态

- 自有检查 44 通过／1 跳过，10 个测试文件；原生 folder_limit 2 通过／1356 其他库用例过滤，随后重建 CLI。
- 250001 文件合成备份：旧 CLI 假完整复现、新 CLI 旧索引重建、分页不完整、文件名／内容搜索拒绝、登记身份保留通过。
- 真实 CLI 刷新读取交错、身份核验中请求、显式释放／替代会话隔离，Windows 界面鼠标／Enter、分页、取消及切换通过。
- 最终 CLI 目录／FAT12／NTFS／2 GiB 搜索和 Windows Electron、导出边界、根替换及延迟释放关键回归通过。
- 五补丁 21 份最终文件顺序重放及阶段、最终哈希通过；前四补丁保持不变，实际 CLI 仍为 178 条。

最终 CLI SHA-256：1ab6d2513f27275ebcf7a776a89917df783bc8fbd7f565073faf04c994806aa0。第五补丁 SHA-256：552aca6eeafc6429b890e2786e0b4db53e0176b715f2ed44eaa0d616eb1150e0。详细证据与范围见 IMPLEMENTATION-0.3.2.md、REVIEW-0.3.2.md；归档清单及哈希见 artifacts/delivery-0.3.2.json。

## 0.4.0 加密 iOS 备份解锁

- pnpm check：47 通过、1 跳过，11 个测试文件；边界、类型和构建通过。just test folder_image::ios_tests：11 通过、1349 其他库用例过滤；随后重建最终 CLI。
- 三组加密／明文合成备份的范围读取、流式哈希、核验导出、搜索定位、稳定视图、释放／重启历史通过；不可读清单行拒绝完整搜索，原同步 unlock 保持兼容。
- 200 万轮 DPIC 合成样本的真实取消及 1000ms 单请求时限、互斥和迟到结果隔离通过；实际祖先改名拒绝及释放后可改名另行核验。
- 已知测试密码未出现在应用工作区、诊断和启动参数中；检材字节清单保持相同。Windows Electron 解锁全流程及既有关键回归通过，无页面异常。
- 六补丁 23 份最终文件顺序重放及阶段／最终哈希通过，前五补丁不变；实际 CLI 179 条。

最终 CLI SHA-256：1f0c51e545d02529a793ad66b5fac8d542faf9d4ce0bc9c1658f9c8985e9182f。第六补丁 SHA-256：0c14709e1e45689b49d3726c67b93b8f5c06da14ebcb6ab710205dad96a3208e。详细范围及证据见 IMPLEMENTATION-0.4.0.md、REVIEW-0.4.0.md；交付清单及归档哈希见 artifacts/delivery-0.4.0.json。


## 0.5.0 BitLocker 分区解锁

- pnpm check：12 个测试文件，50 通过、1 跳过；模块边界、类型及构建通过。
- just test --lib：1348 通过、13 忽略；新增完整 NTFS 准备／提交及 2 MiB 逐字节比对用例另行显式执行，1 通过。忽略用例不计为通过。
- just check 与 just clippy：CLI、desktop 两配置完成；Clippy 保留三项既有警告（旧 checked-open 参数数、TaskSource 变体大小、旧 folder root 的 as_ref），未扩展为无关修复。just smoke-cli 通过。
- 双恢复密码 BitLocker NTFS 加普通 FAT12 的真实应用流程、两个卷同时解锁后的名称／内容范围、范围读取、稳定来源、历史定位、哈希及核验导出通过。损坏 NTFS 解密成功但索引失败，不发布完整空结果；源字节前后相同，凭据扫描通过。
- 取消、原生卸载、受控迟到成功及指纹不匹配通过；1000ms 单请求期限下未把 KDF 当成同步阻塞请求。Windows Electron 错误密码、切换、取消、搜索定位、导出和重开／重启流程通过，无页面异常。
- 既有目录／FAT12／NTFS／2 GiB 文件、iOS 解锁及慢速取消、搜索和 Windows 界面回归通过。
- 七补丁 25 份最终文件的阶段哈希和 CRLF 重放通过；前六补丁不变。基线 174 条，六条本地扩展，当前 CLI 180 条；schema v4 不变。

最终 CLI SHA-256：85d8d5c68c8fc4e3bbbf82d50a274ded9c0d75db8d394e717f091f8704617bd4。第七补丁 SHA-256：96bdeff0a3d085bb3acd1efcafbe636163ed61c6cda6e7d2ea8c6857115f6e16。完整限制及审核见 IMPLEMENTATION-0.5.0.md、REVIEW-0.5.0.md。结构化核验见 artifacts/final-0.5.0-verification.json，交付哈希见 artifacts/delivery-0.5.0.json。


## 0.5.1 BitLocker AES-XTS 兼容验证

- pnpm check：12 个测试文件，50 通过、1 跳过；边界、类型及构建通过。
- 三方法完整 NTFS 矩阵通过：AES-128-CBC、AES-XTS-128、AES-XTS-256 各自 2 MiB 明文逐字节一致，非对齐范围及分区外原字节一致。修改后明文 SHA-256：1c95f1360e2109aa45ec38d6ac8dcba604398fac4d7bf706d5183a0c52809cee；原始基础语料另记 SHA-256，不修改其文件。
- 生产应用的驻留／非驻留／删除文件、预览、哈希、核验导出、分页搜索、三卷同时解锁后的范围、取消、释放／重开／重启历史均通过。Windows Electron 三方法关键流程通过，无页面异常。
- just test-bitlocker：60 个库用例、7 个 parity 用例、1 个文档编译用例通过；parity 含六算法 × 512／4096 共 12 种受控扇区组合。8 个 env-gated oracle 函数因外部配置缺失未执行实际镜像；harness 的 ok 不计为外部样本通过。VFS oracle 默认特性下没有编译测试。
- 默认 CBC 生成结果与 0.5.0 字节兼容；原有 CBC、竞态、目录／FAT12／NTFS／2 GiB、iOS 回归通过。
- 原生源码、七补丁及公共应用模块未修改；补丁重放／阶段哈希通过。schema v4、180 条 CLI 不变。按固定 Windows 配方构建核验，CLI SHA-256：85d8d5c68c8fc4e3bbbf82d50a274ded9c0d75db8d394e717f091f8704617bd4，与 0.5.0 相同。

兼容矩阵见 BITLOCKER-COMPATIBILITY.md；实现与限制见 IMPLEMENTATION-0.5.1.md；审核见 REVIEW-0.5.1.md。结构化核验为 artifacts/final-0.5.1-verification.json，交付清单为 artifacts/delivery-0.5.1.json。


## 0.5.2 索引缓存修复（2026-10-27）

- `pnpm check`：模块边界、类型、13 个测试文件（54 通过、1 跳过）和前端／Electron 构建通过。
- `pnpm test:bitlocker:index`：三算法真实 CLI 早期目录响应 → 索引就绪 → 不重新枚举直接哈希／导出；关闭应用后核对 6 条 SQLite 记录的 context/result 删除状态。
- `pnpm test:bitlocker:index-ui`：Windows Edge 的当前 Vue 界面和真实应用／CLI，测试桥接回放实际 pending 解锁状态及早期目录响应，并延迟真实 ready 响应；覆盖单次刷新、嵌套目录保持、切换检材／分区／释放会话。此项受控浏览器验证与 Electron 原生桥接验证分开记录。
- `pnpm test:bitlocker:matrix`、`pnpm test:bitlocker:matrix:desktop`：独立明文字节、三算法正常流程和实际 Windows Electron 矩阵回归通过。
- `pnpm test:bitlocker:races`、`pnpm test:native-app`：会话代次、源身份、目录／FAT12／NTFS／iOS 及 2 GiB 文件流程回归通过。
- 七补丁／25 个最终原生文件阶段哈希、CRLF 重放及固定提交核验通过；本轮未修改或重新编译原生引擎。
- 本轮未重跑读者库向量、完整原生单元测试或迁移测试；未扩展实际发行卷、4 KiB NTFS、容器格式验收范围。


## 0.5.3 公开完整样本（2026-10-27）

- 官方 BelkaCTF 6 两层归档校验、六段 EWF／指定 ADS 提取和独立 VHDX→RAW→libbde 明文→pytsk3 文件参照均完成，来源清单与哈希见 bitlocker-0.5.3-{download,extract,tools,oracle}.json。
- `pnpm test:bitlocker:external --oracle <清单>`：5 个引导／非对齐／深层窗口、21 个文件的完整哈希及核验导出、10 个删除元数据、42 条重启持久记录、搜索定位及会话流程通过。
- `pnpm test:bitlocker:external:desktop --oracle <清单>`：实际 Windows Electron，普通文件／可读删除锁文件、搜索定位、释放重开和重启历史通过，pageErrors 为空。成功日志为 bitlocker-0.5.3-external-desktop-final.log。
- `BDE_XTS_ORACLE` 实际指向完整 vault.raw，`just test-bitlocker --test oracle_vault -- --nocapture`：1 个测试、8 个扇区摘要实际通过；其他 env-gated 外部 oracle 本轮未执行。
- 正式参照生成器在新目录重放，RAW／顺序明文／范围／21 文件和 10 删除记录全部一致；bitlocker-0.5.3-oracle-repro.json 记录通过。
- 原有三算法完整合成矩阵和实际 Electron、索引转换和受控 UI、会话竞态通过；`pnpm check` 的 54 通过／1 跳过、类型、边界及构建通过。
- 七补丁／25 文件阶段哈希、CRLF 重放、固定提交和现有 CLI／Dokan 哈希核验；没有原生修改或重建。无新增迁移，既有迁移单测随自有检查执行。
- 保留首轮参照不对齐差异、错误 UI 选择器和中断下载记录；它们不计为最终通过。完整边界见 IMPLEMENTATION-0.5.3.md。

## 0.6.0 VHDX 直接解锁（2026-10-27）

- 无父链固定、动态 VHDX 直接进入原生异步 BitLocker 解锁；公共 API／schema v4／指纹策略不变。
- 动态原始公开容器：5 范围、21 文件、10 删除元数据、42 持久化记录、搜索定位及真实 Electron 通过。固定合成：libvhdi 全逻辑流、两分区完整 NTFS、跨块／非对齐读取、严格截断错误、原指纹保留及 Electron 通过。
- 验收发现并修复封装镜像搜索重开丢失解锁状态；已解锁搜索 worker 共享原会话。VHDX 会话竞态和 RAW 三算法／公开样本、索引时序及普通检材回归通过；具体构建时点和范围见 IMPLEMENTATION-0.6.0.md。
- 自有检查 54 通过／1 跳过；VHDX 配方 61 项、BitLocker 库 60 项、VHD 家族 6 个 harness（含未配置外部环境函数）、CLI 烟雾通过。未执行完整原生全量测试。
- 八补丁／26 文件阶段哈希及 CRLF 重放通过；前七补丁及上游提交不变。最终二进制哈希、审核与结构化证据见 IMPLEMENTATION-0.6.0.md、REVIEW-0.6.0.md、artifacts/final-0.6.0-verification.json。
- 保留早期搜索、UI 目录等待、截断测试预期及 Windows 共享冲突失败日志；它们不计为成功。完整 4 KiB、差分父链、其他容器和其他凭据继续待办。

## 0.6.1 完整 4Kn 合成验收（2026-10-27）

- 独立普通文件 NTFS 工具完成 32 MiB NTFS 3.1／4096 扇区／4096 簇生成，132 用户文件；libbde 完整解密及 pytsk3 文件／元数据对照、libvhdi 容器全逻辑流通过。原始 NtfsProgs 工具失败和工具重建过程保留。
- RAW／固定 VHDX 分别通过完整明文、范围、132 文件、搜索偏移、删除状态和 264 条持久化记录；两类真实 Windows Electron 均通过，pageErrors 为空。只读复核两份数据库的物理指纹和 4096／startLba 256 几何。
- 第九补丁修复 MFT 删除标志被残留目录索引掩盖、Windows 扩展路径前缀在只读 SQLite URI 中丢失。NTFS 45 项及 filedb 4 项（含 >280 字符路径）通过；BitLocker 库 60 项、parity 7 项及 CLI 烟雾通过。
- 原有 512 三算法／公开 RAW／动态 VHDX、固定与三算法 Electron、索引时序及普通检材流程通过。时序测试采用真实 pending 和节点，不再要求已修复的早期节点错误地显示未删除。
- 自有检查 54 通过／1 跳过；九补丁／28 文件阶段哈希及 CRLF 重放通过；上游提交、前八补丁、contracts、依赖锁和 schema v4 不变。完整证据、哈希、失败记录边界和重跑见 IMPLEMENTATION-0.6.1.md、REVIEW-0.6.1.md 和 artifacts/final-0.6.1-verification.json。
- 未将合成样本计为 Windows 创建的真实 4Kn、动态 4Kn 或其他 4Kn 算法验收；未运行完整原生全量测试。

## 0.6.3

完整 4Kn 九组合 CLI／Electron、2376 条只读 SQLite 复核、54 通过／1 跳过、原生 evidence_db 3 项／search store 15 项、CLI 烟雾及 512 三算法回归通过。首次读快照竞态已复现修复；详见 IMPLEMENTATION-0.6.3.md 与 final-0.6.3-verification.json。

## 0.7.0

64 项通过／1 跳过；真实 CLI 目录批量（含长 Unicode 名称及实际取消）、4Kn 九组合批量各 3 文件／6 记录、实际 Electron 跨页操作与 2 GiB 运行中切换、重启历史通过。只读复核 24 个含已执行项批次、67 条记录、33 个核验输出、12 份清单。普通检材、大文件、输出 junction、释放 UI、索引时序、512 三算法 Electron、动态 4Kn XTS256 Electron 和 iOS Electron 回归通过。SQLite 保存失败与清单失败为明确受控故障，不作为原生磁盘耗尽验收。完整结果见 final-0.7.0-verification.json 和 IMPLEMENTATION-0.7.0.md。

## 0.7.1

75 项通过／1 跳过；目录 504 文件跨页、嵌套／空目录、每项独立哈希及重启历史通过；实际 Electron 嵌套目录入口和重启查看通过。真实 512 MiB 取消／释放通过。动态 4Kn 递归导出正确记录 4 个系统文件失败，132 用户文件（含删除项）与独立 oracle 匹配。九组合批量、普通检材／FAT12／NTFS／iOS／2 GiB 和 iOS 桌面回归通过。schema v5 事务迁移、WAL 完整备份、失败回滚及未来版本拒绝已测。以 final-0.7.1-verification.json 为结果入口。

## 0.7.2

83 项通过／1 跳过；实际 RAW／固定及动态 VHDX 物理流哈希、修改后重启拒绝且保留旧指纹／哈希时间、512 MiB 取消／释放与实际 Electron 重启历史通过。目录 Electron 与真实批量回归通过。schema v5、十原生补丁及二进制不变。详见 final-0.7.2-verification.json。

## 0.7.3（2026-10-28）

自有 89 项通过／1 跳过，原生 hash 定向 12 通过／1 外部基准忽略，CLI 烟雾通过。独立 libvhdi 全逻辑流及九组合解锁前后共 18 哈希一致；RAW 两范围一致、分段拒绝、截断读取、受控审计库故障、大文件进度／取消及旧读释放新开竞态通过。实际 Electron 两范围、运行中切换、重启时间和工具栏布局通过；SQLite 只读复核 25 条终态。普通检材／FAT12／NTFS／iOS／BitLocker、目录导出及物理源哈希回归通过。schema v5；十一补丁／31 文件、181 条 CLI；最终二进制及成功报告入口 final-0.7.3-verification.json。未运行原生全套测试或现场采集。

## 0.8.0（2026-10-28）

原生 cargo test --locked 32 项通过；cargo build --release --locked 完成，原生版本 0.1.1／未压缩 Release，固定提交和依赖锁不变。帮助／版本、当前非管理员一天全部十阶段、JSON 输出目录失败退出 1 均实测；约 1 MiB 的真实报告有 5 errors／2 log_gaps，null 字段保留，不作完整覆盖结论。真实报告 API／Electron、源文件 SHA-256、原始字段／时间、案件隔离及重启通过；两份 SQLite 只读复核原始字节相等。自有 89 通过／1 跳过；原有目录／FAT12／NTFS／iOS／2 GiB 原生及目录 Electron 回归通过。LC 十一补丁／31 文件不变，WI 一补丁／一文件，多来源阶段哈希和 CRLF 重放通过。实际现场报告、日志和截图仅留私有目录；脱敏验证以 final-0.8.0-verification.json 为准，桌面 worker／附件／结构化浏览／原生 GUI／提权矩阵继续待办。


## 0.8.1 结构化报告浏览

2026-10-28：17 文件／98 自有测试通过、1 平台跳过，构建与边界检查通过。20 类报告 API、实际 Electron 50／100 分页／筛选／详情／代次竞态及已有实际报告复用验收通过；两新 SQLite 工作区原始字节复核、实际 CLI 合成回归、目录 Electron 及补丁重放通过。未新采集；原报告 5 错误／2 缺口继续保留。细项见 IMPLEMENTATION-0.8.1.md、REVIEW-0.8.1.md，以 artifacts/final-0.8.1-verification.json 为最终证据索引。


## 0.8.2 目录附件包

2026-10-28：108 自有测试、33 原生单测、生产构建通过；110 文件合成及真实 22 文件包 API／Electron、迁移／备份／回滚、junction、取消／关闭／重启、两 SQLite 工作区副本复核及相关回归通过。schema v6，13 补丁／33 文件。原报告 5 错误／2 缺口保留。最终依据见 artifacts/final-0.8.2-verification.json 及 IMPLEMENTATION-0.8.2.md。


## 0.9.0 桌面采集

2026-10-28：20 文件／119 测试通过，1 平台跳过；34 原生单测、构建、schema v7 备份／回滚、受控自有进程树取消、两真实桌面采集及只读字节审计通过。两报告各 5 错误／2 缺口保留；真实 EVTX 未验收。最终依据 artifacts/final-0.9.0-verification.json。

## 0.9.2 本轮验收

129自有测试通过／1平台跳过、WI34原生测试、实际CLI回归、合成采集／交付Electron和两个原生GUI基础操作通过。生产Electron只执行一次普通权限采集，JSON一天／EVTX整通道：3／10通道可读，7警告保留，整体partial，原报告5错误／2缺口。独立SQLite、附件源副本SHA、私有摘要／界面核对通过，无重采、无处置。LC为独立应用标识的轻量Debug桌面＋回环前端，非发布包验收；WI关闭自动扫描和更新。详细证据见final-0.9.2-verification.json，P0／P1总体仍未全部验收。
