# Realm结构与分页接入矩阵

2026-10-30，0.10.0开发阶段。LC-082／083对应关系以固定capabilities清单中的符号为准，实际接入 `fs_realm_preview`／`fs_realm_table_rows` → `files realm get`／`files realm rows list` → `files.realmSchema`／`files.realmRows` → 检材分析的Realm视图。原生源码、锁与原固定产物未改。

## 来源与范围

固定后端只接受未加密的Realm 9.9，完整读入上限256MiB，超限报错，不把前缀解析当成完整数据库。此范围来自当前固定源码及[读取库说明](https://github.com/MaartenStaa/realm-db-reader)。它不是Realm SDK版本号，也不表示所有Realm文件均可分析。

实际样本为[Realm Core官方测试仓库](https://github.com/realm/realm-core/tree/f8752e180b7f288feadffafdef818068755efe0a/test/resources)固定提交 `f8752e180b7f288feadffafdef818068755efe0a` 的三个原文件：consistency_full_0.realm、consistency_full_1.realm、admin_realm_issue_1794.realm。不是用户证据，不是本项目合成文件，也不是修改新格式头部伪造的旧格式。下载前固定Git对象，下载后核对Git blob SHA-1及SHA-256、原始9.9头，并保存Apache-2.0许可；元数据见artifacts/realm-fixture-provenance-0.10.0.json。文件与原生返回正文仅在私有.work内，公开证据只含来源、哈希、数量及验证范围。

公开GitHub连接器不可用、API遇到限流后，只读Git获取固定树和raw URL完成下载，不依赖账号密钥，也未改变产品上游基线。`pnpm test:realm:prepare`可复现相同样本身份。

## 已实现与本轮验证

| 项目 | 实现／证据 | 不可扩大的结论 |
| --- | --- | --- |
| 表结构 | 表号、列号／名称、可空／索引、行数、逐表错误、notes／读取字节／截断保留 | 样本未触发的列类型／错误分支不因此验收 |
| 表记录 | 默认50、最多500；u64表号／偏移及i64值字符串无损；结构化单元格区分null、int、bool、string、binary、table、timestamp、float／double、link／linkList／backlink、unsupported／error | 类型契约覆盖不等于每种值都有真实样本；非有限浮点在原生JSON中为null，仍保留float／double类型，不改成Realm Null |
| 原始截断／来源 | 文本500字符、二进制前缀64字节、链接列表24项的截断标记；NativeSource与native-cached-bytes读取基础；原始时间字符串不改时区或精度 | 缓存不是源文件实时状态；不能把二进制前缀当完整BLOB |
| 逐页传输差分 | 三文件8表、321行、13页，原生CLI与应用输出按独立传输规范化逐字段一致；实际观察int／string／float／timestamp／backlink／null／link／bool／linkList | **两个路径使用同一Realm解析器**，这是接入与精度差分，不是独立解析器或SDK正确性对照 |
| 超大偏移 | 请求u64最大值，原生将偏移夹到表尾并返回0行；应用同时保留请求偏移和实际偏移 | 不将夹取后的偏移冒充原请求，不转换为不安全JS整数 |
| 错误 | 自有24字节非9.9负例明确触发Unsupported Realm format version；损坏非Realm输入失败 | 这两个是合成失败控制，不是其他真实格式或加密库验收 |
| Electron | 实际300行样本，50行显示／分页，原始纳秒时间字符串；切换文件后迟到页不恢复旧数据；10行样本末页禁用下一页 | 不代表全UI／无障碍／其他系统验收；截图保留在本轮私有工作目录 |

三个Realm原文件读取前后SHA保持，只有三个Realm样本纳入传输差分；其余许可／manifest不作为数据库读取。当前自有检查25文件／160测试通过／1平台跳过，类型、模块边界和生产构建通过；SQLite生产Electron与原实际CLI交付串联回归通过。未采集、提权或处置主机，没有覆盖旧0.9.5归档。

## 剩余要求

尚缺独立Realm SDK／解析器对照、更多合法／损坏／大库／值类型及跨容器组合、完整资源与任务取消矩阵。官方测试数据身份和逐页一致不能替代这些门槛。其他Realm版本和加密为固定读取器明确不支持的范围，保留错误，不自动改写文件或降级为空表。

Realm两个入口已接入，但P1-06完整预览及原22项P0／P1仍未完成。SQLite未覆盖的恢复、加密及来源组合继续保留；Office／音视频等类型仍需逐项接入和验证。0.10.0仍是开发阶段，不生成整体通过的最终交付包。
