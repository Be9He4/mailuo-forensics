# 事件源与报告投影补充验证

2026-10-30。0.9.3封存后的独立审核补充，不替换既有源码包／验证包或生产原生二进制。P0／P1总体未验收。

## 本次完成

运行 `python scripts/audit-wi-event-projection.py`。从固定工作树原样提取 `eventlog.rs` 的解析、时间过滤、XPath、账户／IP过滤、事件投影和任务XML解析函数；复制完整原始 `model.rs` 及实际使用的时间／路径／IP和命令行辅助函数。使用原Cargo.lock中的精确直接依赖版本，在新的私有Cargo工程中离线构建，仅替换 `query` 为返回合成XML或错误的测试入口。生产源码、锁、原生程序、案件记录均不修改。

55个命名测试通过：47个正向用例逐一覆盖实际查询所列事件ID，8个附加测试核对参数、时间精度、错误、过滤与解析行为。时间用固定合成值，核对到100ns；时区转换使用原始代码，没有重写案件源时间。输出为 [公开结果](../artifacts/wi-event-projection-20261030.json)，包含源文件与提取函数SHA、源码行号、实际运行时XPath、原生通道与报告通道映射。`fixtureInputFields`只列用例使用字段，不宣称覆盖全部原始事件载荷。

本次没有调用Windows事件API、没有现场采集、没有提权或处置。测试通过表示原投影代码的对应行为已执行，不表示源查询或全部数据源已完成主机验收。原程序的34项测试、自有143项测试是前轮不同范围的证据，不能与本轮55项混写为同一套测试。

## 查询与输出映射

所有16处查询采用days×86400000毫秒时间窗，默认运行用例days=1；另验证u32最大days先扩展到u64计算，不溢出。查询逆序、上限和底层失败语义仍见前次query分支审核。下表为当前源码实际调用，不把整通道EVTX导出范围等同于这些JSON筛选。

| 查询序号 | 原始通道 | 事件ID | max | 报告channel／主要筛选 |
| --- | --- | --- | --- | --- |
| 01 | Security | 4624 | 4000 | Security；登录类型2／3／7／10／11，排除噪音账户与本地网络登录 |
| 02 | Security | 4625 | 5000 | Security；登录失败 |
| 03 | Security | 4720,4722,4724,4725,4726,4738,4781,4728,4732,4733,4756,1102,4697,4698,4699,4702,4648,4719 | 3000 | Security；账户／组／服务／任务／显式凭据／审计策略 |
| 04 | Security | 4688 | 20000 | Security；只保留命中可疑目录、父子进程或参数规则的进程 |
| 05 | Security | 5140 | 2000 | Security；只保留管理共享且有非本地来源IP |
| 06 | Microsoft-Windows-TerminalServices-RDPClient/Operational | 1024 | 500 | RDP；出站远程连接 |
| 07 | Microsoft-Windows-WinRM/Operational | 91 | 500 | WinRM |
| 08 | System | 7045,7040,104,6005,6006,6008 | 2000 | System；7040仅保留敏感服务被禁用 |
| 09 | Microsoft-Windows-TerminalServices-RemoteConnectionManager/Operational | 1149 | 1000 | RDP；UserData的Param1／2／3 |
| 10 | Microsoft-Windows-TerminalServices-LocalSessionManager/Operational | 21,24,25 | 1000 | RDP；会话状态 |
| 11 | Microsoft-Windows-PowerShell/Operational | 4104 | 500 | PowerShell；Level=3，只保留脚本首段，前200字符去重，正文限600字符 |
| 12 | Windows PowerShell | 400 | 3000 | PowerShell；只保留2.x引擎 |
| 13 | Microsoft-Windows-Windows Defender/Operational | 1116,1117,5001,5007,5010,5012 | 1000 | Defender；5007按新值筛选 |
| 14 | Microsoft-Windows-TaskScheduler/Operational | 106,140,141 | 1000 | TaskScheduler；排除\\Microsoft\\前缀 |
| 15 | Microsoft-Windows-WMI-Activity/Operational | 5861 | 200 | WMI；详情限600字符 |
| 16 | Microsoft-Windows-Bits-Client/Operational | 59 | 1000 | BITS；空URL及域名文本白名单过滤 |

## 已保存错误的归因

只读打开已保存0.9.2案件SQLite，报告的5条“日志:”错误均来自Security，正好对应5处Security查询。隔离测试证明每处query的Err在collect中只追加一次、调用顺序稳定、末尾retain保序。因此按每通道错误数量和顺序约束，可以将这5条错误分别归因到查询01—05；原先按所有字符串出现位置搜索得到的“调用点均不唯一”已被更强证据替代。

这是源码与原记录共同约束的推导，原报告没有直接调用点遥测。完整错误原文和逐条关联只保存于本次私有工作目录的 `saved-report-links.json`；公开包只有数量及推导范围。不推断其他无错误记录的查询一定成功，也不追溯修改原记录。

## 复现的限制与剩余工作

- collect会按“15007”“not found”“找不到”子串过滤查询错误；通道缺失可不出现在JSON errors中。EVTX导出警告走另一条路径，不能用其数量代替查询错误数量。
- BITS白名单匹配整个URL的子串，`https://microsoft.com.audit.example/payload`也会被排除。该域名为合成用例，未访问网络。这是明确的过滤过宽问题，生产固定程序尚未修复。
- 原XML解析器会把格式良好但非Event根的XML解析为默认RawEvent；格式损坏XML被丢弃；无效时间变成None而不增加错误。这些是受控输入下的真实解析器行为，不表示Windows API曾返回此类内容。
- PowerShell分段、去重和截断属于原投影语义；只保留首段意味着不能将摘要当作完整脚本。源事件正文、URL、任务XML不进入公开结果或交付摘要。
- 当前每个查询事件ID都有正向用例，仍不代表所有载荷变体、语言、权限、系统版本和过滤组合已验证。其他采集源、全部基线循环／失败分支、真实通道运行与原GUI完整操作仍须逐项完成。

维持固定原生二进制的约束，本轮只复现、映射并记录缺口；不将已知问题改写成通过。下一项有意义的内部动作是原EVTX与已保存JSON事件的字段差分，及其余采集源的逐项验证；其他Windows／Server／管理员／驱动与真实Windows4Kn仍依赖专用环境或样本。
