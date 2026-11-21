# 0.6.1：完整 4 KiB NTFS 合成验收

日期：2026-10-27。目标为 RAW 与无父链固定 VHDX 的完整 NTFS／4096 字节逻辑扇区／XTS-AES-128／恢复密码闭环。公共 API、schema v4、生产依赖、上游提交和前八份补丁保持不变。

## 样本准备与独立性

GnuWin32 NtfsProgs 1.9.0 原二进制无法格式化普通文件，实际返回 win32_fstat() unimplemented；旧失败记录保留于 bitlocker-0.6.1-preparation.json 和 mkntfs 日志。最初本地修复该版本的普通文件 I/O 后，通过 pytsk3 验证了 4096 字节卷；由于它缺少所需的文件／目录创建 API，正式工具改用固定来源 NTFS-3G 2022.10.3。

正式工具使用本机既有 MinGW-W64 GCC 13.2.0 构建。适配仅为普通文件的 64 位读写／定位／刷新／stat、构建兼容宏和固定数字测试所有者 0；无宿主账户映射、设备 ioctl、驱动、挂载、WSL 或系统安装。NTFS 格式化与文件／目录创建由独立 NTFS-3G 库完成，生产软件不链接它。来源归档、GPL 许可证、适配源码及构建入口位于 scripts/fixtures/ntfs3g 和 scripts/build-ntfs-fixture-tools.py，工具哈希见验证清单。

正式样本为 32 MiB NTFS 3.1 明文，扇区、簇、MFT 记录均为 4096 字节。包括驻留小文件、2097189 字节非驻留文件、nested/deep 嵌套目录、128 个分页文件与 27 字节受控删除文件，共 132 个用户文件。删除样本仅清除指定 MFT 记录的 IN_USE 标志并保留目录索引，明确模拟残留索引，不宣称复现完整 Windows 删除过程。

Python 独立加密器按 4096 字节生成 XTS tweak，重定位完整引导扇区；正式格式包括三份 64 KiB FVE 元数据、数据集头与带类型的 VMK datum。原有 512 字节输入默认行为与输出保持一致，三算法清单与 0.6.0 逐项相等。

加密卷位于 64 MiB GPT RAW 中，分区 startLba=256、sectorSize=4096、字节偏移 1048576；固定 VHDX 虚拟容量同为 64 MiB、实际文件 72 MiB、数据块 1 MiB。两个来源的完整逻辑流由 libvhdi 比对；完整 32 MiB 解密明文由 libbde 比对，pytsk3 独立核对文件内容、inode、尺寸、删除标志及目录结构。范围参照采用整扇区读取后切片，并与完整顺序明文交叉核对。格式化时间和卷号按每次生成结果记录，未声称整份新格式化镜像跨运行字节不变。

## 本轮最小修复

1. 残留目录索引条目原先硬编码 deleted=false，即使对应 MFT 记录已清除 IN_USE；改为读取实际 MFT 标志。元数据与读取能力保留。独立回归同时验证已删除空文件、普通文件和实际读取。
2. 较深测试工作目录使索引文件路径达到 261 字符。写入成功，但只读 SQLite URI 去掉 Windows 扩展路径前缀后无法打开。只读入口规范化现有路径，URI 保留并转义扩展前缀；保持 mode=ro、immutable=1。新增超过 280 字符索引的只读回归，原有特殊字符和 UNC 字符串用例保留。

两项记录为第九份 lovelycarve-ntfs-4kn-repairs.patch，共两个阶段文件，最终 28 个不同原生文件；没有新增命令，仍为 180 条 CLI。

索引时序回归继续捕获真实 pending 响应并延迟交付，未伪造节点字段。由于目录读取现在在索引完成前就正确显示删除状态，旧测试中“必须为 false”的预期已改为 true；pending→ready、界面刷新及操作来源检查继续保留。

## 实际验收

