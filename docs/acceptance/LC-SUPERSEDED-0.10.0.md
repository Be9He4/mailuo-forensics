# P0-02 替代入口与索引取消复核

2026-11-09。固定 CLI 的七个替代映射逐项核对。实测均使用本轮新建合成目录、FAT12镜像或固定NTFS样本副本，源SHA逐项核对。旧接口行为依据固定源码，替代CLI行为依据真实调用。

| 旧入口 | 替代CLI | 本轮验证与差异 |
| --- | --- | --- |
| `fs_children` | `files list` | 两页拼接与已知目录一致，坏游标拒绝。旧入口返回子节点数组，CLI返回分页对象 |
| `fs_read` | `files read` | 小文件默认整读逐字节一致，会话17MiB请求被上限拒绝。旧IPC返回原始字节，会话返回十六进制。本轮验证会话读取，独立命令stdout流式路径另验 |
| `fs_read_range` | `files read` | 指定范围、EOF和越界通过。超大请求长度在CLI按剩余字节裁剪，旧IPC先核对请求长度与u64加法 |
| LC-050 · `fs_read_large` | `files read` | E6-B：`files.preview` 以 u64 偏移、≤64 KiB 分段读；检视器「字节与字符串 → 范围读取」可按偏移跳转和读下一段。固定 Linux CLI 差分验证 >4 GiB 偏移、跨 EOF 返回剩余字节、恰好 EOF 返回零字节以及 EWF 坏区拒绝；相对已知文件大小的异常短读返回 `SHORT_READ`。 |
| `fs_preview` | `files read` | CLI可按指定长度返回2MiB以上的前缀。旧IPC限2MiB，应用常规预览的长度约束也单独保留 |
| `fs_usn_journal` | `files usn-journal records list` | NTFS空日志、坏游标和非NTFS拒绝通过。旧数组与分页排序存在区别。含有效USN记录及跨页完整性仍需样本 |
| `carve_latest_scan` | `carve scans list` | 两个合成镜像各自的历史隔离通过，空列表和同镜像两次扫描按新到旧返回。旧接口返回可选单条，CLI返回数组。同毫秒排序差异保留 |

索引等待修复通过三个定向用例。后台自动任务取消后，应用重新检查发布状态，按需要启动显式构建，再核验完整索引。搜索调用方取消和显式构建取消保留取消语义。

在5,001个合成条目的目录上，通过真实CLI取消一个正在执行的自动索引。适配层收到原生 `cancel`，显式构建一次并成功定位唯一已知命中。该受控复现验证了修复分支。上一轮自然发生的一次取消仍缺具体触发证据。

真实搜索回归覆盖2GiB长任务、立即取消、运行中取消、历史和源变化。生产Electron搜索、定位、哈希、导出与重启历史通过。自有181项测试通过、1项跳过，23项登记测试通过。三个固定原生产物及两份旧归档SHA复核一致。

运行 `node --import tsx scripts/verify-lc-superseded.ts` 复核七个替代入口，运行 `node --import tsx scripts/verify-search-index-cancel.ts` 验证真实取消恢复。回执分别在 `artifacts/p0-02-lc-superseded.json` 和 `artifacts/p0-02-lc-automatic-index-cancel.json`。要求版本6登记四个已验证场景，P0-02其余定义、入口及格式环境仍待验收。总表1／22项通过，发布检查返回2。[验收总表](REPORT.md)

## E6-B：LC-050 替代边界

固定 `cf727b2b` 的 [命令目录](../../third-party/LovelyCarve/src-tauri/src/cli/commands.toml) 将 `fs_read_large` 登为 `superseded → files read`。原符号位于 [filesystem_preview.rs](../../third-party/LovelyCarve/src-tauri/src/commands/preview/filesystem_preview.rs)：它是带任务 ID 的 **≤16 MiB 整文件内存读取**，以 1 MiB 流式分片、支持协作取消，不接收偏移或长度。工作台不传不设边界的整文件 JSONL，也不模拟旧 IPC 的任务 ID／进度。它提供可指定位置的有界范围读取和显式分段；需要连续读取整文件时，走现有「原类型」的可取消核验副本／Range 流或原生流式导出。原类型、范围读取、原生临时文件是三个独立入口。

`files.preview` 输入为当前会话已枚举的普通文件节点、十进制字符串偏移及 1～65,536 字节；回执保留偏移、文件长度、实际读长、十六进制与原生数据。跨 EOF 裁剪，超过 EOF 保留 CLI 错误；坏区补零拒绝发布。复跑：`node --import tsx scripts/verify-lc-media-optional-e6b.ts`；超 JS 安全整数、异常短读及不合法参数另由 Vitest 验证。
