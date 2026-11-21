# 0.5.3 公开完整 BitLocker 样本验收

日期：2026-10-27。结果：BelkaCTF 6 外部完整 RAW／NTFS／512 字节扇区、恢复密码、XTS-AES-128（0x8004）的独立差分、实际应用与 Windows Electron 流程通过。不是全部算法、4 KiB 扇区或全部格式的实际发行卷验收。

## 材料及来源

- 官方信息页：https://belkasoft.com/belkactf6/info 。主下载为第二份材料 `BelkaCTF_6_CASE240405_FILE2.zip`；公开归档密码及恢复密码来源：https://belkasoft.com/belkactf6-writeup 。
- 当前官方下载是两层 ZIP。下载长度 9,068,020,886 字节，采集 SHA-256 为 `47dbfc909b3fd0813c0523120ff8754a15982b17c1b2ae9c7e06278666795304`。此值为本次计算值，不冒充组织方发布的摘要；两层解包均通过完整性校验。
- 内层包含六段 EWF，共 9,334,290,772 字节。通过 pyewf／pytsk3 从 Windows 分区偏移 344,981,504 字节处的 `/Users/phorger/Documents/desktop.ini`，提取 inode 102124、属性 ID 4 的 `vault.vhdx` 数据流。各段和数据流的哈希见 `artifacts/bitlocker-0.5.3-extract.json`。
- 原始 VHDX：608,174,080 字节，SHA-256 `877fff02e22383cccd511e9e94a77c83f7acbcc789e0ed9d2343e1c89234da3f`。
- pyvhdi 转换后的 RAW：2,097,152,000 字节（2000 MiB），SHA-256 `1f1dcce5b1fe416cdce54d77272c20c03b5403b32bff9b30cc976aafbd1cb64b`。
- BitLocker NTFS 位于 RAW 的 16,777,216 字节处，分区长度 2,078,277,632 字节、扇区 512 字节、算法 0x8004，卷标识 `58fc3cc0-b45d-43bb-8226-ad0c8f5653b3`。

原材料、工作副本和明文参照保存在项目自有 `.work/bitlocker-0.5.3/`；未挂载镜像、未执行样本内文件、未修改原材料。源码及验证交付包不包含这些镜像或提取文件。

## 独立参照与实现

新增样本准备脚本，以及接收 `--oracle` 的真实 CLI／应用和 Electron 外部样本验收入口；这些是测试入口，未新增生产 API 或数据库字段。

项目隔离目录安装 `libbde-python==20260916` 和 `libvhdi-python==20260901`，wheel 哈希、Python、pyewf 20260924、pytsk3 4.15.0 和实际 7-Zip 26.04 x64 记录于 tools／unpack-tools 清单。没有修改全局 Python 环境、系统服务或原生引擎依赖。

pyvhdi 完整转换 VHDX；pybde／libbde 使用公开恢复密码生成独立顺序明文；pytsk3 对文件系统建立路径、inode、大小和内容哈希参照。读取、解密和校验均流式进行。

首轮参照生成暴露 libbde 20260916 的非对齐 `read_buffer_at_offset` 差异：相对偏移 509／长度 1031，以及 4093／长度 8205，与它自己的顺序明文不同。整扇区读取后截取与顺序明文一致，原生导出也与后两者一致。因此修正的是参照生成方式；没有改动原生期望字节来迎合产品。原始失败记录和 API 对照保留。正式脚本使用整扇区读取后截取，并再与完整顺序明文交叉核对。

最终参照包含 20 个普通文件、1 个可读删除锁文件，以及从 MFT 独立核对的 10 个根目录删除记录。删除锁文件为 `/.~lock.Spending.xlsx#`，inode 85、113 字节；其当前可读内容哈希为 `bd39a4f66d280ebb24d5e3bea5150f8a2a944d04dc60ba7c7ea990feafc607f5`。其他删除记录仅作元数据核对，不宣称已恢复其原始历史内容。

从原始 VHDX 在全新输出目录重跑正式参照脚本，RAW／独立明文哈希、5 个范围、21 个文件记录及 10 个删除记录均一致，见 oracle-repro 记录。

## 实际验收

