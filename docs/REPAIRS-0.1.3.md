# 0.1.3 目录会话身份绑定修复记录

日期：2026-10-25。计划见 FIX-PLAN-0.1.3.md。范围为 images open 执行期间替换目录、返回前恢复原路径后，原生会话与登记来源不一致的问题。业务请求、schema v2 及文件型镜像的元数据指纹策略保持不变。

## 实现

- 普通目录与 iOS Host 根共用 open_root，从实际打开的目录句柄取得规范路径、设备号、文件 ID，数值以十进制字符串返回；ImageInfo 增加可选 sourceIdentity。
- Windows 根句柄保留至目录会话释放，允许共享读写，不共享删除。因此打开期间根目录不能改名／删除；目录内容仍可变化，手动重开仍负责重新枚举。释放后可正常改名并重开。
- 应用对目录核对实际 sourceIdentity 与登记指纹。缺失返回 ENGINE_IDENTITY_UNAVAILABLE，不符返回 SOURCE_CHANGED；关闭本次会话，失败不登记，不覆盖既有指纹。Windows 扩展路径前缀规范化后再比较。
- 原生普通及流式 Host 读取继续共用固定根和同一文件句柄边界检查。没有增加自动重试、整镜像默认哈希、确认弹窗或通用防护框架。

## 验证记录

| 检查 | 结果及边界 |
| --- | --- |
| `pnpm check` | 模块边界、类型及构建通过；27 项自有测试通过，1 项 POSIX 符号链接测试在 Windows 跳过。 |
| 身份字段契约 | 明确的协议 peer 分别注入身份缺失、路径／设备号／文件 ID 不符；均拒绝并关闭，失败不登记。已有记录重开不符时保留指纹，恢复正确身份后可重开。Windows 扩展路径正常匹配。 |
| `just test folder_image` | 13 项目录／iOS 定向测试通过，1335 项其他原生单元测试被过滤；包含 Manifest.db 普通与流式读取字节核对。 |
| 打开阶段替换 | 真实 CLI、真实文件系统，仅控制请求时序：在 images open 内把源替换为根外 junction，响应前恢复。应用收到 SOURCE_CHANGED，工作区无成功登记；失败会话释放根外句柄后，根外目录可改名。恢复正常流程读取 INSIDE!!，没有采用 OUTSIDE! 的会话。 |
| 读取阶段替换 | 子目录 junction 范围及流式读取仍由原生 SOURCE_OUTSIDE_ROOT 拒绝。Windows 整根替换在改名步骤即被保留的根句柄拒绝，未发出该次原生读取，也未返回根外字节；不将其记录为原生读取错误。 |
| 原生应用回归 | 合成目录与 FAT12 RAW 的分页、独立字节核对、来源、释放／重开、SQLite 重启、源变化拒绝与旧指纹保留通过。关闭会话后根目录可改名，再次打开成功。 |
| Windows Electron | 真实 CLI：正常会话新增文件后手动重开可见；检材 ID 不变、原生 image ID 改变；嵌套读取失败恢复、legacy 指纹提示及原有 IPC／读取／哈希流程通过，无页面异常。 |
| 浏览器回归 | 原有流程、删除标记夹具、延迟真实关闭响应时切换检材通过，无页面异常；关闭失败为明确的响应夹具，验证停止加载。 |
| 补丁 | 四份文件及补丁哈希核验通过；独立临时 Git 目录按 Windows CRLF 重放固定 Git blob，产物符合锁定哈希；盘点数量不变。 |

所有样本均为临时合成数据；协议 peer 的契约测试与真实 CLI 验收分别记录。其他镜像格式、容器句柄身份、写入监测、安装分发和干净机器验收不在本轮范围。

## 补丁及交付

固定 LovelyCarve 提交仍为 cf727b2bb09002e2513762cf3989cd3bccf0d8f8。补丁及四份修改文件哈希见 baseline.lock.json；未升级提交或依赖。独立源码包包含第一方源码、补丁、锁定清单和验证文档，通过 bootstrap 恢复固定上游，不附开发工具链或原生二进制。

定向测试之后按开发配方重建最终 CLI，再对该二进制运行真实应用、Electron 及浏览器流程。CLI SHA-256：`f7612ab5af6244e67bba0b8c801a26cc5cfcaca3605bd26fbe796a36233986ce`。构建仍有 OpenSSL 调试 PDB 缺失警告，构建和测试成功；未安装驱动或执行挂载。

日志：`artifacts/check-0.1.3.log`、`artifacts/native-0.1.3-folder-tests.log`、`artifacts/native-0.1.3-final-build.log`、`artifacts/native-0.1.3-app.log`、`artifacts/desktop-0.1.3.log`、`artifacts/ui-0.1.3.log`。机器可读结果：`artifacts/native-app-verification.json`、`artifacts/patch-0.1.3-verification.json`。源码包为独立的 `C:/code/mailuo-forensics-0.1.3-final-source.zip`，不覆盖原包或历史版本；这些本机运行日志不随源码包分发。
