# 0.6.0：VHDX 直接解锁

日期：2026-10-27。接入无父链固定／动态 VHDX 的 BitLocker 恢复密码解锁，沿用现有检材工作台；公共 API、schema v4、默认元数据指纹和上游固定提交不变。

## 实现

- 原生异步任务与适配器允许 RAW／VHDX，界面更新支持提示。文件选择器已有任意文件入口，无需修改。
- 原生 VHDX 读者提供虚拟磁盘字节，BitLocker 在该逻辑流上解密；未挂载、未在应用中转换 RAW。指纹绑定原 VHDX 文件的路径、文件身份、实际大小和纳秒修改时间；分区几何及导出长度使用虚拟磁盘坐标。
- 验收发现封装镜像内容搜索的 worker 重开会话后丢失内存解锁状态。已解锁 BitLocker 的搜索改为共享原会话及其同步读取器；扫描及匹配后哈希均复用该选择，不复制凭据或另建解密会话。
- 会话代次、取消、原子发布、索引刷新、删除状态和重开流程继续使用既有实现。源变化仍返回 SOURCE_CHANGED，不覆盖登记基线。
- 第八份补丁 lovelycarve-bitlocker-vhdx.patch 涉及任务准入和搜索会话两处；前七补丁保持字节不变。八补丁共 26 个不同文件，CLI 仍为 180 条。

## 样本与独立参照

动态样本复用 0.5.3 的 BelkaCTF 6 原始 vault.vhdx，SHA-256 为 877fff02e22383cccd511e9e94a77c83f7acbcc789e0ed9d2343e1c89234da3f。实际容器 608174080 字节，虚拟磁盘 2097152000 字节，FileParameters flags=0、块大小 33554432：动态且无父链。独立 RAW、libbde 明文、pytsk3 文件与删除元数据参照的来源和获取方式见 IMPLEMENTATION-0.5.3.md。

固定样本由 scripts/synthetic-bitlocker-vhdx.py 在新工作目录生成。复用固定 QEMU 模板的头部和元数据，填充预留数据区域，建立 1 MiB 的 FULLY_PRESENT 块映射；包含两个独立 Python 加密的 XTS128／NTFS／512 分区。模板不修改，输出容器由独立 libvhdi 完整解码并与输入 RAW 逐字节比较。容器 16 MiB、虚拟磁盘 8 MiB；完整 NTFS 明文来自固定 testfs1。它是合成样本，不代表 Windows 创建的固定容器已经实测。

参照 RAW／明文及完整镜像导出只用于验证；产品没有新增全镜像解密导出入口。

## 重跑

先按 IMPLEMENTATION-0.5.3.md 准备隔离的 libvhdi／libbde 和公开材料。所有输出使用新的工作目录。

```powershell
pwsh -NoProfile -File scripts/build-native-windows.ps1
pnpm check
pnpm test:bitlocker:vhdx
pnpm test:bitlocker:vhdx:desktop
pnpm test:bitlocker:vhdx:races
pnpm test:bitlocker:external --oracle .work/bitlocker-0.5.3/oracle-final.json --source .work/bitlocker-0.5.3/vault.vhdx --source-sha256 877fff02e22383cccd511e9e94a77c83f7acbcc789e0ed9d2343e1c89234da3f
pnpm test:bitlocker:external:desktop --oracle .work/bitlocker-0.5.3/oracle-final.json --source .work/bitlocker-0.5.3/vault.vhdx --source-sha256 877fff02e22383cccd511e9e94a77c83f7acbcc789e0ed9d2343e1c89234da3f
python scripts/verify-patches.py
```

Windows 构建会更新 CLI／Dokan 文件，必须与实际 CLI、Electron 测试顺序运行，避免加载中的二进制导致共享冲突。此次初次并行运行的构建失败保留在日志中，不计为构建通过。

## 验收结果

| 入口 | 本轮结果 |
| --- | --- |
| 动态 VHDX：真实 CLI／应用 | 原容器直接解锁；5 组范围、21 文件内容／预览／哈希／核验导出、10 删除元数据、搜索偏移／分页／定位及重启后 42 条记录通过 |
| 固定 VHDX：独立及真实 CLI | libvhdi 完整逻辑流与独立输入一致；两分区完整 NTFS 明文、非对齐／跨 1 MiB 块范围、虚拟导出长度通过；坏头拒绝，截断数据的严格读取失败 |
| 来源及会话 | 指纹实际为容器 16 MiB，虚拟容量 8 MiB；RAW／VHDX 分别登记；修改测试副本并重启后 SOURCE_CHANGED、旧基线保留；VHDX 旧任务／替代会话、原生指纹不符和卸载阻止发布通过 |
| Windows Electron | 固定和动态各自完成真实窗口／preload／IPC／CLI、哈希导出、搜索定位、取消、重开与重启；pageErrors 均为空；动态删除锁文件标记及可读性通过 |
| RAW 回归 | 三算法完整合成矩阵与三算法 Electron、公开 RAW 的 21 文件／42 记录、索引时序／受控 UI、会话竞态通过 |
| 普通检材回归 | 目录／FAT12／固定 NTFS、明文及加密 iOS 和 2 GiB 流程本轮通过；此项使用首次 0.6.0 CLI，之后原生变动仅为已解锁 BitLocker 搜索共享会话 |
| 自有检查 | 模块边界、类型、13 测试文件／54 测试通过、1 跳过，前端及 Electron 构建通过 |
| 原生配方 | just test-vhdx 共 61 项通过；just test --lib vhd 为 6 个 harness 成功，其中环境变量外部函数未配置、不计外部验收；just test-bitlocker --lib 共 60 项通过；just test-cli 的实际烟雾流程通过 |
| 补丁 | 八补丁／26 文件阶段哈希及 CRLF 重放通过；固定提交和前七补丁字节不变 |

最终 CLI SHA-256：9d4c76b422fc37020fbb257e69dce8180e0bef4625ecb0b0a3a340da159b5c93。
Dokan SHA-256：1ed0aaeb9f2ac4935743f2acc3e5eff0e22710afffebc1b5da7f431c72fde8be。
第八补丁 SHA-256：6e378a9bcbf0497b2b82432a2f2fcd3860647526bb57735d401bacccebe5eba6。

结构化结果见 artifacts/final-0.6.0-verification.json。成功入口日志带 accepted 或 final 后缀；早期动态搜索、桌面目录等待和并行构建失败日志保留，不计为通过。独立明文参照沿用 0.5.3 已验证的正式清单，本轮直接读取 VHDX，不将参照转换当作产品能力。

## 边界

本轮验收限定无父链的固定／动态 VHDX、完整 NTFS／512、48 位恢复密码。缺少父盘仍拒绝；不自动解析父链。完整 4 KiB NTFS、VHD 等其他加密封装及其他凭据未计入应用验收。读者向量、真实外部样本和合成容器分别记录。
