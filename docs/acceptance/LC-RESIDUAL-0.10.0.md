# LovelyCarve 剩余143行复核

固定目录及原生符号逐行核对。应用替代流程保留与原入口的差异，固定CLI实测单列。
25条合成差分通过，1条仅证实拒绝；21行关联应用替代流程，2行关联上一批替代CLI证据，103行当前只有盘点与验证前提。各类证据存在交叉。

以下是当时的复核快照；LC-NATIVE-001～027 的后续结果见[独立 CLI 核查](LC-NATIVE-CLI-0.10.0.md)。LC-011、LC-090～097 的桌面入口及后续 Windows x64 VM-2 真机验收见 [E6-C](../STATUS.md#e6-cwindows-物理磁盘与只读挂载)。

| ID | CLI | 固定CLI实测 | 既有替代流程及证据 | 待补场景 |
| --- | --- | --- | --- | --- |
| LC-004 | images get | 合成目录的加载身份与字节数 | evidence.addNative，登记时读取镜像描述；独立重新查询语义待对照（p0-02-lc-core.json） | 按命令验证镜像读取模式、格式、身份、故障与输出边界 |
| LC-005 | images bad-regions list | 合成正常RAW未登记读故障 | 待定位 | 按命令验证镜像读取模式、格式、身份、故障与输出边界 |
| LC-007 | images list | 只列出当前会话已加载的合成目录 | workspace.get，列应用登记检材；与列会话内已加载检材分别核验（p0-02-lc-core.json） | 按命令验证镜像读取模式、格式、身份、故障与输出边界 |
| LC-008 | images export | 合成RAW逻辑导出的全部字节 | 待定位 | 按命令验证镜像读取模式、格式、身份、故障与输出边界 |
| LC-009 | raid detect | 待实测 | 待定位 | 多成员只读合成集，核对顺序、缺盘、布局和独立重建字节 |
| LC-010 | raid assemble | 待实测 | 待定位 | 多成员只读合成集，核对顺序、缺盘、布局和独立重建字节 |
| LC-011 | disks list | 待实测 | 待定位 | 专用Windows主机的授权设备及普通／管理员权限矩阵 |
| LC-012 | carve formats list | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-013 | carve scans create | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-014 | carve scans get | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-015 | carve scans pause | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-016 | carve scans resume | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-017 | carve scans list | 待实测 | 固定替代CLI `carve scans list`（上一批限定验证） | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-018 | carve scans list | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-019 | carve scans delete | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-020 | carve artifacts list | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-021 | carve artifacts get | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-022 | carve scans export | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-023 | carve files list | 待实测 | 待定位 | 已知签名及残缺样本，核对雕刻命中、暂停恢复和导出字节 |
| LC-026 | files children count | 两个已覆盖目录的子项计数，含零与未知ID省略 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-029 | indexes files lookup | 待实测 | 待定位 | 独立案件索引与实时文件系统对照，覆盖不完整和失效 |
| LC-030 | files empty-dirs list | 空子树与非空子树分列 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-031 | files flat list | 递归筛选、限定一行及总数 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-032 | files extensions count | 扩展名与总数对应完整合成目录 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-033 | searches create | 待实测 | searches.start，应用提交异步搜索任务；固定同步入口参数待对照（p0-02-lc-core.json） | 已知命中、空命中、历史归属及取消，核对搜索源和输出 |
| LC-034 | searches hits list | 待实测 | searches.page，应用对持久搜索结果分页；原生游标及过滤矩阵待对照（p0-02-lc-core.json） | 已知命中、空命中、历史归属及取消，核对搜索源和输出 |
| LC-035 | searches list | 待实测 | searches.history，应用保存和浏览搜索记录；原生历史来源待对照（search-0.10.0-verification.json） | 已知命中、空命中、历史归属及取消，核对搜索源和输出 |
| LC-036 | searches delete | 待实测 | 待定位 | 已知命中、空命中、历史归属及取消，核对搜索源和输出 |
| LC-037 | searches export | 待实测 | 待定位 | 已知命中、空命中、历史归属及取消，核对搜索源和输出 |
| LC-038 | timeline get | 待实测 | 待定位 | 已知事件及原时间夹具，核对建表、聚合、分页与导出 |
| LC-039 | timeline build | 待实测 | 待定位 | 已知事件及原时间夹具，核对建表、聚合、分页与导出 |
| LC-040 | timeline types list | 待实测 | 待定位 | 已知事件及原时间夹具，核对建表、聚合、分页与导出 |
| LC-041 | timeline buckets list | 待实测 | 待定位 | 已知事件及原时间夹具，核对建表、聚合、分页与导出 |
| LC-042 | timeline events list | 待实测 | 待定位 | 已知事件及原时间夹具，核对建表、聚合、分页与导出 |
| LC-043 | timeline range get | 待实测 | 待定位 | 已知事件及原时间夹具，核对建表、聚合、分页与导出 |
| LC-044 | timeline events export | 待实测 | 待定位 | 已知事件及原时间夹具，核对建表、聚合、分页与导出 |
| LC-045 | files ancestors list | 未打开案件时显式拒绝定位 | searches.locate，应用从搜索结果定位；任意原生节点祖先链待对照（p0-02-lc-core.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-046 | files lookup | FAT12卷相对路径定位与浏览节点相同 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-047 | files docker get／files docker build | 待实测 | 待定位 | 本地离线容器归档和缺层夹具，核对重建、来源和失败 |
| LC-051 | files media create | E6-B：合成 WAV 和直接 CLI 逐字节／SHA-256 一致 | `files.nativeMediaCreate` → 检视器「媒体与识别」，校验受控路径与实际长度；不同于 `files.richPrepare` | Windows x64；真实大媒体与坏区上的上游物化行为 |
| LC-052 | files media release | E6-B：固定 CLI 仅撤销引用，应用在最后一个租约释放时立即删除 | `files.nativeMediaRelease` → 手动释放；切文件／检材、关案、会话和进程退出清理 | Windows x64；播放器持有文件句柄时的行为 |
| LC-054 | files text get | UTF-8文本及原始换行 | files.preview，应用字节预览；原生文本解码、编码及错误差分待扩充（p0-02-lc-core.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-055 | files content get | 文件节点、字节数和起始魔数 | files.preview，应用返回节点及范围字节；原生熵及数据段字段无对应证据（p0-02-lc-core.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-056 | files export | 直接单文件导出字节对照 | files.export，应用异步导出及输出边界；原生直接导出已另测（p0-02-lc-core.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-057 | files directories export | 直接目录树导出的文件数和字节 | files.exportDirectory，应用目录任务的子项、冲突及字节核验；原生直接导出已另测（directory-0.10.0-native.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-058 | files timeline export | 待实测 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-059 | files streams list | 待实测 | 待定位 | 带已知命名数据流的NTFS样本，核对流名、范围和导出字节 |
| LC-060 | files streams get | 待实测 | 待定位 | 带已知命名数据流的NTFS样本，核对流名、范围和导出字节 |
| LC-061 | files streams export | 待实测 | 待定位 | 带已知命名数据流的NTFS样本，核对流名、范围和导出字节 |
| LC-062 | files stats get | 文件、子目录及字节统计 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-063 | files hash | 文件SHA-256及字节数与Node对照 | files.hash，应用异步文件SHA-256；原生多算法及坏区矩阵待对照（p0-02-lc-core.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-064 | files identify | 内容类型、文本标志与字节数 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-065 | images digests list | 待实测 | 待定位 | 独立案件台账和已知文件摘要，核对保存、读取与重开 |
| LC-066 | images digests get | 待实测 | 待定位 | 独立案件台账和已知文件摘要，核对保存、读取与重开 |
| LC-067 | images digests edit | 待实测 | 待定位 | 独立案件台账和已知文件摘要，核对保存、读取与重开 |
| LC-068 | images file-types list | 待实测 | 待定位 | 已知文件类型台账，核对持久化、锁拒绝与重开 |
| LC-069 | images file-types get | 待实测 | 待定位 | 已知文件类型台账，核对持久化、锁拒绝与重开 |
| LC-070 | images file-types edit | 待实测 | 待定位 | 已知文件类型台账，核对持久化、锁拒绝与重开 |
| LC-071 | images tags list | 待实测 | 待定位 | 独立案件台账，核对标签增改、锁拒绝与重开 |
| LC-072 | images tags get | 待实测 | 待定位 | 独立案件台账，核对标签增改、锁拒绝与重开 |
| LC-073 | images tags edit | 待实测 | 待定位 | 独立案件台账，核对标签增改、锁拒绝与重开 |
| LC-074 | images tags update | 待实测 | 待定位 | 独立案件台账，核对标签增改、锁拒绝与重开 |
| LC-075 | files usn-journal records list | 待实测 | 固定替代CLI `files usn-journal records list`（上一批限定验证） | 含已知记录的保存NTFS日志，核对记录、分页和损坏语义 |
| LC-076 | files usn-journal records list | 待实测 | 待定位 | 含已知记录的保存NTFS日志，核对记录、分页和损坏语义 |
| LC-077 | files ext4-journal get | 待实测 | 待定位 | 含已知事务的只读ext4样本，核对块、顺序和截断 |
| LC-078 | files ext4-journal blocks list | 待实测 | 待定位 | 含已知事务的只读ext4样本，核对块、顺序和截断 |
| LC-084 | files binary get | 待实测 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-085 | files gguf get | 待实测 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-086 | files zip get | 待实测 | files.richPrepare → ZIP预览，应用解析器展示归档；原生ZIP结构契约另验（media-0.10.0-desktop.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-087 | files zip members get | 待实测 | files.richPrepare → ZIP成员预览，应用处理成员读取及边界；原生ZIP成员契约另验（media-0.10.0-desktop.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-089 | files vim-swap get | 待实测 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-090 | mounts create | 待实测 | 待定位 | 隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载 |
| LC-091 | mounts delete | 待实测 | 待定位 | 隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载 |
| LC-092 | mounts list | 待实测 | 待定位 | 隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载 |
| LC-093 | mounts share | 待实测 | 待定位 | 隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载 |
| LC-094 | mounts unshare | 待实测 | 待定位 | 隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载 |
| LC-095 | mounts points get | 待实测 | 待定位 | 隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载 |
| LC-096 | mounts points list | 待实测 | 待定位 | 隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载 |
| LC-097 | mounts points create | 待实测 | 待定位 | 隔离Windows环境、已批准驱动和专用挂载目标，核对只读与卸载 |
| LC-100 | bitlocker unlock | 待实测 | bitlocker.unlock，应用异步解锁和视图切换；固定同步入口差分待补（bitlocker-0.10.0-4kn-fixed-vhdx.json） | 自有加密镜像及密钥夹具，核对只读、错误凭据与完整明文 |
| LC-101 | encrypted-volumes unlock | 待实测 | 待定位 | 授权加密卷及正负凭据，核对来源视图和解锁边界 |
| LC-102 | filevault get | 待实测 | 待定位 | 已知FileVault布局与独立明文对照 |
| LC-103 | ios-backups unlock | 待实测 | ios.unlock，应用异步解锁，另有同步兼容；其余备份和失败矩阵待补（lc-entry-ios-0.10.0.json） | 已知备份清单及加密样本，核对口令、文件关联及损坏边界 |
| LC-104 | ios-backups audit | 待实测 | 待定位 | 已知备份清单及加密样本，核对口令、文件关联及损坏边界 |
| LC-105 | shadow-copies list | 待实测 | 待定位 | 保存的含卷影镜像，核对枚举、时点与读取来源 |
| LC-106 | shadow-copies open | 待实测 | 待定位 | 保存的含卷影镜像，核对枚举、时点与读取来源 |
| LC-107 | bitlocker vmks scan | 待实测 | 待定位 | 自有内存夹具及VMK正确性对照，不扫描本机内存 |
| LC-108 | bitlocker vmks unlock | 待实测 | 待定位 | 自有内存夹具及VMK正确性对照，不扫描本机内存 |
| LC-109 | bitlocker export | 待实测 | 待定位 | 自有加密镜像及密钥夹具，核对只读、错误凭据与完整明文 |
| LC-110 | images hash | 严格RAW逻辑读取SHA-256与合成输入字节对照 | evidence.hash，应用逻辑哈希与物理源哈希分开；同步RAW验证仅覆盖SHA-256（logical-hash-0.10.0-native.json） | 按命令验证镜像读取模式、格式、身份、故障与输出边界 |
| LC-111 | files qr-codes scan | E6-B：轻量构建禁用态原生错误及启用指引差分一致 | `files.qrScan` → 检视器「媒体与识别」显式运行 | `limited`：待 OpenCV contrib（wechat_qrcode）＋LLVM 完整构建与合成二维码 |
| LC-112 | files ocr scan | E6-B：轻量构建禁用态原生错误及启用指引差分一致 | `files.ocrScan` → 检视器「媒体与识别」显式运行 | `limited`：固定 PP-OCRv6 模型在库，CPU 构建首个缺失的离线 Cargo 依赖为 `ab_glyph 0.2.32`；待真实识别差分 |
| LC-113 | images os detect | 待实测 | 待定位 | 按命令验证镜像读取模式、格式、身份、故障与输出边界 |
| LC-114 | images platform detect | 待实测 | 待定位 | 按命令验证镜像读取模式、格式、身份、故障与输出边界 |
| LC-115 | plugins list | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-116 | plugins restart | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-117 | plugins create | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-118 | plugins delete | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-119 | analysis tree get | 待实测 | 待定位 | 固定插件的已知分析记录，核对运行归属、分页及原字段 |
| LC-120 | analysis records list | 待实测 | 待定位 | 固定插件的已知分析记录，核对运行归属、分页及原字段 |
| LC-121 | analysis records get | 待实测 | 待定位 | 固定插件的已知分析记录，核对运行归属、分页及原字段 |
| LC-122 | analysis runs get | 待实测 | 待定位 | 固定插件的已知分析记录，核对运行归属、分页及原字段 |
| LC-123 | plugins functions list | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-124 | plugins systems list | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-125 | plugins tasks create | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-126 | plugins tasks cancel | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-127 | plugins tasks start | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-128 | plugins tasks restart | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-129 | plugins tasks delete | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-130 | plugins post-actions update | 待实测 | 待定位 | 固定插件包、离线隔离宿主和合成案件台账，核对执行与错误 |
| LC-131 | images drive-letters list | 待实测 | 待定位 | 按命令验证镜像读取模式、格式、身份、故障与输出边界 |
| LC-135 | system modules list | 待实测 | 待定位 | 隔离目录或专用主机，核对本机路径与模块错误边界 |
| LC-136 | system paths get | 待实测 | 待定位 | 隔离目录或专用主机，核对本机路径与模块错误边界 |
| LC-137 | system paths reveal | 待实测 | 待定位 | 隔离目录或专用主机，核对本机路径与模块错误边界 |
| LC-142 | cases list | 待实测 | workspace.get，应用案件列表；独立原生案件登记簿另验（case-0.10.0-desktop.json） | 独立原生台账和进程锁，核对登记、所有权、锁拒绝及持久化 |
| LC-143 | cases delete | 待实测 | 待定位 | 独立原生台账和进程锁，核对登记、所有权、锁拒绝及持久化 |
| LC-146 | cases edit | 待实测 | 待定位 | 独立原生台账和进程锁，核对登记、所有权、锁拒绝及持久化 |
| LC-147 | cases options list | 待实测 | 待定位 | 独立原生台账和进程锁，核对登记、所有权、锁拒绝及持久化 |
| LC-148 | cases options edit | 待实测 | 待定位 | 独立原生台账和进程锁，核对登记、所有权、锁拒绝及持久化 |
| LC-149 | cases evidence list | 待实测 | workspace.get，应用检材归属；原生台账枚举和失联检材另验（case-0.10.0-native.json） | 独立原生台账和进程锁，核对登记、所有权、锁拒绝及持久化 |
| LC-150 | cases evidence delete | 待实测 | 待定位 | 独立原生台账和进程锁，核对登记、所有权、锁拒绝及持久化 |
| LC-153 | indexes delete | 待实测 | 待定位 | 独立案件索引与实时文件系统对照，覆盖不完整和失效 |
| LC-NATIVE-003 | tools | MCP定义包含文件哈希及其请求约束 | 待定位 | 命令定义完整差分和实际宿主调用 |
| LC-NATIVE-005 | shell | 待实测 | 待定位 | 隔离交互终端及命令错误、退出释放 |
| LC-NATIVE-006 | cli search | SHA-256查询返回文件与检材哈希入口 | 待定位 | 命令索引的全量检索、排序及空结果矩阵 |
| LC-NATIVE-007 | docs search | 内置文档检索命中CLI页面 | 待定位 | 全部内置页面、章节选择和缺失查询 |
| LC-NATIVE-008 | docs list | 内置文档目录可定位CLI页面 | 待定位 | 全部内置页面、章节选择和缺失查询 |
| LC-NATIVE-009 | docs get | CLI页面正文和不存在页面的错误 | 待定位 | 全部内置页面、章节选择和缺失查询 |
| LC-NATIVE-010 | sessions open | 待实测 | 待定位 | 隔离的会话注册目录、命名进程、冲突及异常退出 |
| LC-NATIVE-011 | sessions attach | 待实测 | 待定位 | 隔离的会话注册目录、命名进程、冲突及异常退出 |
| LC-NATIVE-012 | sessions get | 待实测 | 待定位 | 隔离的会话注册目录、命名进程、冲突及异常退出 |
| LC-NATIVE-013 | sessions list | 待实测 | 待定位 | 隔离的会话注册目录、命名进程、冲突及异常退出 |
| LC-NATIVE-014 | sessions close | 待实测 | 待定位 | 隔离的会话注册目录、命名进程、冲突及异常退出 |
| LC-NATIVE-015 | sessions serve | 待实测 | 待定位 | 隔离的会话注册目录、命名进程、冲突及异常退出 |
| LC-NATIVE-016 | context use | 待实测 | 待定位 | 隔离上下文及进程，核对检材与路径解析、状态持久化 |
| LC-NATIVE-017 | context get | 待实测 | 待定位 | 隔离上下文及进程，核对检材与路径解析、状态持久化 |
| LC-NATIVE-018 | context set | 待实测 | 待定位 | 隔离上下文及进程，核对检材与路径解析、状态持久化 |
| LC-NATIVE-019 | timezones get | 无检材时区配置时回退UTC并报告原因 | 待定位 | 已知时区及DST样本，核对覆盖、回退和原时间不变 |
| LC-NATIVE-020 | timezones set | 待实测 | 待定位 | 已知时区及DST样本，核对覆盖、回退和原时间不变 |
| LC-NATIVE-021 | files tree list | 实际节点树和小上限截断 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-NATIVE-024 | files search | 待实测 | searches.start → searches.page，应用全局内容搜索；原生按路径快速搜索参数另验（p0-02-lc-core.json） | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-NATIVE-025 | files strings list | ASCII字符串、原始偏移和范围 | 待定位 | 按命令准备文件系统或解析器夹具，核对字段、错误及限制 |
| LC-NATIVE-027 | tasks wait | 待实测 | 待定位 | 隔离任务，核对真实终态、超时及取消传播 |
