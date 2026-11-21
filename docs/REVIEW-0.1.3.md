# 0.1.3 审查记录

日期：2026-10-25。本轮只审查与写计划，未修改产品代码、原生补丁或版本号。重点为 0.1.3 目录会话身份绑定、其文件读取分支，以及原有会话释放／界面重开逻辑；不是全量解析器审计。

后续处理：此记录保留 0.1.3 的审查事实；其确认问题已在 0.1.4 修复并验收，见 REPAIRS-0.1.4.md。

## 确认的问题

### P1：iOS 设备文件绕过固定根的实际句柄边界

位置：`third-party/LovelyCarve/src-tauri/src/core/evidence/readers/folder_image/ios.rs` 第 232、247、264 行；缺失大小回退位于第 152 行。实际打开位于 `src-tauri/vendor/ios-backup/core/src/backup/stream.rs` 第 42、90、154 行。

普通 Host 文件经过 `FolderImage::open_host_file`，但 iOS 设备文件走 `Backup::read_range`／`Backup::stream`，在上游库内部按 blob 路径重新 File::open，没有核对该文件句柄的实际最终位置。根句柄固定和 sourceIdentity 比较只验证根，不能阻止根内的 blob 子目录改为根外 junction。

复现使用已交付的真实 CLI，SHA-256：`f7612ab5af6244e67bba0b8c801a26cc5cfcaca3605bd26fbe796a36233986ce`。过程：

1. 复制仓库合成 `vendor/ios-backup/tests/data/plain-backup` 到独立临时目录；原始夹具不变。
2. 用生产 NativeEvidenceAdapter 登记、核验根身份并打开该副本，枚举 `HomeDomain/Library/Preferences/com.apple.example.plist`；正常预览为 `tiny`。
3. 将副本的 `23` blob 子目录移至同一临时区域中的保留路径，原位置建立指向测试工作目录的 junction。根身份不变，根外准备同名、同为四字节的合成 blob，内容为 `LEAK`。
4. 同一生产适配器会话预览成功，返回 `LEAK`，native.sourcePath 仍指向原 iOS 检材；不是 SOURCE_OUTSIDE_ROOT 或 SOURCE_CHANGED。
5. 真实 CLI 会话执行不带范围参数的 `files read`，流式路径也返回十六进制 `4c45414b`（LEAK）。

这会把根外字节作为原检材内容展示，属于来源正确性问题。它不依赖整根替换、镜像文件指纹缺陷或对协议响应的伪造。缺失 Size 的 content_size 回退也使用未核验的打开路径，但本轮未单独执行该变体，不额外计为已实测问题。

## 其他核验及边界

- 当前补丁与固定基线哈希核验通过。审查使用的 CLI 与交付记录一致。
- `pnpm check` 本轮重跑通过：27 项通过，1 项 POSIX 符号链接测试在 Windows 跳过；边界、类型及构建通过。该结果不能覆盖本次新增的 iOS junction 复现。
- 独立合成普通目录在会话打开期间尝试改名父目录，Windows 返回 EPERM；未确认父路径改名可绕过保留的根句柄。
- 静态检查了会话代次释放和 Vue 重开／切换逻辑，本轮没有确认新的缺陷；未把上轮 Electron 验收写成此次重新执行。
- 文件型镜像的元数据策略和未绑定容器句柄属于已声明范围，本轮不据此另计缺陷。未审计全部容器、采集、处置或插件。

可重跑脚本：本机 `artifacts/review-0.1.3.ts`；输出：`artifacts/review-0.1.3-reproduction.json`；自有检查日志：`artifacts/review-0.1.3-check.log`。脚本仅变更本次创建的临时合成副本，关闭会话后恢复 junction 并清理本次临时目录；以上脚本和日志未加入产品源码包。

修复计划见 FIX-PLAN-0.1.4.md。
