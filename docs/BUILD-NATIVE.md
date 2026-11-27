# 原生引擎构建与核验

主应用使用 Node.js，原生引擎按固定上游版本独立构建。构建产物和现场行为需要分别验证。

## LovelyCarve

先读取上游 AGENTS.md、docs/DEVELOPMENT.md 与 justfile。按其要求准备 Rust 1.99 或更高、just 和平台工具链，初始化固定插件子模块。Linux CLI 不启用 desktop，也不需要图形运行库；OpenSSL、pkg-config 及其他原生依赖仍按实际构建检查。

在上游根目录执行其规定配方：

```bash
just run-cli system get
```

正式 CLI 和完整可选能力分别使用上游 `just build-cli`、`just build-cli-full`。不要为了获得普通 CLI 而启用 Tauri desktop 或 OCR／OpenCV。将构建出的 CLI 通过 `MAILUO_LC_CLI` 交给主应用，再点击引擎探测。探测成功仅证明握手，不代表所有命令已接入。

验证读取需在同一会话中打开合成检材，读取文件目录和范围，再与独立已知字节比较。格式支持以固定版本专题的限制为准。

若 `ort-sys` 的默认下载源不可达，可准备微软官方 ONNX Runtime 1.24.2 运行库，使用该依赖支持的 `ORT_LIB_LOCATION` 与 `ORT_PREFER_DYNAMIC_LINK=1` 指向真实库目录。动态链接时还需正确设置运行库搜索路径，包含其 SONAME（Linux 的 `libonnxruntime.so.1`）。这属于构建／运行配置，不修改固定源码，也不表示可以省略该运行库。来源及文件哈希应记录；完整发布需另行处理依赖分发。

Linux x64 开发环境可运行 `python3 scripts/bootstrap_ort.py`，从 `engines/runtime.lock.json` 固定的微软发布包提取并校验运行库。然后将 `ORT_LIB_LOCATION` 指向输出目录，设置 `ORT_PREFER_DYNAMIC_LINK=1`，并在运行 CLI 时将同一目录加入 `LD_LIBRARY_PATH`。该脚本只写项目内的 runtime 目录，不安装系统库。

原生链路验证：

```bash
node --import tsx scripts/verify-native.ts
```

该脚本使用真实 CLI 和合成文件验证握手、打开、目录与字节读取。缺少 CLI 或运行库时会失败，不会退回协议 peer。

### 本次 Windows 开发构建

使用 Rust 1.99.1、MSVC Build Tools、just 1.59.0 和 MSVC x64 静态 OpenSSL。当前机器项目内已有 `.tools/bin/just.exe` 与 `.tools/openssl-builder` 构建的静态库，可执行：

```powershell
pwsh -File scripts/build-native-windows.ps1
pnpm test:native
pnpm test:native-app
$env:MAILUO_LC_CLI = (Resolve-Path 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe').Path
pnpm test:desktop
```

源代码包不附 `.tools`、Rust 工具链或原生二进制。新机器应按上游文档准备这些依赖，随后传入 `-OpenSSLDir`、`-OpenSSLLib` 和可选 `-JustPath`。脚本调用原 `just run-cli` 配方，不修改全局默认工具链或 PATH。静态库目录需与 MSVC／目标架构匹配；当前 debug 构建不是正式便携发布物。

Windows `cargo run` 会把构建目录加入临时 DLL 搜索路径，不能代替独立可执行文件验收。脚本从本次 dokan-sys 的唯一构建输出复制 `dokan2.dll` 到 CLI 旁，并再直接执行 `system get`。不同内容的已有 DLL 拒绝覆盖；这一步不安装挂载驱动。当前系统还提供 DirectML 与 VC 运行库，干净环境及完整运行库分发仍需单独验证。

### Windows x64 Release 与工作区隔离