| 入口 | 本轮结果 |
| --- | --- |
| 原生 reader oracle | 设置真实 `BDE_XTS_ORACLE`，`just test-bitlocker --test oracle_vault -- --nocapture`：实际执行 1 个外部测试、8 个已知扇区摘要通过，未走空环境变量返回 |
| 真实 CLI | 公开恢复密码异步解锁；完整流式导出后抽取 5 个引导／非对齐／深层窗口，与独立参照一致 |
| 生产应用 | 21 个文件的路径、inode、大小、删除状态、范围预览、完整 SHA-256、核验导出通过；10 个删除 MFT 记录正确；重启后 42 条文件操作记录正确 |
| 搜索及会话 | 名称／内容搜索、独立偏移 6035 的字节定位、错误密码、取消、释放／重开、重启锁定、离线历史及稳定视图定位通过；源 SHA-256 不变，恢复密码未持久化到工作区 |
| 实际 Windows Electron | 真实窗口／preload／IPC／SQLite／CLI；普通文件及删除锁文件展示、读取、哈希、核验导出、搜索定位、重启历史通过；页面错误为空 |
| 原有流程回归 | 三算法完整合成矩阵、三算法 Electron、0.5.2 索引转换及受控 UI、会话竞态通过 |
| 自有检查 | 类型、模块边界、54 个测试通过／1 跳过及前端／Electron 构建通过 |
| 固定原生基线 | 七补丁、25 个最终原生文件阶段哈希及 CRLF 重放通过；CLI／Dokan 哈希不变 |

界面测试首轮误用文件名子串，选中了已删除的锁文件；随后精确匹配又未包含内容命中的 `part:1:` 前缀及状态文案。最终按完整路径匹配单元格，并验证实际预览对象。它们属于测试选择器问题，失败记录保留，不计为产品修复。

## 重跑

在新的项目测试目录中记录依赖和采集材料，使用完整 7-Zip 解开两层 ZIP。原始连接曾中途断开，未完成的文件按失败处理；准备脚本使用有界 Range 下载，保留失败材料且不自动重试。仅在确认保留的是连续下载前缀后显式使用 `--resume`。

```powershell
# 先创建新的测试目录；以下隔离安装不修改全局 Python。
python -m pip download --only-binary=:all: --no-deps --dest .tools/bitlocker-oracle-wheels libbde-python==20260916 libvhdi-python==20260901
python -m pip install --no-index --no-deps --find-links .tools/bitlocker-oracle-wheels --target .tools/bitlocker-oracle libbde-python==20260916 libvhdi-python==20260901
python scripts/prepare-bitlocker-external.py dependencies --work .work/bitlocker-0.5.3
python scripts/prepare-bitlocker-external.py download --work .work/bitlocker-0.5.3
# 用完整 7-Zip 解包到 material；公开归档密码见官方下载页。
python scripts/prepare-bitlocker-external.py extract --work .work/bitlocker-0.5.3 --input .work/bitlocker-0.5.3/material/BelkaCTF_6_CASE240405_LAPTOP.E01
python scripts/prepare-bitlocker-external.py oracle --work .work/bitlocker-0.5.3 --input .work/bitlocker-0.5.3/vault.vhdx
pnpm test:bitlocker:external --oracle .work/bitlocker-0.5.3/oracle.json
pnpm test:bitlocker:external:desktop --oracle .work/bitlocker-0.5.3/oracle.json
```

准备脚本输出使用新文件，重跑须选择新的输出目录。当前执行保留了修正前清单；正式验收输入为 `oracle-final.json`，全新脚本重放输出为 `oracle-replay/oracle.json`，二者已核对一致。测试输入类型和数据流不属于公共 API。

## 交付边界

版本为 0.5.3，公共 API、schema v4、生产依赖、源指纹策略、固定提交、七份原生补丁和 CLI 不变。实际样本验证没有要求修改产品解析逻辑。VHDX 只作为准备阶段材料，桌面继续登记 RAW。

本轮未执行完整原生单元测试或其余外部 oracle；无新增迁移，既有迁移单测随自有检查执行。独立读者 4096 字节向量沿用历史结果；完整 4 KiB NTFS、其他真实卷算法、其他凭据和加密容器直接接入仍待验收。旧版本的交付、验证和审核记录保留。
