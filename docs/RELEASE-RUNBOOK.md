# Windows x64 发布操作手册

锁定原生程序后，在干净的发布检出上执行下列命令。默认交付标准桌面 ZIP、逐文件安装配置和独立采集端 ZIP；不启动现场采集，也不自动签名。

```powershell
pwsh -File scripts/build-release-windows.ps1
```

**输入与输出。** [分发清单](../scripts/release-manifest.json)的 `source` 相对仓库根，`baseline` 引用 [Windows 产物锁](../baseline.lock.json)。每个档位独立输出到 `artifacts/windows/<档位>/`。已有目录不会被覆盖。再次封包时用 `-Out` 指定新目录。

| 档位 | 用途与布局 |
| --- | --- |
| portable-win-x64 | 解压启动根目录的 `Mailuo.exe`。应用、能力索引与基线在 `resources/app.asar`；CLI、Dokan DLL、Worker、回滚程序、Response、属性助手、微信助手与插件在 `resources/app.asar.unpacked/dist/native/win32-x64/`。微信 Cargo 产物 `mailuo-wechat-copy.exe` 在发布布局中叫 `wechat-copy.exe`。根目录另含 AGPL、署名、licenses 和两份手册。 |
| full-win-x64 | 继承标准档，**替换**同位置的 CLI 为完整构建；增加同目录的 ORT／OpenCV DLL，`resources/ocr/` 的 det、rec、字典及 `resources/qrcode/` 的四个模型文件和许可。完整档可不分发；选了完整档，这些都必需。 |
| collector-win-x64 | 仅允许清单列明的 Go 引导程序、锁定的 Console Worker、collector-manifest、说明和许可（Go PATENTS 视工具链而定）。不带 Electron、Response 或旧 GUI。[采集端参数与退出码](../apps/collector/README.md)。 |

### 选择离线预览范围

`pnpm build` 默认生成标准预览：PDF、Word（含 DOC）、表格、PPTX、图片、音视频、归档与文本／代码都在本机渲染。需要 CAD、Draw.io、Typst、3D、地理／设计文件或旧版二进制 PPT 时，在**执行构建或封包的同一终端**设置 `MAILUO_RICH_ASSETS=full`。例如在 PowerShell 中：

```powershell
$env:MAILUO_RICH_ASSETS = 'full'
pnpm build
Remove-Item Env:MAILUO_RICH_ASSETS
```

预览范围与上表的原生 CLI 档位独立；同一次封包的桌面档位共用本轮 renderer。若要发两种预览范围，应分两次构建并指定不同的输出目录。主进程／preload 的外部 sourcemap 留在 `dist/main.cjs.map`、`dist/preload.cjs.map`，排障时与本次 CJS 一同保存；不进入客户 ASAR。

### 按工作内容运行检查

| 当前工作 | 命令 |
| --- | --- |
| 修改应用、脚本或测试 | `pnpm check:static`：Prettier、类型感知 Oxlint、模块边界、类型检查。格式问题用 `pnpm format` 修复。 |
| 运行应用回归并产出桌面构建 | `pnpm check`：边界、类型、Vitest、生产构建及 sourcemap 校验。 |
| 校验验收登记、回执规则与发布装配 | `pnpm check:acceptance`：登记自检、登记测试与合成装配测试，不执行待分发二进制。 |
| 复验某一功能 | 用 `pnpm run` 查找原有的 `test:<功能>`、`test:<功能>:native` 或 `test:<功能>:desktop`；后两类按各自配方准备 CLI、合成样本或图形环境。 |

## 1. 在发布检出准备依赖

