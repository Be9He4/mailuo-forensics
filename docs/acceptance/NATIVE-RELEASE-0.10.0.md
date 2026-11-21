# P0-04 固定源码 Release 构建

`python scripts/verify-native-release.py wi` 和 `python scripts/verify-native-release.py lc` 分别从固定工作树复制源码到独立 `.work` 目录。复制前检查上游提交和本地批准补丁，LovelyCarve 同时检查插件 gitlink。每份构建单独记录源文件清单、锁文件哈希、实际工具链、Release 命令、PE 依赖和生成的二进制哈希。

LovelyWinInspect 使用 Cargo 锁定离线 Release，运行版本和帮助入口。LovelyCarve 使用上游 Windows 轻量 Release 配方的特性设置，增加锁定参数，验证独立 CLI 的 JSONL v3 声明及合成目录中的精确范围字节。两套构建均使用本机已准备的 MSVC 和 Rust 1.99.1。测试前后对照现有默认二进制、DLL 和前版归档的登记哈希。

产物生成后，用 `python scripts/audit-native-release.py <该次 .work 目录>` 独立核对二进制架构和实际哈希、工作副本与构建回执。构建和审核通过后再登记场景。

2026-11-11，两套固定源码及已登记补丁的 x64 Release 构建通过，已核对锁文件、工作副本、PE 架构、二进制及既有产物哈希。核对本地回执时需保留对应的两份独立 `.work` 目录。

| 产物 | 独立核对 | SHA-256 |
| --- | --- | --- |
| LovelyWinInspect 0.1.1 | 63 个源文件、版本与帮助入口退出 0，回执 `artifacts/p0-04-wi-release.json` | `f3527fb28b61b9022c4ed280ce8d2adace4e70157215f8def4cc2fc0a504849a` |
| LovelyCarve 1.2.0 轻量 CLI | 2,674 个源文件、版本、独立 JSONL v3、精确范围字节，回执 `artifacts/p0-04-lc-release.json` | `23f2c7bef6a176d9524dc4bf6969e2094e623206e7abf9d1e527e5dfcd9e2053` |
| LovelyCarve 随附 `dokan2.dll` | 同次产物的 x64 PE 及哈希 | `4432ff5a5261f5d402e2485b823e6f821a0b9a751d5f94ac063ce9a763bf76f7` |

LovelyCarve 链接产生 OpenSSL 静态库缺少 PDB 的 LNK4099 警告，构建和上述探测正常完成。DLL 核对限于文件和架构，驱动安装及挂载待验。

当前工具路径和项目默认目录缺少完整构建需要的 OpenCV contrib 头文件、匹配库及 CUDA 工具。两套原生 GUI 的 Release 完整流程、依赖分发和干净 Windows 验收仍待实测。[验收总表](REPORT.md)
