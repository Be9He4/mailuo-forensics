# P0-09 同磁盘重读取并发

默认每个磁盘同时允许一项整检材物理哈希、整检材逻辑哈希、内容扫描或 SQLite 恢复读取。达到上限时，操作入口返回 `DISK_READ_BUSY`，已有任务继续执行，用户可在任务终结后重试。同一检材的重复长任务仍使用 `FILE_TASK_BUSY`。配置按应用进程读取。需要调整时，可在启动前设置正整数环境变量 `MAILUO_SEQUENTIAL_READ_LIMIT`。

Windows 适配器解析源路径，用 `Get-Partition` 的分区访问路径和磁盘编号匹配最长的挂载路径。盘符和挂载目录可映射到同一个磁盘编号。分区信息在进程中短时缓存。身份无法确定时，该读取占用保守的并发名额，并与已识别磁盘的读取一起计数。[Microsoft 分区模型](https://learn.microsoft.com/en-us/windows-hardware/drivers/storage/msft-partition)

本机通过 `node --import tsx scripts/verify-sequential-reads.ts` 运行固定 CLI 及应用入口，使用独立案件中的两份 2 GiB 合成 RAW 和一份 SQLite。已验证的行为如下。[回执](../../artifacts/p0-09-sequential-reads.json)

- 第一份 RAW 有进度时，第二份检材的物理及逻辑哈希、内容扫描和第三份检材的 SQLite 恢复都返回 `DISK_READ_BUSY`。同一检材重复哈希仍返回 `FILE_TASK_BUSY`。
- 关闭第一案取消原哈希，随后另一案件的内容扫描找到预期文件，SQLite 恢复成功返回原生恢复视图。
- 将上限设为 2 后，两条同盘物理哈希同时报告正进度，第三项恢复返回忙碌，两条哈希随后分别取消。版本 20 的复验中，两条哈希各读到 8 MiB。
- 三项单测覆盖同盘不同分区映射、挂载目录最长匹配、并发申请、异盘放行、重复释放和未知身份。

实机验证使用当前 Windows 的单个本地 NTFS 卷。同盘多卷和异盘目前有单测，实机仍待验证。复合存储、网络位置、自动建索引、固定 CLI 独立运行及八小时混合负载仍需各自的证据。[验收总表](REPORT.md)
