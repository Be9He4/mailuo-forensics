# P0-10.FAILURE：采集失败传播与 BITS 对照

2026-11-17。[限定场景回执](../../artifacts/p0-10-wi-failure-20261117.json)已纳入要求版本29。固定源码在枚举失败、渲染失败及上限命中时仍有静默路径；独立候选保留诊断、已读取的记录及截断标记。本轮重放已有候选补丁，没有修改补丁或切换默认程序。

| 证据 | 实际覆盖 |
| --- | --- |
| 原生合成分支 | 固定源码8项、候选11项。候选区分空结果正常结束、首轮失败、已读部分后失败、渲染／重试与解析失败、数量上限。BITS 对照复现固定版误排第三方主机；候选按主机边界保留该项和无法解析的非空 URL。候选标题只表述是否命中内置列表。 |
| Windows 保存文件 | 用已有离线候选读取三份已验证工作副本，共27,482条。顺序、XML字段及重复项与 .NET 文件读取一致；无匹配、限额、坏文件、非法查询和缺文件路径均得到预期结果。两条读取路径共用 Windows 事件基础设施。 |
| 报告与桌面 | 使用实际离线结果中的17项诊断，5条错误在生产桌面可见；交付摘要为部分，原文可回读，旧式合成对照的诊断为未知，迟到响应不进入其他案件。 |
| 任务状态 | 9项定向测试包含零退出码但缺失报告时持久化失败、采集期间取消后不导入返回文件，以及保留可用报告的部分状态。使用测试端口，不执行真实采集。 |

## 复验入口

在项目根目录创建新的 `$d`（位于 `.work` 下），按顺序运行；命令产出的回执写入 `$d`，历史回执不覆盖。

```powershell
python scripts/prepare-wi-candidate.py --receipt "$d/candidate-work.json"
python scripts/audit-wi-query-branches.py --receipt "$d/fixed-branches.json"
python scripts/verify-wi-candidate-branches.py --work-receipt "$d/candidate-work.json" --receipt "$d/candidate-branches.json"
python scripts/verify-offline-evtx.py --saved-copies artifacts/wi-offline-private.json --receipt-dir $d
node --import tsx scripts/verify-offline-report.ts $d
node --import tsx scripts/smoke-offline-report.ts $d
pnpm exec vitest run tests/collection.test.ts tests/task-outcomes.test.ts
```

复验使用当前生产构建和先前已锁定的离线 Release 候选。实时 Windows 事件通道、实际主机采集退出表现及逐项处置继续待验。P0-10 和 P1-07 整项状态不变。