先核验 `python scripts/upstream_patches.py`。使用同一套 Rust 1.99.1／MSVC x64／静态 OpenSSL，设置 `OPENSSL_DIR` 和 `OPENSSL_LIB` 后，从 LovelyCarve 根目录运行 `just build-cli`。可用 `CARGO_TARGET_DIR` 指定独立构建目录，用 `DOKAN_DLL_OUTPUT_PATH` 把本次构建的 DLL 输出到 Release CLI 同目录；不需要启用 QR／OCR 或安装挂载驱动。

应用优先使用绝对路径 `MAILUO_LC_CLI`，不指定时仍探测原 Debug 路径。Windows 工作区传入 `LOVELYCARVE_CLI_DATA_HOME`，将原生登记簿和插件目录限制到本工作区；须选用在 `system get` 中声明 `cliDataHomeOverride: true` 的新版 Release CLI。原生 CLI 直接运行而未传该变量时仍使用系统默认目录；Linux 保留 `XDG_DATA_HOME`。验收请使用新建的工作区、独立桌面 profile 和只含合成数据的检材。

`test:native-app` 使用真实应用服务验证逻辑目录及独立构造的 FAT12 RAW 合成镜像；详细结果、哈希与限制见 VERIFICATION.md。仅设置真实 CLI 时桌面测试才追加原生 UI 链路。

0.1.4 的固定基线上包含目录读取、实际根身份和 iOS blob 句柄补丁，共修改七份上游文件（含定向测试及 vendor 变更说明）。先运行 `python scripts/bootstrap_upstream.py` 恢复或核验补丁，再构建。Windows 构建入口会先执行 `scripts/upstream_patches.py`，仅接受锁定的提交、补丁文件和修改后源码哈希。旧 CLI 没有目录 sourceIdentity 时，应用会明确拒绝目录登记／重开。运行原生测试后如需记录最终 CLI 哈希，应先用本构建入口重新构建，再对该二进制执行应用验收。目录及 iOS 定向配方为 `just test folder_image`、`just test-ios-backup --test streaming`。

0.2.0 增加独立单文件任务补丁，原始提交与 0.1.4 读取补丁不变。bootstrap 顺序应用两补丁，核验包含新增源文件的 14 文件清单；原始 CLI 174 条、本地新增 1 条分别盘点。新增能力需重新构建本轮 CLI，不能用旧 CLI 的握手成功替代文件任务验收。相关原生配方为 `just test file_jobs`、`just test folder_image`、`just test-cli`。最终按本 Windows 构建入口重建后，再运行应用验收并记录二进制哈希。

0.2.1 的文件任务补丁增加导出 expectedParent 和 Windows 目录路径句柄固定，详见 third-party/patches/README.md。恢复当前锁定补丁后重建 CLI；原生定向测试及独立应用复现入口见 REPAIRS-0.2.1.md。

0.3.0 搜索补丁需在前两补丁之后应用；重叠文件按最终阶段核验，python scripts/verify-patches.py 可逐阶段在干净 CRLF 基线复核。原生定向配方 just test global_search；测试后重建最终 CLI，再运行 pnpm test:search、pnpm test:search:identity、pnpm test:search:desktop。

## LovelyWinInspect

需要 Windows 及其规定的 Rust／Visual Studio 构建条件。原项目已经有 `--json`，但不代表所有动态功能和处置动作都具有命令行入口。未来 worker 必须逐项核查 collect、analysis、report、actions 与 UI 回调。

当前工作台仅导入原 JSON，不会在分析机执行其中的进程、服务或文件处置。Windows worker、权限、只读行为、动作审计和打包仍需按计划验收。

0.3.1 第四补丁 lovelycarve-checked-open.patch 必须接在前三补丁之后；原始 174 条和本地 4 条扩展分列，实际 CLI 178 条。just test checked_source 后按本页 Windows 配方重建，再验收实际产物。四补丁涉及 19 份最终文件，支持逐阶段 CRLF 重放。

