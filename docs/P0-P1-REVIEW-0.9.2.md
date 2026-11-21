# P0／P1 增量复核

2026-10-29。以P0-P1-REVIEW-0.9.1.md为前版清单，本表只提升本轮确实验证的范围；不将P0／P1整体标为完成。

| 子项 | 本轮入口与证据 | 结论及限制 |
| --- | --- | --- |
| P0-03／10 WI子项 | review-wi-0.9.2.py；docs/generated/wi-children-0.9.2.json | 413源码条目、116基线ID、129 UI回调位置；本次报告102基线ID全映射。条目包括辅助函数，不能把条目数当能力数；数据源／失败分支尚未逐项差分 |
| P0-06 WI实际运行 | collection-0.9.2-live-desktop.json | 普通权限、生产Electron一次采集，十阶段、一天JSON、整通道EVTX；运行及附件状态partial，保留5错误／2缺口，无重采 |
| P0-08 EVTX | evtx-0.9.2-audit.json | 十通道实际尝试，System／Application／Windows PowerShell共3份可解析并核对通道，7通道未导出，7警告保留；不能称十通道全部通过 |
| P0-10 错误来源 | source-report-links-private.json仅私有保存 | 5条错误定位src/collect/eventlog.rs的查询错误分支，同通道存在多个调用点，不强行唯一归属；2日志缺口映射src/analysis.rs的基线派生规则，不混同EVTX导出错误 |
| P0-04 原生程序 | native-wi-0.9.2-tests.log；gui-lc-0.9.2-* | WI34原生单测通过；LC使用指定Bun1.4.2与冻结锁文件构建前端，desktop独立目标。GUI最终结果见原生GUI验收记录 |
| P1-01 WI GUI | 私有APPDATA、自动扫描／更新均false，自有preview.txt | 实际窗口启动、总览／基线／文件管理导航、自有中英文文本预览通过；无真实数据GUI采集、无处置、没有提权 |
| P1-02／03 能力状态 | collector-probe.ts、collector-probe.test.ts、doctor-0.9.2.log | 固定SHA／版本探测与缺失、变更、异常／非Windows测试；doctor与概览不再声称worker未接入，探测不执行采集 |
| P1-07／10／11 | collection-0.9.2-result-link.json、delivery-0.9.2-private-desktop.json、evtx-0.9.2-audit.json | 原生实际结果在结构化报告及摘要中查看；SQLite、所有已验证附件原件／副本SHA、错误／日志缺口／7警告与摘要独立一致 |
| 其他P0／P1 | 继承0.9.1明确的证据和缺口 | 其他Windows、管理员、驱动／安装分发、Windows创建真实4Kn、其余格式／性能矩阵仍未验收；本轮源码映射不替代这些验证 |

权限：保持当前普通用户令牌，无UAC提升、无日志清除或配置修改。原生程序可能申请其当前令牌已有的读取权限，不意味着管理员覆盖。EVTX是整通道原始日志；JSON的一天窗口不限制EVTX事件时间，也不限制主机／进程等当前状态信息。
