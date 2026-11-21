# 0.5.0 BitLocker 分区解锁

## 已实现行为

RAW 文件镜像中的 BitLocker NTFS 分区可用 48 位恢复密码解锁。界面显示分区、公开卷元数据、锁定状态，以及独立的索引准备／成功／失败状态。解锁结果保留原镜像和分区 ID，不创建 iOS 式子镜像，不写回源文件。

分区选择清空旧目录、预览、历史路径和游标。搜索请求及 SearchRun 保存 volumeKey；文件名索引、内容搜索和分页都限定于当前选择的 part:N。两个分区都解锁时也不合并结果。普通目录及 iOS 的搜索语义保持原样。

SourceView 增加 bitlocker-unlocked 和分区几何／卷 GUID；稳定 ID 基于检材 ID 与分区身份，不含恢复密码。文件来源按实际节点分区生成。内容搜索历史可离线读取；定位须选择、解锁原分区并核对当前字节。哈希与核验导出对应解密后的文件字节。

释放、重新打开和重启会重新锁定，不保存解锁凭据。恢复密码通过 IPC／CLI 标准输入传递，表单在提交、切换和卸载时清空；不承诺 JavaScript 字符串物理清零。取消等待现有 KDF 检查点及原生终态，不显示虚构的字节进度。

## 接口及原生补丁

- 应用接口：bitlocker.status、bitlocker.select、bitlocker.unlock；任务复用现有取消入口和每检材互斥。
- searches.start 与 SearchRun 增加可选 volumeKey；TaskRecord 增加 bitlockerResult。schema v4 不变，字段存入既有 JSON，旧记录无需迁移。
- 第七补丁 lovelycarve-bitlocker-jobs.patch 新增 bitlocker jobs create。先准备解密卷，再检查源元数据、会话与案件代次、取消状态后提交；结果写入任务视图后才发布成功。旧同步解锁命令不变。
- 仅淘汰目标分区旧索引及遍历缓存，重建该分区快照。BitLocker 的 NTFS 打开失败直接使索引失败，不能退回并发布完整空索引。锁定分区不借用旧索引浏览。
- 同一检材新会话等待已有关闭完成，防止原生案件锁冲突；未增加自动重试。
- Windows 构建使用 dokan-sys 自带的 DOKAN_DLL_OUTPUT_PATH 输出本次依赖 DLL，避免 CLI／desktop 构建并存时猜选旧产物。

## 复现入口

Python 合成器需要 PyCryptodome，仅用于测试。它读取固定上游的完整 2 MiB NTFS testfs1，用独立 AES-CCM／CBC 实现生成两份不同恢复密码的加密卷，以及损坏 NTFS 样本；不运行上游原位生成器，不修改其样本。应用验证再加入一个自有 FAT12 分区。

```powershell
pnpm check
pnpm test:bitlocker
pnpm test:bitlocker:races
pnpm test:bitlocker:desktop
python scripts/verify-patches.py
```

完整字节原生测试另行生成自有目录后运行，路径替换为实际合成输出：

```powershell
python scripts/synthetic-bitlocker.py <新的合成输出目录>
$env:MAILUO_BDE_FIXTURE = '<合成输出目录>\two-bitlocker.img'
# 在 LovelyCarve 目录，使用 BUILD-NATIVE.md 的工具链与 OpenSSL 环境：
just test --lib bitlocker_job_tests -- --ignored
```

## 验证边界

验证范围为自有合成 RAW、512 字节扇区、AES-128-CBC、完整 NTFS 和混合 FAT12；完整 NTFS 逻辑字节与独立明文逐字节相同，含跨扇区非对齐读取。其他算法、4 KiB 扇区、EWF／虚拟磁盘容器、Windows 实际生成卷和未知损坏变体不计为本增量验收通过。

不开放物理设备、挂载、其他密钥类型、整卷解密导出或单分区重新锁定。源指纹仍为既有元数据核验，不等于内容哈希验证，也没有扩展为所有镜像容器的句柄身份绑定。

详细结论见 REVIEW-0.5.0.md；日志、样本哈希及交付归档清单分别见 artifacts 和 delivery-0.5.0.json。
