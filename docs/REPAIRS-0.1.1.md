# 0.1.1 最小修复记录

日期：2026-10-25。范围：审查确认的五项问题；不增加自动全盘哈希、操作确认或通用防护框架。

| 问题 | 修复及验证 |
| --- | --- |
| 原生目录 junction 逃逸 | Host 文件打开集中到同一 helper；Windows 用 GetFinalPathNameByHandleW 核对实际句柄目标的根边界后读取。真实 CLI 范围读取及流式读取均拒绝枚举后替换的根外 junction，未返回根外字节。 |
| 重启后接受替换镜像 | sourceFingerprint 持久化并在会话打开前核对；真实 FAT12 镜像修改后重启返回 SOURCE_CHANGED，保存的指纹未被覆盖；正常重开通过。 |
| 旧请求关闭新会话 | 按代次清理会话；受控协议替身复现旧读取／释放／重开的交错，新会话继续可用。 |
| 删除项显示为普通文件 | FileRecord.deleted 直接保留，表格显示“已删除”及删除线；可读删除项仍能预览。契约测试及明确标记的浏览器展示夹具通过；该展示测试不计为真实 NTFS 删除记录验收。 |
| 嵌套目录不能重新打开 | 手动重开清空目录历史、cursor 和旧选择，从根加载；真实 Electron 流程在文件暂时移走导致读取失败后，恢复文件并重开，返回根并可再次预览。 |

## 工作区与指纹

schema v1 迁移到 v2 前自动创建 `workspace.v1-backup-*.sqlite`；使用 SQLite 快照包含已提交 WAL，迁移使用事务。测试核对备份完整性、案件／原始报告数据、只备份一次和失败回滚。

新登记保存规范路径、设备号、文件 ID、大小和纳秒修改时间；目录仅保存根身份。元数据匹配不代表完整内容哈希已验证。此前无指纹的记录首次打开自动建立当前指纹，显示“首次建立指纹，历史一致性未验证”。缺失或变化的原源不会自动被新基线替代。

## 原生补丁与复现

基线提交仍为 `cf727b2bb09002e2513762cf3989cd3bccf0d8f8`。仅 `folder_image.rs` 有本地修改；补丁保存在 `third-party/patches/lovelycarve-folder-boundary.patch`。补丁 SHA-256 和修改文件的 LF 规范化 SHA-256 位于 baseline.lock.json，上游原始文件哈希继续按 Git blob 计算。

bootstrap 在干净固定源码上应用补丁，已修改目录仅接受与锁定补丁一致的文件。盘点和 Windows 构建先验证提交与补丁；没有修改上游 main 或插件 gitlink。补丁已在独立临时目录的原始 Git blob 上重放，并核对产物哈希。

验证命令：`pnpm check`、`pnpm test:ui`、带真实 CLI 的 `pnpm test:desktop`、`pnpm test:native-app`；上游使用既定 `just test folder_image`，12 项定向读取器测试通过。自有测试 26 项通过、1 项 POSIX 符号链接测试在 Windows 跳过。

所有运行样本均为临时合成数据，未对用户案件或原始检材运行测试。剩余格式、安装分发、驱动及写入监测验收仍按完整计划执行。
