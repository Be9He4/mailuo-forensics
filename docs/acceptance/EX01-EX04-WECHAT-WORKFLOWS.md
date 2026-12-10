# 微信专项与自动工作流

## 在检材上分析微信副本

1. 在「检材分析」登记只读文件夹或原生镜像，选中检材，打开「微信专项分析」并扫描。镜像扫描使用当前原生卷视图；多卷镜像可从相应卷重扫。候选按账号目录列出；SQLite 签名只说明文件头，无法识别的文件头标为「格式未知」。
2. 对明文数据库选择「建立分析副本」。对确认使用 SQLCipher 的候选，输入操作者已有的 **64 个十六进制字符（32 字节）**的 raw key，或输入 SQLCipher 口令，选择匹配的标准 SQLCipher 3／4 预设。认证失败不会发布明文。密钥只经进程内存与私有 stdin，不写入参数、日志、任务记录或副本清单。
3. 在分析副本选择联系人、会话或聊天；可按会话、关键词、发送者和起止时间筛选聊天。原始时间整数、推定的秒／毫秒单位和界面显示时区分开：常见 Unix 秒／毫秒按整数范围区分，非典型值保留原样、不推定时区。
4. 对可解析的账号内相对路径选择「定位附件」。不超过 512 KiB 的 PNG／JPEG／GIF 可直接预览；其余仅显示定位。单条或当前页多选可以加入调查篮，引用回到相同副本的原始表及行；CSV／JSON 导出当前表和筛选的全部匹配记录，保留 `SourceRef` 和宽整数原值。

独立副本、清单和导出位于工作区 `derived/wechat/<runId>/`。源引用包含检材 ID、卷／逻辑目录标识、库路径和节点、源表及 SQLite rowid；存在时同时记录 `localId`、`MsgSvrID`（含 4.x 别名）。这是原库的逻辑定位，不是磁盘物理区间。副本含明文，应与其他案件派生证据一样限制访问。

### 支持边界

| 入口 | 首期范围 |
| --- | --- |
| 账号与库 | `WeChat Files`、`xwechat_files`；`MicroMsg.db`、`MSG*.db` 及列明的 `contact.db`、`session.db`、`message_<编号>.db` 等命名。达到 50,000 节点、20 层或 256 候选时提示范围限制。 |
| 表布局 | 3.x 风格的 `Contact`／`Session`／`MSG`，以及 4.x 风格的 `contact`／`SessionTable`／`Msg_<会话 MD5>` 和已识别列名。4.x 数值发送者保留原值，不冒充联系人名称。分表超过 400 时按会话筛选。 |
| 数据库 | 独立数据库按页流式解密，不再受 256 MiB 限制；非空 WAL／回滚日志明确拒绝。SQLCipher 仅认证并处理标准 3／4 预设，不尝试破解密钥或厂商自定义参数。 |
| 内容与附件 | 明文列与明文相对路径；不解析厂商压缩／二进制消息字段，不解码加密图片或尝试宿主绝对路径。 |
| 不在范围 | 运行中 Windows 进程的内存密钥提取、真实微信所有版本／布局的兼容承诺、数据库旁车恢复及全盘在线采集。 |

## 启动与取消工作流

在「案件概览 → 自动工作流」选择模板及已登记检材或本案已导入的 WI 报告。启动后展开步骤抽屉，查看前置条件、依赖、终态原因和产物引用；可以在抽屉或任务中心取消。取消时停止向后启动步骤；已完成并发布的产物与引用保留。重开案件可在概览和任务中心查看历史；上次中断的步骤不会自动续跑。

- **检材快速初筛：**只读打开 → 系统／平台识别 → 原生文件索引 → 单文件 RAW／VHDX 源字节 SHA-256 → NTFS 时间线。平台未知可以继续建立索引；不适用的哈希或时间线明确反映在终态。
- **Windows 报告深度研判：**已导入原报告核验 → 现有锁定 W3 Worker → EX02 跨检材关联 → Markdown 调查草稿。W3 依赖具有对应能力的 Windows x64 Worker；无法运行则后续步骤跳过。可关联来源不足时保留关联产物并标为部分完成。
- **微信专项分析：**扫描 → 用可选密钥验证未知文件头候选 → 解析可用副本并统计 → 操作者给出的关键词命中入篮。没有密钥时继续解析明文，未处理的候选不会算作整体成功；不提供关键词则不自动挑选线索。自动入篮每库最多 50 条、每次最多 100 条；超限标为部分完成。

流水及产物位于工作区 `workflows/<caseId>/`。原生案件仍管理其索引和时间线；运行记录仅引用已发布的原生或派生产物。

## 构建与复跑

独立 helper 按固定 LovelyCarve 中 `sqlite-core` 的 SQLCipher 3／4 格式，使用 RustCrypto 逐页认证与解密。主应用通过只读工作副本调用 helper；不把密钥发送到共享 JSONL 会话。

```sh
cargo build --locked --release \
  --manifest-path packages/adapters/native/wechat-copy/Cargo.toml \
  --target-dir .work/wechat-copy
pnpm test:wechat:copy
pnpm check
python3 scripts/upstream_patches.py
DISPLAY=:0 WAYLAND_DISPLAY=wayland-0 XDG_RUNTIME_DIR=/mnt/wslg/runtime-dir \
  node --import tsx scripts/smoke-wechat-workflow-desktop.ts
```

桌面构建将本机 helper 复制到 `dist/native/`；也可通过 `MAILUO_WECHAT_COPY_BUILD` 指定已构建文件。未安装 helper 时仍可读明文副本，解密会明确报错。冒烟还需要 Python 3、`cryptography`、支持 reserve bytes 的 `libsqlite3`、Linux `mke2fs` 及固定 LovelyCarve CLI（可经 `MAILUO_LC_CLI` 指定）。夹具只有虚构账号和聊天。

## 验收记录 · 2026-11-30

[WSLg Electron 45.0.0 回执](../../.work/wechat-desktop-DXgouh/receipt.json) · [深色微信面板](../../.work/wechat-desktop-DXgouh/wechat-dark.png) · [浅色工作流抽屉](../../.work/wechat-desktop-DXgouh/workflow-light.png)

| 场景 | 验收结果 |
| --- | --- |
| 微信：文件夹、原生 ext4 镜像 | 合成账号识别；错误 raw key 拒绝，正确 raw key 解密并从独立 SQLite 回读；校验分页、关键词／时间窗／发送者、宽整数、原表和行定位、附件预览、调查篮回跳以及 CSV／JSON。明文、密文及镜像原件的 SHA-256 前后一致。独立 helper 另通过固定上游的 SQLCipher 3／4 合成口令夹具。 |
| 微信工作流 | 成功和运行中取消均通过；取消时扫描步骤确认停止，剩余步骤未执行；重开应用后两条运行可见，记录无密钥。 |
| 快速初筛 | 合成 NTFS 正常打开并生成索引、实际源文件 SHA-256 与时间线；无可确认的原系统／平台，整体忠实标为部分完成。 |
| Windows 报告工作流 | Linux 成功核验已导入原报告；W3 明确返回需要 Windows x64，关联和草稿均跳过。真实锁定 W3 Worker、后续关联／草稿的 Windows x64 桌面闭环待验。 |
| 显示与回归 | 680 px 深浅双主题，两个面板均无横向溢出，零页面异常；`pnpm check` 625 项通过／19 项跳过，固定上游补丁校验通过。Windows x64 微信及桌面工作流待复验。 |
