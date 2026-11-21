# P1-12 0.10.0 源码和验证候选包

在要求版本26的源码快照上运行 `python scripts/package-acceptance-candidate.py`。原有源码打包脚本负责清单，候选脚本校验允许的源码树和 JSON 文件，再以固定顺序及时间戳封装。把源码解到新的短路径目录，每个文件回读核对。由解包目录重新封装后，源码 ZIP 的 SHA-256 完全一致。验证包以固定清单独立封装两次，结果也一致。

| 候选归档 | ZIP 成员数 | SHA-256 |
| --- | ---: | --- |
| `mailuo-forensics-0.10.0-candidate-source.zip` | 487 | `7aff43215c43edc4b7f01330b1ca6db25089fb9cc754b4c79ca5a7b7cf327119` |
| `mailuo-forensics-0.10.0-candidate-verification.zip` | 4 | `a9481855f9dcfbb10f6667bdca6de8c52d5d950fc43d88bcc0dc277b84ad5192` |

两包通过清单、CRC 及 SHA-256 核对。另用系统归档工具枚举成员，得到相同数量。删除源码成员、篡改验证回执、加入私有记录及截断 ZIP 四个负例均被拒绝。13 份前版归档及登记的固定原生产物在前后核对一致。候选包排除原始案件、EVTX、数据库、截图、日志、依赖目录和运行程序。使用 `python scripts/package-acceptance-candidate.py --verify <源码ZIP> <验证ZIP>` 可复核两包。

在新解包目录使用本机已有 pnpm 离线仓库按锁文件安装。复用同版本 Electron 文件、哈希固定的 CLI／DLL 和公开合成夹具，运行 `pnpm check` 和生产 Electron 的四条核心链路。189 项通过、1 项跳过，SQLite 为 v7。3,185 个构建文件中 3,182 个逐字节一致，其余三份预览 SDK 生成元数据的时间字段不同。逐份验证了内嵌清单 SHA-256，比较其余字段后内容一致。

原候选在更深的解包路径复现了原生搜索任务详情为空；该构建使用的固定 CLI 在 261 字符的 `search.db` 路径上无法创建搜索库。较短路径通过相同链路。

## 深路径修复候选

修复在 LovelyCarve 检材派生数据库连接处使用 Windows 扩展路径；读端仍不创建缺失的数据库。搜索历史尚未写入时，CLI 的任务查询返回原始失败原因；Electron 对旧 CLI 的空状态也给出可读错误。两种情形均不会被当成零命中。

1. `python scripts/build-lc-usn-candidate.py --profile search-long-path` 从固定源码在独立工作树构建并运行定向 Rust 测试。若固定 ORT 缓存位于项目工作区，用 `ORT_CACHE_DIR` 指向它。
2. `python scripts/package-acceptance-candidate.py --search-path-build <build-receipt.json>` 在短路径与原失败深度分别回放，验证归档、四类桌面链路和任务中心的建库错误；同时执行固定 CLI 对照、候选 251／252／261／275 字符、重开历史、无库读取及取消验证。结果写入新候选验证包，不替换旧包。

2026-11-17，本机固定 CLI 在 261 字符处复现 SQLite 无法打开；候选四个长度均找到预期命中并在重开后读取，独立 SQLite 核对偏移 7、恰好一条命中。禁止建库返回真实失败、取消终态正确；另在 252 字符处验证已有零字节库可正常初始化。Rust 定向测试 4 项通过。

短／深两次离线解包重建分别在 `search.db` 路径 218／261 字符下通过目录、FAT12、NTFS 非驻留、iOS 明文的生产 Electron 核心链路，任务中心均显示实际建库错误。自有检查 191 通过、1 跳过；两份新归档通过清单与完整性复核。[P1-12 补充回执](../../artifacts/p1-12-search-long-path-candidate.json) · [源码包](../../artifacts/mailuo-forensics-0.10.0-search-path-candidate-source.zip) · [验证包](../../artifacts/mailuo-forensics-0.10.0-search-path-candidate-verification.zip)

修复候选不是应用默认原生程序。签名安装器、完整原生构建及依赖分发、干净目标机和正式冻结仍待验。17 份受影响旧回执已保留原样并另行绑定[当前版本复验证据](REVALIDATION-20261117.md)。
