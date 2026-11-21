# 0.6.3 完整 4Kn 三算法矩阵

日期：2026-10-27。完整合成 NTFS／4096 字节逻辑扇区，覆盖 AES-128-CBC、XTS-AES-128、XTS-AES-256 与 RAW、无父链固定／动态 VHDX 的九个组合。三算法使用同一份 32 MiB 明文参照，保留 132 个用户文件及受控删除记录。

生成器新增 --algorithm 和 --plain-oracle；默认仍为固定 XTS128。正式 FVE 元数据中的 CBC 密钥 datum 使用带类型结构；原有单份元数据的 512 字节生成默认行为不变，其三算法镜像 SHA-256 与 0.6.1 一致。libbde 对每种算法核对完整明文，libvhdi 对每份容器核对完整逻辑流，pytsk3 核对文件与删除状态。入口为 scripts/verify-bitlocker-4kn-matrix.py；--reuse-fixtures 只重用已生成样本，仍重新运行全部九个 CLI 和 Electron 流程，不自动重试失败测试。

首次并发矩阵复现搜索库版本读取竞态：两个独立 PRAGMA 分别读取 application_id 和 user_version，跨越建库事务提交时拼出不存在的版本组合。新增原生并发测试在旧代码实际失败（Some((1952805748, 0))）；修复为一条 SQL 语句从同一读快照读取两个字段，测试及版本拒绝规则通过。修改保存为第十份 lovelycarve-store-stamp-snapshot.patch，固定上游和前九补丁不变；共 29 个不同原生文件，仍为 180 条 CLI。没有增加重试、修改数据库格式或放宽版本检查。

修复后重建 CLI，重新运行全部九个组合：各 132 文件／264 操作、完整明文、5 个范围、删除元数据、分页与搜索定位、核验导出、重开和重启历史均通过。九个实际 Windows Electron 流程全部通过，pageErrors 均为空。只读 SQLite 复核共 2376 条记录，物理源指纹大小、4096 扇区／startLba=256、删除状态和输出核验正确。

自有检查 54 通过／1 跳过；原生 evidence_db 3 项、global_search_store 15 项及真实 CLI 烟雾通过；512 三算法使用最终二进制回归通过。未运行原生全量测试。早期失败记录以前缀 before-fix 或原始失败日志保留，不计作最终通过。

汇总见 artifacts/final-0.6.3-verification.json，矩阵见 bitlocker-0.6.3-4kn-matrix.json，落盘复核见 audit-0.6.3-persistence.json。Windows 创建的真实 4Kn、其他算法／凭据及差分父链仍未验收。下一增量为原生文件批量 SHA-256 与核验导出。
