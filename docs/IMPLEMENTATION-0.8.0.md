# 0.8.0 原生采集器构建与实际验收

日期：2026-10-28。主应用 0.8.0；原生 LovelyWinInspect 0.1.1，固定提交及依赖锁不变，workspace schema v5，无迁移。

## 实现

1. 新增 LovelyWinInspect 独立补丁 wininspect-headless-exit-code.patch。无界面入口返回本次 JSON 输出状态；序列化／写入错误 stderr、退出 1，成功退出 0。采集流程、报告格式、GUI 与原参数语义保留；未扩大到附件导出错误策略。
2. 写入单测仅用合成报告，覆盖普通及中文／空格文件名、目标为目录、缺失父目录、序列化失败与非 headless 分支。上游 cargo test --locked 共 32 项通过，其中本轮新增 3 项。
3. 按上游 cargo build --release --locked 生成未压缩 Release；使用已有 Rust 1.99.1／MSVC，Cargo.lock 不变。构建脚本保存工具链和二进制哈希。
4. 补丁重放按 LovelyCarve／LovelyWinInspect 分来源执行，阶段哈希及 CRLF 重放通过。原有 LovelyCarve 十一补丁／31 文件及 CLI／Dokan 二进制保持原值；WI 新增一补丁／一文件。
5. 新增显式 test:wininspect:live 和 test:wininspect:desktop，默认 pnpm check 不触发现场采集。页面说明及示例统一为一天 JSON；应用内采集 worker 继续待接入。

## 本机实际验收

使用当前非管理员权限，全部十阶段，显式 --json <私有文件> --days 1。Release 帮助／版本重定向输出和退出码通过；未启动 GUI、更新检查、附件导出或处置入口，未调整主机配置。

报告 1,051,844 字节，工具、主机对应关系、一天回溯参数、源时间和十个 Done 阶段符合本次运行。原始报告保留 **5 条 errors、2 条 log_gaps**，shadow_copies 为 null。程序正常退出及 Done 只说明执行流程完成；当前权限下的现场覆盖有缺口，不作完整主机覆盖或无异常结论。

另外一次真实 CLI 把自有目录用作 JSON 输出目标：退出 **1**，stderr 明确写入失败，stdout 未宣布写入成功；正常采集退出 **0**。两次原始 stdout／stderr、报告、命令和起止时间全部留在私有运行目录，便于区分采集自身活动。

报告低于既有 32 MiB 上限：实际 API 导入、源文件 SHA-256、统计、案件隔离、未知字段／原始时间和重启通过。实际 Electron 按钮导入、原始内容显示、统计与哈希、重启和案件绑定通过，pageErrors 为空。真实截图仅留私有目录。只读审计两份 SQLite：schema 5、完整性 ok，存储 raw 的 UTF-8 字节与源文件完全一致，5 错误／2 缺口及 null 未改写。

## 回归、哈希与范围

自有检查 89 项通过／1 跳过，模块边界、类型和生产构建通过。普通目录／FAT12／NTFS／明文和加密 iOS／2 GiB 文件任务、目录导出实际 Electron 回归通过。最终成功报告与日志以 artifacts/final-0.8.0-verification.json 为准。

LovelyWinInspect Release SHA-256：47a7ed891edacf65c113dd9604744e1bf8ccfeec6c48fd617110288a996361f6，16,050,176 字节。新增补丁 SHA-256：2170b14288ac883c586a28084cb7be6d4f1e63a104bcb41548fcbf3f32f6d798。

验证包仅含代码验证、构建证据、合成回归和脱敏计数／哈希；不含原始现场报告、主机身份、现场日志、截图或案件数据库。源码包与验证包独立生成，核对清单／CRC 和 0.7.3 归档不变。

本轮完成的是原生无界面程序实际运行及现有报告导入。桌面采集 worker、附件包、结构化嵌套浏览、原生 GUI、管理员权限矩阵、驱动／现场处置和完整 P0／P1 不在本轮完成范围。下一增量为 0.8.1。