| 入口 | 本轮结果 |
| --- | --- |
| RAW／固定 VHDX：CLI 与应用 | 两者分别通过完整 32 MiB NTFS 明文 SHA-256、5 个范围、132 文件元数据／预览／哈希／核验导出、删除记录、名称／内容搜索／分页／跨扇区命中定位及重启历史 |
| 持久化只读审核 | 两份工作区各 264 条操作记录；各 2 条删除文件操作；原始文件指纹分别为 67108864／75497472 字节，分区 startLba=256、sectorSize=4096，原始与结果删除字段一致 |
| 实际 Windows Electron | RAW／固定 VHDX 分别通过错误密码、取消、普通／嵌套／删除文件、哈希导出、搜索定位、重开及重启；pageErrors 均为空 |
| 身份与竞态 | 固定 4Kn 副本变更后 SOURCE_CHANGED、旧指纹保留；RAW／VHDX 分别通过旧结果与替代会话隔离、原生身份不符及卸载阻止提交 |
| 512 字节回归 | 三算法完整合成矩阵／实际 Electron、固定 VHDX Electron、公开 RAW／动态 VHDX 的 21 文件／42 记录通过；旧生成器三算法清单与 0.6.0 完全相等 |
| 索引及普通检材 | 真实 pending→ready 元数据及 6 条 SQLite 记录、5 场景受控 Vue／真实 CLI 时序通过；目录／FAT12／固定 NTFS／明文及加密 iOS／2 GiB 文件操作回归通过 |
| 自有检查 | 13 个测试文件、54 通过／1 跳过；模块边界、类型及前端／Electron 构建通过 |
| 原生配方 | NTFS 45 项、filedb 4 项（含长路径及特殊字符）、BitLocker 库 60 项、独立读者 parity 7 项通过；实际 CLI 烟雾通过 |
| 基线 | 九补丁／28 文件阶段哈希及 CRLF 重放通过；上游提交、前八补丁、公共 contracts 及依赖锁不变 |

最终 CLI SHA-256：6e80fce9a3edce46c7d477f008c2435eef9a5dbd37cad8462dcb840a0781b909。
Dokan SHA-256：1ed0aaeb9f2ac4935743f2acc3e5eff0e22710afffebc1b5da7f431c72fde8be。
第九补丁 SHA-256：621f8adde232a697a94e0d01a53b0b6139a9a9615c7d9582961e03a5f3fb4332。

结构化结果见 artifacts/final-0.6.1-verification.json 和 audit-0.6.1-persistence.json。早期格式化、合成数据集头、错误密码测试值、删除标记、长路径及旧时序预期的失败日志保留，不计作成功。最终日志映射见验证包 VERIFICATION_MANIFEST.json，不能只凭 accepted／success／final 文件名后缀判断结果。

## 重跑入口

```powershell
python scripts/build-ntfs-fixture-tools.py
# 使用全新输出目录；当前隔离 libvhdi／libbde 及 pytsk3 依赖沿用 0.5.3。
python scripts/synthetic-bitlocker-4kn.py .work/4kn-new-run
pwsh -NoProfile -File scripts/build-native-windows.ps1
pnpm check
pnpm test:bitlocker:external --oracle .work/4kn-new-run/oracle.json
pnpm test:bitlocker:external --oracle .work/4kn-new-run/oracle.json --source .work/4kn-new-run/encrypted.vhdx --source-sha256 <oracle中的vhdx.sha256>
pnpm test:bitlocker:external:desktop --oracle .work/4kn-new-run/oracle.json
pnpm test:bitlocker:external:desktop --oracle .work/4kn-new-run/oracle.json --source .work/4kn-new-run/encrypted.vhdx --source-sha256 <oracle中的vhdx.sha256>
pnpm test:bitlocker:4kn:identity
pnpm test:bitlocker:4kn:races
pnpm test:bitlocker:4kn:vhdx-races
python scripts/verify-patches.py
```

Windows 构建与 CLI／Electron 验收顺序执行，避免二进制和 Dokan 占用；原生测试使用既有 just 配方。正式样本清单为 artifacts/bitlocker-0.6.1-4kn-oracle.json。

## 边界

本轮为完整合成 NTFS／4Kn、RAW 与固定 VHDX、XTS-AES-128 和恢复密码验收；Windows 创建的真实 4Kn 样本、动态 4Kn VHDX、其他 4Kn 算法与凭据仍未验收。公开 512 字节动态 VHDX 与三算法回归另记。未运行完整原生全量测试，不将准备失败或空环境变量的 harness 返回计为通过。
