# P1-02 桥接验收

验收范围来自开发计划的模块边界和受控桥接要求。部署层的其他 Windows、干净机器及原生依赖继续由 P0-08 和 P1-12 验收。原生进程的启动路径由受信本地配置指定，协议握手核对兼容性。本轮真实用例使用哈希核对后的固定 CLI。

| 正式场景 | 通过条件及本轮证据 |
| --- | --- |
| `P1-02-MODULE-BOUNDARY` | 模块边界检查通过，生产构建未引用测试 peer。 |
| `P1-02-DESKTOP-CALLER` | 生产 Electron 启用上下文隔离及 sandbox，关闭 renderer Node。只暴露 5 个桥接方法，子框架无直接桥接。第二窗口和主窗口的其他构建文档分别被拒绝 5 个方法，未触发对话框。四个非法请求返回 `INVALID_REQUEST`，未创建案件。 |
| `P1-02-REAL-CLI` | 生产页面经 preload 和实际 IPC 探测固定 CLI 的 JSONL v3，登记合成目录，并独立核对 12 字节范围及检材归属。源文件和固定程序 SHA 一致。 |
| `P1-02-PROTOCOL-FAILURES` | 10 项测试覆盖分帧、错误后继续、超时、启动失败、错版本、伪造请求标识、出入站超限和异常退出。测试 peer 在测试目录内单独运行。 |

先用旧生产构建运行新用例，复现主窗口可从另一个构建文档调用 IPC。修复后只接受主窗口入口文档的主框架，重新加载合法页面后桥接仍可用。应用原生业务会话在首个命令之前验证协议，错版本终止该会话。

复现运行 `pnpm check`、`node --import tsx scripts/verify-bridge-desktop.ts` 和 `python scripts/verify-bridge-protocol.py`。生产桥接、固定 CLI 及协议测试分别绑定二进制、源码、样本和环境哈希。`python scripts/verify-delivery-gate.py` 对新构建复验交付摘要，27 项定向测试、生产 Electron 和独立 SQLite 核对通过。历史私有案件沿用原回执。
