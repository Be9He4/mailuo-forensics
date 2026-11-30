# 独立现场采集端 · Windows x64

将发布 ZIP 解压到本机盘。保持 `MailuoCollector.exe`、`LovelyWinInspectWorker.exe`、`collector-manifest.json` 在同一目录。目标机不需要安装 Electron、Node、Go 或 PowerShell 扩展。用当前令牌运行，不自动提权、不调用处置程序或网络服务；权限不足的采集源在报告及诊断中显示。

```powershell
.\MailuoCollector.exe --describe
.\MailuoCollector.exe collect --out-dir 'D:\Evidence\Host01' --days 1 --attachments
.\MailuoCollector.exe --verify-bundle 'D:\Evidence\Host01'
```

输出目录必须是空目录或尚不存在（父目录须已存在），不得位于采集端目录内。不使用网络盘、重解析路径或设备路径。省略 `--days` 时为一天；`--evtx` 必须配合 `--attachments`，会导出整通道事件日志，不受回溯窗口限制。

| 退出码 | 如何处理 |
| --- | --- |
| 0 | 采集成功；保留整个目录并导入。信息命令退出 0 表示自检或包核验通过。 |
| 3 | 采集部分成功；检查 `collector-receipt.json` 和逐源诊断，保留整个目录导入。 |
| 1 | 失败、自检拒绝或包核验失败；查看 stderr 和已写出的日志／回执。 |
| 2 | 参数有误；修正命令后再运行。 |
| 130 | 已取消；不导入未发布报告。若输出提示保留私有运行目录，等 Worker 及其子进程停止后再检查。 |

在桌面端打开案件，进入「现场采集 → 导入附件包」，选择含 `collector-receipt.json` 的目录。附件包详情显示来源「独立采集端导入」、原采集时间与逐源诊断；采集终态与导入完整性分别展示。失败、取消、缺件或校验不一致的独立包不会建立报告记录。

## 包内核验

`stdout.log` 和 `stderr.log` 保留进程原字节；`report.json` 和 `diagnostics.json` 与 Worker 终态引用一致。若生成原生附件包，其文件相对路径保持不变、原清单另存为 `worker-manifest_sha256.txt`。根清单 `manifest_sha256.txt` 覆盖报告、旁车、两条日志与附件；回执再列出根清单的 SHA-256。回执是采集工具提供的来源和状态记录，摘要核验不替代签名或交接记录。失败或取消的完整回执只绑定日志和清单，核验通过也不表示有报告可以导入。

## 离线构建

构建机需要 Python 3.11+ 和 Go 1.23+。在仓库根目录运行：

```text
python3 scripts/package-collector.py --manifest-only
python3 scripts/package-collector.py --worker <锁定的Windows-x64-Worker路径>
```

第一条只打印清单；第二条用 Go 交叉构建引导程序，与锁定 Worker 组装为 `dist/collector-win32-x64/` 和同名 ZIP。Worker 必须匹配 `baseline.lock.json` 的 `offlineWorkerArtifact`，缺失或摘要不同即失败。发布时随二进制提供对应版本的源码、锁定补丁和构建说明；署名见随包 `THIRD_PARTY_NOTICES.md` 和许可证。


合成验证：`pnpm exec vitest run tests/standalone-collector.test.ts` 用 Go 构建本机测试引导程序和合成 Worker。桌面生产构建及 LovelyCarve CLI 就绪后，运行 `node --import tsx scripts/smoke-standalone-collector-desktop.ts`，该脚本只采集与导入合成数据。
