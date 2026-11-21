# 0.8.2 附件包实施与验收

日期：2026-10-28。版本 0.8.2，schema v6。

## 实现

- 增加 importBundle、bundles、bundle、attachments 四个入口，复用任务进度及取消。caseId 在启动时绑定；临时原生目录会话不写入 evidence 表，结束释放。包目录与工作区互不包含。
- 主应用通过原生目录会话枚举／核验导出，保留已有 Windows 根身份及实际文件句柄边界。识别固定原生目录的 folder: 虚拟根后，在真实包根解释相对路径。不得把显示名称作为额外包内层级。
- BOM／CRLF／LF 原生制表符清单，大小与哈希及双向文件清点；正常层级保留。原清单保存并记录实际 SHA。若清单将自身列为条目，也照常比较，不忽略预期值。
- 可读不匹配文件保留实际副本；异常哈希／大小也不能导致可读文件被丢弃。重复清单项各自保留异常记录，单一实际文件保存但不选择某条预期值；实际文件目标冲突不覆盖。非法路径不读取，缺失／未列入／不可读分别保存。
- 有效 report.json 先复制、按既有校验导入，再处理附件异常。JSON、清单及警告文本使用既有 32 MiB 普通 UTF-8 文档读取限制；二进制附件流式复制，不整体载入内存。复制后由既有原生导出回读核验。
- schema v6 新增 acquisition_bundles、acquisition_attachments、acquisition_runs。升级前 VACUUM INTO 完整备份，事务严格创建新增表／索引；失败回滚。旧报告不改写，运行中包重启标为 interrupted，不续跑。
- 运行信息默认 external；只有实际运行验收程序记录有来源的程序 SHA、参数、时间、退出码及私有日志路径。未添加执行任意命令的公共 API。
- BundleBrowser 提供包历史、原生警告、导入提示、预期／实际大小及 SHA、保存位置、状态筛选和 50 条分页（API 最大 100）。请求代次阻止旧案件响应覆盖；取消与任务抽屉复用。部分包不使用完整成功标签；路径和 HTML／脚本附件均只作为数据保存。
- 第二项 WI 补丁保存已有 export_warnings.json，纳入清单；警告／清单写失败非零。新原生单测及既有 headless 测试扩展通过，未扩大为所有上游遗漏修复。固定提交、Cargo.lock、原生版本 0.1.1 不变。

## 验收结果

| 项目 | 实际结果 |
| --- | --- |
| 自有检查 | 边界／类型／构建通过；18 文件，108 测试通过，1 平台跳过；新增 10 项附件／迁移测试 |
| 原生构建 | cargo test --locked：33 通过；cargo build --release --locked：成功，未压缩 Release，Cargo.lock 不变 |
| 真实 CLI 合成包 | 110 文件、跨页、输出字节／BOM 原文逐项相同；不匹配副本保留、缺失／非法／未列入、旧包警告未知、隔离及重启通过 |
| 受控时序 | 枚举后替换子目录 junction，实际读取返回 SOURCE_OUTSIDE_ROOT，无根外副本；真实 2 GiB 复制取消与关闭中断均保留有效报告、清理未完成输出并重启保持 |
| 本机原生导出 | 已核验程序副本，当前权限、一天、--export、无额外 EVTX；退出 0，22 文件、0 导出警告；报告 5 错误／2 缺口继续保留 |
| Electron | 合成 57 项跨页／筛选、不匹配展示、案件切换迟到响应、重启；实际 22 文件包选择／导入／报告浏览／重启均通过，页面错误 0 |
| SQLite 只读复核 | 两实际工作区 schema v6、integrity_check=ok，22 个副本与源逐字节相同，报告原文与源 SHA 相同 |
| 正常回归 | 原有结构化报告 API／Electron、实际 CLI 目录／FAT12／NTFS／iOS／文件任务及目录递归导出 Electron 通过 |
| 补丁重放 | 两来源十三补丁／三十三文件，CRLF 重放及阶段哈希通过；LC CLI／DLL 未变 |

采集器 SHA-256：8281809a65dd76ad1fbdd136b51e8f8d23a7d74dd0150230fea8cd22bc27fd22。实际报告 SHA-256：177a3286aa8e5580f10753f0f4224433b29a02c73f1e7726585a89127760a858。

“清单与附件核验通过”仅指已保存包内文件与清单一致。原生导出警告为空不能证明导出前无遗漏，报告 5 错误／2 缺口也未变为完整覆盖。没有提权、处置、额外 EVTX、ZIP 解包、安装分发或桌面 worker 验收。

## 复跑与交付

常规：pnpm check、pnpm test:bundle、pnpm test:bundle:races、pnpm test:bundle:desktop。需要固定版本 CLI，合成数据不读取主机证据。test:bundle:live 会进行新的一天原生采集，不属于常规检查；本轮已执行一次。test:bundle:live-desktop 复用该私有包，不新采集。

实际数据、附件、日志、数据库及截图仅在 .work；公共截图为合成数据。最终证据索引 artifacts/final-0.8.2-verification.json，归档清单 artifacts/delivery-0.8.2.json。下一增量为 0.9.0 桌面采集 worker。
