# 0.1.4 iOS blob 同一句柄读取修复记录

日期：2026-10-25。依据 REVIEW-0.1.3.md 的 P1 问题及 FIX-PLAN-0.1.4.md。公共业务 API、schema v2、源指纹和会话策略不变。

## 实现

- 将现有 Host 句柄目标检查提取为 FolderImage 内部方法，普通 Host 打开继续调用。iOS blob 普通、范围及流式读取先打开并核验目标，再将同一 File 交给库内处理。
- vendor 增加 content_size_from_file、read_range_from_file、stream_from_file 三个入口。原路径 API 保留并复用内部逻辑，没有复制或改变 AES／CBC／padding 算法。流式入口从句柄起点读取，范围读取仍执行原有长度与短读检查。
- 缺失 Size 时先核验实际 blob 句柄，再解析大小；根外错误直接返回，不吞成 0 大小。已知 Size 不增加无必要的内容读取，其他原有大小解析失败保留 unresolved 行为。
- 新增定向原生测试，以及由 test:native-app 调用的真实 iOS 合成备份验收；不加入产品测试后端、自动重试或确认弹窗。

## 验证

- 自有检查：pnpm check 通过，27 项测试通过、1 项 POSIX 符号链接测试在 Windows 跳过；模块边界、类型及构建通过。
- 原生目录定向测试：just test folder_image，15 项通过，其他 1335 项原生单元测试被过滤。新增测试在实际句柄核验并打开后替换文件路径，明文／加密及有／无 Size 夹具仍读取原句柄字节；大小、范围、流式复用同一句柄。
- iOS 库定向测试：just test-ios-backup --test streaming，3 项通过。含多块 CBC、非零偏移、跨块范围、缺失大小、保留最后字节、visitor 错误和前缀停止；不是整个 vendor 工作区全测。
- 补丁与盘点：七文件补丁和规范化哈希核验通过；干净固定 Git blob 按 Windows CRLF 重放后符合哈希；盘点数量和固定提交不变。

- 真实 CLI／应用服务：plain-backup 与 no-size-backup 的非零偏移范围、控制文件头、完整流式读取均正常。两个会话在替换前完成枚举，随后把 blob 子目录替换为指向工作目录的 junction；应用范围预览及 CLI 流式请求均返回 SOURCE_OUTSIDE_ROOT，没有返回 LEAK 或成功的原来源预览。无 Size 备份重新打开时同样明确拒绝，未吞成 0 大小；恢复原 blob 目录后重新枚举、预览 tiny 通过。
- 原有真实 CLI 回归：合成目录／FAT12 RAW、独立字节核对、分页、来源、释放重开、打开阶段替换拒绝、根句柄保留、SQLite 重启及源指纹变化拒绝通过。
- Windows Electron：最终 CLI 的正常重开新增文件、稳定检材 ID／新原生 image ID、嵌套读取失败恢复、legacy 指纹提示、隔离 IPC、目录预览及 SHA-256 原有流程通过，无页面异常。Electron 流程未单独操作 iOS 页面，iOS 新增用例在同一生产应用服务上验收。
- 浏览器：原有流程、删除标记夹具、延迟真实关闭时切换检材、关闭失败夹具通过，无页面异常。关闭失败和删除标记仍为明确夹具，不计为真实引擎故障或删除解析验收。

## 交付范围

固定 LovelyCarve 提交仍为 cf727b2bb09002e2513762cf3989cd3bccf0d8f8。补丁、文件清单和哈希见 baseline.lock.json，vendor 变更说明与原许可保留。独立源码包包含第一方源码、补丁和恢复脚本，不包含原生二进制、开发工具链或本机运行日志。验收仅使用仓库合成夹具的临时副本，不代表真实设备全部 iOS 版本、全部容器或写入监测通过。

原生定向测试后按既定 Windows 配方重建最终 CLI，再对该产物运行真实应用和 UI 验收。CLI SHA-256：`095a109d3e3cf33989d65bcab7beb56c311944a71bd96bddc7aa55a73271f7e0`。CLI 仍报告上游版本 1.2.0、协议 3；本地补丁通过锁定文件及二进制哈希识别。构建有 OpenSSL 调试 PDB 缺失警告，构建及测试成功；未安装驱动或执行挂载。

日志：`artifacts/check-0.1.4.log`、`artifacts/native-0.1.4-folder-tests.log`、`artifacts/native-0.1.4-ios-tests.log`、`artifacts/native-0.1.4-final-build.log`、`artifacts/native-0.1.4-app.log`、`artifacts/desktop-0.1.4.log`、`artifacts/ui-0.1.4.log`。机器可读结果：`artifacts/native-app-verification.json`、`artifacts/patch-0.1.4-verification.json`。源码包独立输出为 `C:/code/mailuo-forensics-0.1.4-final-source.zip`，原包与历史版本不覆盖。