0.3.2 追加第五补丁 lovelycarve-search-repairs.patch，前四补丁字节不变。原生定向配方 just test folder_limit；随后重建最终 CLI。旧索引兼容验证需要构建前保留 0.3.1 CLI 与 dokan2.dll：通过 MAILUO_PREVIOUS_LC_CLI 指定旧 exe（默认 artifacts/cli-0.3.1/lovelycarve-cli.exe）。旧 CLI SHA-256 为 db4b6bc4ec5165e78e920253fae5f05fa69eb114fe05c442c0fc8c44b1cfb619。test:search:completeness 用旧 CLI 生成临时案件索引，再用当前 CLI 验证重建；它只生成一个压缩合成备份，不创建 25 万个宿主文件。

0.4.0 第六补丁 lovelycarve-ios-unlock-jobs.patch 在前五补丁后应用，涉及 12 个阶段文件，最终共 23 个不同文件；原始 174 条 CLI 加 5 条扩展，运行 179 条。原生配方 just test folder_image::ios_tests 后按本页 Windows 配方重建。应用入口 pnpm test:ios、pnpm test:ios:races、pnpm test:ios:desktop。竞态脚本需 Python cryptography，读取固定工具生成自有慢速 PBKDF2 样本并禁止打印其密码；不修改上游工具。

## 0.5.0 补充

第七补丁 lovelycarve-bitlocker-jobs.patch 在前六补丁后应用，当前为 180 条 CLI。Windows 构建入口通过 dokan-sys 自带的 DOKAN_DLL_OUTPUT_PATH 直接输出本次构建依赖的 DLL，再独立启动 CLI 核验；不再从多个 Cargo 目录猜选 DLL。首次执行原生完整检查需要该固定工具链的 rustfmt 和 clippy 组件。

应用验证运行 pnpm test:bitlocker、pnpm test:bitlocker:races、pnpm test:bitlocker:desktop。合成器依赖 Python PyCryptodome，仅向新建的自有输出目录写入；完整明文比对与原生测试命令见 IMPLEMENTATION-0.5.0.md。


## 0.5.1 算法兼容验证

原生源码和七补丁不变，仍为 180 条 CLI。运行 just test-bitlocker 验证六方法 × 512／4096 字节读者向量；外部环境变量未配置的 oracle 会直接返回，不计为外部镜像验收。

pnpm test:bitlocker:matrix 使用 Python PyCryptodome 与 cryptography 在新工作目录生成 CBC-128、XTS-128、XTS-256 完整 NTFS 样本；pnpm test:bitlocker:matrix:desktop 验证三方法的实际 Electron 流程。默认 CBC 生成方式与原回归入口保留，所有脚本从 package.json 获取当前版本，避免版本断言或新报告继续沿用 0.5.0。


## 0.5.3 公开外部 oracle

原生源码、七补丁及现有 CLI 无变动，本轮未重建原生。PowerShell 中将 `BDE_XTS_ORACLE` 设置为实际完整 `vault.raw` 路径，再在 LovelyCarve 根目录执行 `just test-bitlocker --test oracle_vault -- --nocapture`。本轮确实执行 1 个测试、8 个扇区摘要并通过；其余 env-gated oracle 没有运行。应用和 Electron 入口为 `test:bitlocker:external`、`test:bitlocker:external:desktop`，必需传 `--oracle`；材料及隔离测试依赖见 IMPLEMENTATION-0.5.3.md。

## LovelyWinInspect（0.8.0）

固定提交、Cargo.lock 和原生版本 0.1.1 不变，应用版本与原生版本分列。Windows 使用现有 Rust 1.99.1／MSVC，执行 `pwsh -NoProfile -File scripts/build-wininspect-windows.ps1`；脚本运行上游 `cargo test --locked` 和 `cargo build --release --locked`，不使用 UPX。产物为 third-party/LovelyWinInspect/target/release/LovelyWinInspect.exe。

`pnpm test:wininspect:live` 是显式当前机器／当前权限／一天的真实采集和输出失败复现，原始数据仅在 .work 私有目录；随后 `pnpm test:wininspect:desktop` 验证实际报告导入。默认自有检查不进行现场采集。开发状态和 0.8.0 验证记录区分进程运行、报告有效和覆盖缺口。