用 Windows x64、PowerShell 7.3+、Git、Node 24+、pnpm 11.25.0、Python 3.11+、Go 1.23+、Rust 1.99.1、MSVC x64／Windows SDK、just、Bun 与静态 OpenSSL。安装程序编译另需 Inno Setup 6.3+。采用与 Linux 一致的源码检出字节（克隆时 `git -c core.autocrlf=false clone ...`，子模块同样关闭自动换行）；保留批准的顺序补丁，不能取上游 main。

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
git submodule update --init --recursive
python scripts/bootstrap_upstream.py --no-inventory
python scripts/upstream_patches.py
pnpm install --frozen-lockfile
```

离线机须预先备好 npm、Cargo、Go 工具链和原生依赖。从可信构建缓存复制原始 Electron ZIP，或在联网的准备机执行：

```powershell
$pin = (Get-Content -Raw scripts/release-manifest.json | ConvertFrom-Json).electron
New-Item -Force -ItemType Directory (Split-Path $pin.source) | Out-Null
if (!(Test-Path -LiteralPath $pin.source)) {
    Invoke-WebRequest 'https://github.com/electron/electron/releases/download/v45.0.0/electron-v45.0.0-win32-x64.zip' -OutFile $pin.source
}
if ((Get-FileHash $pin.source).Hash -ne $pin.sha256) { throw 'Electron ZIP 摘要不符' }
```

装配同时对照发布清单和冻结 npm 包的 checksums.json；不要重新压缩已安装的 Electron。

## 2. 编译原生程序；先验再锁

以下在仓库根、已设置 MSVC 和 `OPENSSL_DIR`／`OPENSSL_LIB` 的终端执行。详细配方见[原生构建说明](BUILD-NATIVE.md)。使用单独的目标目录保留标准与完整 CLI，两者不可共用一个摘要。

```powershell
$root = (Get-Location).Path
$env:RUSTUP_TOOLCHAIN = '1.99.1'
$env:CARGO_TARGET_DIR = "$root/.work/windows-native/standard"
$env:DOKAN_DLL_OUTPUT_PATH = "$env:CARGO_TARGET_DIR/release"
New-Item -Force -ItemType Directory $env:DOKAN_DLL_OUTPUT_PATH | Out-Null
Push-Location third-party/LovelyCarve
just build-cli
Pop-Location
& "$env:CARGO_TARGET_DIR/release/lovelycarve-cli.exe" system get
Remove-Item Env:CARGO_TARGET_DIR,Env:DOKAN_DLL_OUTPUT_PATH
Push-Location third-party/LovelyCarve
bun scripts/build-plugins.mjs --release
Pop-Location
Push-Location third-party/LovelyWinInspect
cargo build --release --locked --no-default-features --bin LovelyWinInspectWorker --bin LovelyWinInspectResponse
cargo build --release --locked --bin LovelyWinInspect
.\target\release\LovelyWinInspectWorker.exe --describe
Pop-Location
pnpm build:wechat-copy
```

核对 CLI 的 JSONL v3、工作区隔离标记及标准档 QR/OCR 禁用；核对 Worker 的协议、W2／W3 能力与只读命令。对照本次构建的 `dokan2.dll` 和清单内的 DLL；如不同，审查本次构建所用 DLL、修订其路径和摘要，不能借用旧 DLL 来通过校验。对 CLI、插件、微信助手及 WI EXE 分别保存 `dumpbin /DEPENDENTS` 结果；如果导入表需要额外非系统库，先补全分发清单、许可和锁，再装配。

**选择完整档时**，先按固定上游准备 OpenCV 4.13.0 contrib（含 wechat_qrcode）、LLVM、ORT 开发库。另设 `CARGO_TARGET_DIR="$root/.work/windows-native/full"`、`DOKAN_DLL_OUTPUT_PATH="$env:CARGO_TARGET_DIR/release"`，建好目录，在 LovelyCarve 根运行 `just build-cli-full`，随后清除两变量。Windows 配方启用 ocr-cuda；本清单的 ORT 1.24.2 为 Windows x64 CPU 运行库，目标是验证 **CPU 回退**。CUDA 加速需要另外锁定匹配的 provider、CUDA/cuDNN 依赖并取证，不能凭该配置宣称可用。

离线准备 ORT：在有网络的准备机执行第一行，在仓库根执行第二行。从微软发布的 Windows wheel 只提取 DLL、LICENSE 和 ThirdPartyNotices，不安装 Python 模块。构建机无需 Python 3.12。模型和 OpenCV DLL 使用固定上游实文件；将核准的模型来源／再分发条款、OpenCV 许可放入清单指定的位置。缺许可或缺摘要不装配完整档。

```powershell
python -m pip download --no-deps --only-binary=:all: --platform win_amd64 --python-version 312 --abi cp312 --implementation cp onnxruntime==1.24.2 -d .work/windows-deps
python scripts/prepare-release-ort.py
```

**锁定候选。** 签名会改变摘要：须签名的输入先签再验。用下列命令读取本次实际产物的摘要；审查后把 WI 三个产物的 repo 相对路径／SHA-256 写入 baseline.lock.json 的 offlineWorkerArtifact、collectorArtifact、responseArtifact。fileAttributesArtifact 对照受跟踪的助手及其运行时常量。将其他已验证构建对应的摘要填入分发清单（完整 CLI 单列在 replaceCli）。`null` 表示还没有批准的产物，不是可选或通配符。

```powershell
Get-FileHash third-party/LovelyWinInspect/target/release/*.exe -Algorithm SHA256
Get-FileHash .work/windows-native/standard/release/lovelycarve-cli.exe,.work/wechat-copy/release/mailuo-wechat-copy.exe
Get-FileHash third-party/LovelyCarve/plugins/target/release/lc-plugin-host.exe,third-party/LovelyCarve/plugins/linuxinfo/linuxinfo.dll,third-party/LovelyCarve/plugins/linuxinfo/schema.json
```

改基线后按[验收登记规则](acceptance/README.md)复验受影响场景、更新版本化登记；不能把旧回执换个摘要继续计数。审查并提交源码、锁及相应记录后再装配；未提交改动、未跟踪源码、上游额外改动或补丁阶段摘要不符都会阻断。临时二进制留在清单指定的构建目录，不进入源码提交。

## 3. 跑 Windows 回归并封包

在隔离工作区以合成检材执行以下回归；`MAILUO_LC_CLI` 指向本轮 Release。`MAILUO_SYNTHETIC_ONLY=1` 同样作用于封包入口的回归，跳过会读取宿主进程及防火墙的 WI14 探针。锁定 Worker／wx helper 与应用匹配后再跑桌面功能回归。W4 提权处置和真实采集只在另行授权的专用 VM 执行。

```powershell
$env:MAILUO_LC_CLI = "$root/.work/windows-native/standard/release/lovelycarve-cli.exe"
$env:MAILUO_WI_REQUIRE_NATIVE = '1'
$env:MAILUO_SYNTHETIC_ONLY = '1'
pnpm check
pnpm test:acceptance
pnpm test:native
pnpm test:native-app
pnpm test:desktop
pnpm test:wechat:desktop
pnpm test:memory:desktop
pnpm test:assistant:desktop
python scripts/verify-release-readiness.py
# 在当前 PowerShell 会话中调用，传入两个或三个档位。省略 -ISCC 只生成 .iss。
./scripts/build-release-windows.ps1 -Profile portable-win-x64,full-win-x64,collector-win-x64 -ISCC (Get-Command ISCC.exe).Source
Remove-Item Env:MAILUO_LC_CLI,Env:MAILUO_WI_REQUIRE_NATIVE,Env:MAILUO_SYNTHETIC_ONLY
```

一键入口会从本次源码重建 dist 并运行自有检查和登记校验。装配器不执行待分发 EXE，独立采集端复用已有 Go 构建入口。安装模板按实装文件展开，不用递归通配符，也不装驱动。安装包、ZIP 和 .iss 的 SHA 在交付目录根；如在封包后为安装程序签名，须对**已签的最终文件**重新生成外层校验行并验证签名，保存签名身份和带时间戳的回执。

## 4. Linux 排练与离线核验

```bash
pnpm build
python3 scripts/verify-release-readiness.py
python3 tests/release_assembly_test.py
python3 scripts/assemble-windows-release.py --dry-run --profile full-win-x64
```

源码开发中的预检用第二行；装配器（包括 dry-run）要求干净检出。普通 dry-run 检查脚本、AGPL、构建、上游锁、路径及已有产物摘要，输出 pendingInputs，不写包。统一发布入口核对全部 baseline 产物，包括只装采集端时；仅持有 Worker 的单独构建仍可使用原有 `scripts/package-collector.py`。传入 `--staging-dir DIR` 后缺件或缺锁也报错：DIR 是**单档位的替代输入**，相对名是 native 表的键或 Electron ZIP 原名；可不搬运已有的锁定源文件。采集端的 DIR 只允许 Worker。替代目录不能提供锁；测试在独立临时 Git 项目中使用独立合成锁，绝不改生产锁。

解压后，从源码／校验工具目录执行：

```powershell
python scripts/assemble-windows-release.py --verify D:/unpacked/portable-win-x64
```

相同的输入字节和源码提交生成相同的包内清单。release-manifest.json 绑定项目提交、基线与分发清单摘要，以相对 POSIX 路径列出每份载荷的字节数和 SHA-256，含应用归档、实际解包的 EXE/DLL 与许可。SHA256SUMS.txt 再覆盖清单本身；UTF-8、LF、按路径排序，文件名与小写摘要间有两个空格。校验文件不自哈希。外层 ZIP 摘要绑定整包，接收方须从可信交接渠道取得外层摘要或签名；包内自检会拒绝漏件、多件及篡改。

## 5. 干净机放行与回滚

本版首次打开旧工作区会升级到 SQLite v11。先按[工作副本升级与回退步骤](EXPORT-WORKSPACE-V11.md)演练，并确认接收方能读取默认的 2.0 导出清单；需要旧格式时在「更多目录操作」选择逐文件附基线。

- 在无开发工具、无相关 PATH／MAILUO_* 覆写的 Windows 10 和 11 x64 普通账户，从不同工作目录离线启动便携版和安装版。核对签名、安装／首启、能力索引、离线预览和许可证；用合成检材验证 CLI、插件、微信副本、Worker 与属性助手从真实解包目录运行。
- 标准档验证禁用提示；完整档用已知文字／QR 及异常图像核对启用态、模型加载和可复核结果。独立采集端先 --describe；在获授权目标分别复验成功、部分、取消、缺件拒绝，并在桌面导入报告和附件。
- 更新前关闭应用并备份整个工作区与旧版已验包。用工作副本验证升级／重开；卸载应只移除应用，不碰工作区或检材。回退时恢复旧程序及其兼容的工作区备份，勿用旧版本直接写新版 schema。只回滚采集实现时显式设 `MAILUO_WI_COLLECTOR=legacy` 并重启，核验旧程序身份，再删除变量、重启验证恢复 Worker。
- 记录最终程序身份、干净机行为与回滚结果，按[发布限制](PARITY-REPORT.md)补齐八小时浸泡、VM-3B 等正式门槛。`pnpm acceptance:release` 返回 0 且签名、干净机和对应源码／许可交接完成，才放行正式版本。
