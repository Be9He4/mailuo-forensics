# LovelyCarve 独立 CLI 核查（0.10.0）

在仓库根运行：

```sh
node --import tsx scripts/verify-lc-native-cli.ts
```

使用固定 Linux x64 Debug CLI `third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli`（1.2.0）和仓库的 ONNX Runtime 1.24.2。若本地缺运行库，先用 `python3 scripts/bootstrap_ort.py` 恢复锁定依赖。脚本不接收检材路径、不读用户配置，也不替换 CLI。它新建权限受限的 `.work/lc-native-cli-*/`，将只读合成检材与案件、会话登记簿、HOME/XDG 和临时目录分开；常驻服务用本机回环连接。结束时对照源文件的原字节和修改时间，关闭命名会话并清除夹具，保留含逐命令实测范围和退出码的 `result.json`。

## 27 条命令的实测范围

2026-11-30：[Linux 运行回执](../../.work/lc-native-cli-QdGdei/result.json)。26 条直接执行并通过所列断言；`sessions serve` 由 `sessions open` 拉起，单列间接实测。这里是独立 CLI 的 Linux 口径，不计入桌面 153 项；本轮未重跑 Windows CLI。

| ID | 命令 | 核查状态 | 实测范围 |
| --- | --- | --- | --- |
| LC-NATIVE-001 | `schema` | Linux 限定实测通过 | 181 个唯一条目，含 27 个独立命令；核对 files read 请求与字节输出，未知命令拒绝 |
| LC-NATIVE-002 | `complete` | Linux 限定实测通过 | 四种 shell 的补全脚本生成及 re 候选；未安装或执行 profile |
| LC-NATIVE-003 | `tools` | Linux 限定实测通过 | 181 个 MCP 定义与 schema 目录对照；核对必填、互选、类型及枚举；未接入 MCP 宿主 |
| LC-NATIVE-004 | `session` | Linux 限定实测通过 | 真实 JSONL 帧 ID、非法命令及后续命令可用、EOF 与退出码 |
| LC-NATIVE-005 | `shell` | Linux 限定实测通过 | 独立 shell 的非 TTY pwd/exit 与 JSONL 初始目录一致；交互编辑未测 |
| LC-NATIVE-006 | `cli search` | Linux 限定实测通过 | 文件读取入口首位、候选来自固定目录、无匹配为空 |
| LC-NATIVE-007 | `docs search` | Linux 限定实测通过 | 章节命中关联目录页面，无匹配为空 |
| LC-NATIVE-008 | `docs list` | Linux 限定实测通过 | 内置页面路径唯一，含 CLI 手册 |
| LC-NATIVE-009 | `docs get` | Linux 限定实测通过 | Markdown 整页与命中章节对照、未知页面拒绝 |
| LC-NATIVE-010 | `sessions open` | Linux 限定实测通过 | 真实后台会话、非法名称拒绝、重复打开复用 PID |
| LC-NATIVE-011 | `sessions attach` | Linux 限定实测通过 | 非 TTY 接入并读到常驻目录；退出接入不关闭服务 |
| LC-NATIVE-012 | `sessions get` | Linux 限定实测通过 | 命名会话状态与实际检材及当前目录一致，缺失会话拒绝 |
| LC-NATIVE-013 | `sessions list` | Linux 限定实测通过 | 隔离登记簿从空到单会话，并与 get 回包一致 |
| LC-NATIVE-014 | `sessions close` | Linux 限定实测通过 | 关闭后会话从登记簿消失，再查询拒绝 |
| LC-NATIVE-015 | `sessions serve` | Linux 间接实测 | 由 sessions open 间接执行并覆盖服务生命周期；未直接启动前台 serve |
| LC-NATIVE-016 | `context use` | Linux 限定实测通过 | 路径加载只读目录；用已加载 ID 切换而不重复登记 |
| LC-NATIVE-017 | `context get` | Linux 限定实测通过 | 跨独立进程读取相同案件、检材及目录节点 |
| LC-NATIVE-018 | `context set` | Linux 限定实测通过 | 进入镜像内子目录；错误路径不改变上下文 |
| LC-NATIVE-019 | `timezones get` | Linux 限定实测通过 | 无检材配置时 UTC 回退及原因；会话覆盖和清除后回读 |
| LC-NATIVE-020 | `timezones set` | Linux 限定实测通过 | +05:45 改显示且保持时间点和小数精度；非法偏移不生效，auto 清除 |
| LC-NATIVE-021 | `files tree list` | Linux 限定实测通过 | 真实目录路径和节点与合成树、files get 对照；单节点上限明确截断 |
| LC-NATIVE-022 | `files get` | Linux 限定实测通过 | 相对路径解析、父节点及字节数与目录树对照；缺失文件拒绝 |
| LC-NATIVE-023 | `files read` | Linux 限定实测通过 | 非 JSON 标准输出按偏移与合成源字节逐字节对照；缺失文件拒绝 |
| LC-NATIVE-024 | `files search` | Linux 限定实测通过 | 子树限定、已知字节命中与偏移、空结果、案件持久化；无案件拒绝 |
| LC-NATIVE-025 | `files strings list` | Linux 限定实测通过 | ASCII 内容、源字节偏移、范围扫描与截断；缺失文件拒绝 |
| LC-NATIVE-026 | `system get` | Linux 限定实测通过 | Linux、目录数量、JSONL 与常驻协议版本；与 JSONL 回包一致 |
| LC-NATIVE-027 | `tasks wait` | Linux 限定实测通过 | 等待自动索引后核对同检材卷的成功发布；wait 自身不返回任务结果 |

## 终端交互与桌面路径

| 命令 | 使用前提与等价范围 | 从桌面验收排除的部分 |
| --- | --- | --- |
| `shell` | 交互使用需要 TTY；本轮用管道输入 `pwd`／`exit`，并以 `session` 的 `context get` 对照初始目录。 | 桌面不运行终端壳，适配器直接发 JSONL。TTY 提示、历史、编辑和中断键未测。 |
| `complete` | 实际生成 Bash、Zsh、Fish、PowerShell 脚本并查询候选；在各 shell 使用时须加载对应脚本。 | 不安装补全、不改 shell 配置；桌面由自己的控件选择操作，不依赖补全。各 shell 加载后的按键行为未测。 |
| `sessions attach` | 需要同一隔离登记簿中已运行的命名会话。管道中 `pwd` 读到现有目录，`exit` 只结束接入。 | 桌面不接入常驻终端，直接持有自己的 JSONL 子进程；TTY 编辑和自动提示未测。 |
| `sessions serve` | 后台命令由 `sessions open` 启动；通过本次会话 PID 的参数验证实际运行 `sessions serve`，再通过 get/list/close 验证生命周期。 | 桌面不直接启动该服务；手动前台启动、中断与异常退出未测。 |

`files search` 需要已开案件且目录所在卷已索引；实测的是原生路径／子树关键词和案件结果，不将它与桌面异步全局搜索互换。正则、多编码和大规模分页未测。时区本轮验证会话层，持久层与夏令时见 LC20 专项。任务等待后另查索引结果，不以 `tasks wait` 的零退出码判定任务成功；未覆盖长任务阻塞、取消或插件失败。工具 schema 仅验证输出定义，不连接 MCP 宿主。
