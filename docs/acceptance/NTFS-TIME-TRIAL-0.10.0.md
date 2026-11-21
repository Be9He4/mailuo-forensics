# 0.10.0 Windows x64 试用候选：NTFS 修改时间来源

[下载试用包](../../artifacts/mailuo-forensics-0.10.0-ntfs-time-win-x64-trial.zip)后解压整个 ZIP，双击 `Start-Trial.cmd`。Electron 和试用 CLI 已随包提供，不需要在线安装。工作区独立保存在 `%LOCALAPPDATA%\MailuoForensics\0.10.0-ntfs-time-trial`。这是未签名的本机试用候选；不包含现场采集流程或额外驱动。

浏览、搜索定位和文件操作记录保留引擎给出的时间原值，并显示已知来源。没有来源字段的旧记录和非 NTFS 数据不显示 NTFS 标签；历史报告不改写。

| 样本字段 | 原始 UTC 时间 |
| --- | --- |
| NTFS 目录索引中的 `$FILE_NAME` 键 | `2023-01-23T20:45:12.098891400+00:00` |
| NTFS MFT 记录中的 `$FILE_NAME` 属性 | `2023-01-23T20:45:12.082252900+00:00` |
| 同一 MFT 记录的 `$STANDARD_INFORMATION` 属性 | `2023-01-23T20:45:12.098891400+00:00` |

**更正此前的归因：** 两个字段数值相同，并不表示来自同一个位置。此前报告将浏览值归因于 `$STANDARD_INFORMATION`；独立读取目录的 `$I30` 后证实，其实际来源是目录索引的 `$FILE_NAME` 键。候选从原生读取路径带出标注；浏览已建立索引的卷时也可能返回 MFT 值。

实际试用 ZIP 解包后，生产 Electron 在 262 字符的原生搜索库路径完成内容搜索、定位、导出和关案。浏览、定位和导出记录实测显示 MFT 标注，普通目录无 NTFS 标签；原生实时目录列表另以 `$I30` 对照，验证目录索引标注及原值。导出的 1,000 字节与预期逐字节相同。原生候选继承既有深路径搜索补丁，另外应用来源补丁；固定 CLI 不变。

[源码快照](../../artifacts/mailuo-forensics-0.10.0-ntfs-time-win-x64-trial-source.zip) · [试用验证回执](../../artifacts/mailuo-forensics-0.10.0-ntfs-time-win-x64-trial-verification.json)

复现使用 `scripts/build-lc-usn-candidate.py --profile ntfs-time-source` 构建独立原生候选，再用 `scripts/package-acceptance-candidate.py --ntfs-time-build <build-receipt.json>` 离线构建和验证。定向验证使用项目现有的 Windows x64 工具链、pnpm 缓存和 `pytsk3`；这些工具不属于试用启动依赖。
