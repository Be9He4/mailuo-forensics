# 0.10.0 Windows x64 试用候选：NTFS 时间线与 USN

解压[试用 ZIP](../../artifacts/mailuo-forensics-0.10.0-ntfs-timeline-win-x64-trial.zip)，双击 `Start-Trial.cmd`。在「检材分析」选择 NTFS 镜像，点击「打开 NTFS 时间线 → 建立时间线」。按 UTC 日期和事件类型筛选，点「定位来源」回到文件或目录，或导出当前筛选的 CSV。试用工作区独立保存在 `%LOCALAPPDATA%\MailuoForensics\0.10.0-ntfs-timeline-trial`。

时间线按原生投影的 UTC 秒和稳定行 ID 排序；界面直接显示可取得的原始时间和来源。CSV 保留投影时间，附上原生源记录 ID 与包含完整精度的原始记录。对没有原始时间的旧投影只展示秒级时间，不补造精度。目录索引与 MFT 的 `$FILE_NAME` 值仍各自保留。

「USN 日志」单独按卷读取原始记录。日志不存在、日志为空、读取窗口截断是不同状态；截断时总数显示未知。USN 的历史 MFT 编号不能证明与当前节点为同一对象，因此保留编号和历史名称，不直接打开现存同号文件。

## 实际 ZIP 走查

- 生产 Electron 验证构建、翻页、日期及类型筛选、回到原文件、CSV 导出与拒绝覆盖；关案重开后的筛选结果逐条一致。该样本选中范围有 536 条文件事件，MFT 时间保留至原始小数精度。
- 保存的试验镜像验证 USN 的 3 条已知记录、无日志分支，以及 64 MiB 窗口下的 V3 截断和未知总数。
- 同一 ZIP 复验原有深路径搜索：搜索库路径 262 字符、输出 1,000 字节且内容一致。候选也包含已独立验证的案件改名。

第一批使用原生派生时间线数据库，应用工作区继续使用 schema v7。既有固定程序、旧试用包和历史回执未替换；这是本机 Windows x64 试用候选，未进行签名或干净机验收。

[源码快照](../../artifacts/mailuo-forensics-0.10.0-ntfs-timeline-win-x64-trial-source.zip) · [验证回执](../../artifacts/mailuo-forensics-0.10.0-ntfs-timeline-win-x64-trial-verification.json)

复现：运行 `python scripts/build-lc-usn-candidate.py --profile ntfs-timeline`，再运行 `python scripts/package-acceptance-candidate.py --ntfs-timeline-build <build-receipt.json>`。构建沿用现有离线依赖缓存，验证夹具读取需要 `pytsk3`；这些不属于试用程序启动依赖。
