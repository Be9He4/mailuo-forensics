# 案件工作流 Windows x64 试用包

解压整个 [试用 ZIP](../../artifacts/mailuo-forensics-0.10.0-case-workflow-win-x64-trial.zip)，双击 `Start-Trial.cmd`。在「检材分析」搜索文件名或内容，从命中定位原文件、添加书签，或与目录勾选合并执行批量核验导出。在「案件概览」查看书签、修改备注或重新定位。试用工作区使用独立路径 `%LOCALAPPDATA%\MailuoForensics\0.10.0-case-workflow-trial`，不会自动打开旧试用工作区。

## 实际 ZIP 验收

- **书签与迁移：**合成 v8 工作区保有两个案件、检材和一条真实文件哈希历史；解包应用生成 v8 备份并迁移至 v9。通过重启、重复收藏保留原备注、跨案件拒绝、同路径替换拒绝定位、移除登记后保留、归档只读。
- **搜索与批量：**文件名及内容命中均可加选；同名异目录分别保留，重复命中去重。三项文件批量哈希、导出字节及导出报告 SHA-256 核对通过。过期、变化命中和切换检材后的迟到响应均未加入清单。
- **原有链路：**262 字符路径的原生搜索库、NTFS 时间来源、USN、归档恢复、驻留恢复和 PNG 雕刻复验通过。非驻留文件复用簇给出警告；短位图标为未知；镜像短读拒绝导出且无残留。

合包复验发现旧试用候选在普通目录的二进制快照里省略了无值时间来源，导致位置式解码失败。新独立候选 `lc-case-workflow` 始终写入该位置并提高可重建快照的格式版本；固定 CLI 未切换，旧 ZIP 未改。试用包不是签名安装器。

[源码 ZIP](../../artifacts/mailuo-forensics-0.10.0-case-workflow-win-x64-trial-source.zip) · [解包验证回执](../../artifacts/mailuo-forensics-0.10.0-case-workflow-win-x64-trial-verification.json)
