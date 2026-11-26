# SQLite接入与限定验收矩阵

2026-10-30。工作树0.10.0开发中；LC-079／080／081三个固定原生入口均已有自有应用接口和工作台操作。仅提升下表实际覆盖范围，完整P0／P1目标继续进行。

| 输入／行为 | 结果及证据 | 限制 |
| --- | --- | --- |
| 明文125行库，未checkpoint的WAL，含视图／i64／BLOB／NULL | 真实CLI、应用API及Electron读取结构、50／25／0行分页、排序；主库／WAL／SHM前后SHA一致 | 来自原生导入缓存；刷新表不等于重读源 |
| 自有sqlite3引擎生成删除夹具，secure_delete=OFF，删除140行 | 返回135个候选，能识别134个不同的已知删除标记；这些已识别标记中无当前活跃行标记 | 仍有6个已知删除标记未恢复；不能推断所有其他候选均无假阳性，不能写成完整恢复 |
| SQLCipher v4口令夹具 | 实际结构／表记录与上游SQLCipher4.17生成说明的3行一致；恢复接口按页解密通过 | 是真实引擎生成的合成夹具，不是用户真实案件接受证明 |
| SQLCipher v3，显式compatibility=3／pageSize=1024／kdfIter=64000 | 结构、已知表记录、恢复接口按页解密通过 | 其他自定义参数／配置未据此覆盖 |
| 64字符原始密钥 | 结构、已知表记录、恢复接口按页解密通过 | 不扩展为所有SQLCipher配置 |
| 附salt的96字符密钥，含0x前缀／空白 | 结构／表记录通过；恢复明确unsupportedFormat，随后原节点仍能读表 | 固定原生恢复接口明确未实现带salt形式；保留原限制，不静默截掉salt或返回空成功 |
| 无密钥／错误密钥／正确密钥，始终同一节点 | 实际API和生产Electron更正重试通过；错误为SQLITE_LOCKED，未把选中节点释放掉 | 只对白名单数据库结果保留会话，并继续核对证据身份；协议／源身份错误仍走原释放路径 |
| 损坏输入 | 恢复明确失败，不作为空候选成功 | 全部损坏形态未覆盖 |
| 恢复来源与置信度 | 契约保留table/link/origin/page/offset/rowid/confidence/walFrame/overflowPages/values/currentValues、notes／omitted／schemas；Electron50条本地分页 | confidence为启发式评分，inferred／ambiguous不升级为已知表归属；历史版本不等于删除事实；不将原生相对位置推导为宿主物理偏移 |
| RustCrypto原生独立解密测试 | 原just配方，独立CARGO_TARGET_DIR，--locked --offline --test sqlcipher_oracle：8项通过 | 与原生C SQLCipher读表属于不同路径，测试范围不扩大为全原生工程回归 |

## 明确修复

首次实际无密钥结果曾触发通用原生请求异常处理，释放整个会话；在原节点上改正密钥时只会得到NODE_CONTEXT。新增实际API红例确认，不再用重新枚举掩盖该问题。修复对白名单SQLITE_LOCKED或unsupportedFormat数据库结果保留原会话，前提是证据身份仍一致；ENGINE协议错误及源身份变化继续按原路径释放。生产Electron验证在同一选中节点上连续无密钥、错误密钥、正确密钥并读取3行。

同时保留此前无效排序列的明确错误处理、SQLCipher密钥视图内存清理及迟到响应防护。未修改原生源码、锁或固定产物，无新现场采集、提权或处置。

## U6-02：格式核对与密钥重试

复评中的 `sample.sqlite` 是 24 字节纯文本，没有 `SQLite format 3\0` 文件头。固定 CLI 把部分格式无法识别、架构损坏和密钥验证失败都折叠为 `SQLITE_LOCKED`；仅凭该诊断无法判定加密。结构、行和恢复预览根据应用层传输的 `sqliteFailure` 显示不同下一步，底层 `code`、`message` 原样放在「技术详情」。

- **已确认来源为 SQLCipher：** 勾选来源声明，再输入密钥或调整兼容参数。错误密钥可在同一文件上更正；凭据仍仅保存在当前预览内存。
- **无法确认格式或读取失败：** 核对文件格式或来源。文件名后缀、非明文文件头或原生 `SQLITE_LOCKED` 本身不证明加密。

兼容性：请求的 `formatHint: 'sqlcipher'` 和错误响应的 `sqliteFailure` 均为可选字段；旧调用可继续传 `key`，无需迁移。成功响应、原生 CLI 信封以及工作区 schema v10 不变。参见 [U6 Linux 验证回执](PLAN-UI-REFINEMENT-0.10.0.md#u6-linux-验证回执2026-11-26)。

## 证据与未完成项

公开合成结果见artifacts/sqlite-0.10.0-native.json、recovery-native.json、desktop.json、recovery-desktop.json及core-cipher.log；恢复原始返回位于新建私有工作目录，夹具仅来自自有生成或上游已记录的合成数据。密钥均为公开夹具测试值，不使用真实案件密钥。

自有检查24文件／156测试通过／1平台跳过。尚需WAL／回滚日志／overflow／无rowid／虚表／损坏与大库完整恢复矩阵、SQLCipher1／2与其他配置、跨容器／解锁视图组合、长期资源及恢复任务取消语义等证据。参数或按钮存在不等于这些组合验收。0.10.0暂不封存为最终验收包。
