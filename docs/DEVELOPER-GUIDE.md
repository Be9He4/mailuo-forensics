# 脉络智证开发与扩展手册

## 启动可复现的开发环境

使用 Node.js 24+、pnpm 11.25.0、Python 3.11+ 和 Git。从仓库根目录运行：

```sh
pnpm install --frozen-lockfile
python3 scripts/bootstrap_upstream.py
pnpm doctor
pnpm dev
```

Windows 上若命令名为 `python`，将直接调用的 `python3` 替换为 `python`。引擎按[原生构建配方](BUILD-NATIVE.md)单独准备；`pnpm build` 只构建工作台及已配置的运行附件。使用隔离的 `MAILUO_DATA_ROOT` 和只读合成检材；无图形环境可用 `pnpm dev:web` 验证同一应用服务，网页桥接不替代生产 Electron 验收。

## 一条用例跨五层，不跨写入边界

| 调用层 | 放置与职责 |
| --- | --- |
| renderer | `apps/desktop/src`：Vue 入口、状态及错误；只经 bridge 访问应用，不引入 Node、SQLite、引擎或 server |
| bridge | `apps/desktop/src/lib/bridge.ts` 和 `apps/desktop/electron`：版本化请求、preload 白名单、发起窗口核验和受限选择器 |
| application | `packages/application`：用例路由、契约校验、案件与权限上下文、事务和任务编排 |
| port | `packages/domain` 和 `packages/modules`：数据语义与业务规则；通过注入的端口获取存储、文件和进程 I/O |
| adapter | `packages/adapters`：SQLite、受控导出、LovelyCarve JSONL v3、WI Worker 等 I/O；保留可区分的原生错误 |

**新增业务用例**：定义真实入口、来源和失败状态；在 `packages/contracts` 加输入、输出和错误的传输校验，把业务留在模块，I/O 经端口注入。由 application 装配，只向 preload 开放最小操作。偏移、计数、大小和高精度时间键超出 JS 安全整数时用十进制字符串；分开源时间、采集时间和显示时间。保留缺失、未知、空值、截断及失败的区别，旧调用的默认值和语义保持不变。

例如新增只读探针：固定案件、检材 ID、卷及视图代次 → 在当前会话有界读取 → 返回结果、来源与截断状态 → 切换视图时丢弃迟到回包。配套检查已知字节、越界拒绝及换案后状态。导出另走路径边界、禁止覆盖、发布及失败清理。用旧版数据库验证迁移和备份；持久任务历史记录实际状态，不作为自动重放队列。详见[当前架构](ARCHITECTURE.md)。

## 原生改动先冻结来源，再锁补丁

1. 先读根 [AGENTS.md](../AGENTS.md)、[计划](PLAN.md)及各上游自己的约定。以 [baseline.lock.json](../baseline.lock.json) 的两个提交和 LovelyCarve 插件 gitlink 为准，不升级上游 `main`。
2. 按上游配方验证最小改动及兼容性。在 `third-party/patches/` 增补顺序补丁，登记来源、补丁路径、原始字节 SHA-256，以及每份受影响文件在该阶段统一 LF 后的 `sha256Lf`。重叠文件保留各阶段摘要。对照候选放在 `third-party/candidate-patches/`，不作为生产默认。
3. 运行 `python3 scripts/upstream_patches.py` 核对固定提交、补丁及最终修改集合；运行 `python3 scripts/verify-patches.py` 从干净 CRLF Git blob 逐份重放并比对阶段摘要。再构建受影响的 CLI／Worker 和依赖；只登记实际构建且实测匹配的产物。
4. 用 `python3 scripts/plan-acceptance.py --write` 更新执行计划，复核映射和输入后修订策略版本及摘要。不要就地修改旧回执的目标摘要；支持的脚本用 `MAILUO_GATE_RECEIPT` 写入新路径。核对环境、样本、产物和负例再登记。更新 [STATUS.md](STATUS.md) 和矩阵，保留[第三方署名](../THIRD_PARTY_NOTICES.md)。

## 扩展插件：LPP v2

使用固定上游的 [LPP v2 协议](../third-party/LovelyCarve/docs/PLUGIN_PROTOCOL.md)和[插件源码仓](../third-party/LovelyCarve/plugins/README.md)。插件是 C ABI v1 动态库，由独立 `lc-plugin-host` 承载；声明 `protocol = 2`、稳定插件／分析器 ID，选 system、evidence 或 files 作用域。构建时生成匹配的 `schema.json`，与 `plugin.toml`、目标平台库、语言包一起打成 `.lcpkg`（根或唯一顶层目录）。经宿主只读视图和文件句柄读取原件，按声明把结果类型、来源和运行 ID 写入原生 `records.db`。按需申请权限；联网声明不是防火墙，部署只接受可信插件。

在「检材分析 → 分析与插件」用合成样本验证安装、派生原生案件、任务及结果／审计回读。对照固定 CLI 和独立预期，覆盖 schema 失配、崩溃、限额、取消、重开与卸载；卸载不删除已发布结果。LPP v1 不加载，旧结果只读。宿主和库要在每个分发目标实际执行。

## 按影响选择验证层

| 改动 | 检测 |
| --- | --- |
| 契约、模块和构建 | `pnpm check`：边界、类型、Vitest、生产构建；协议替身仅在 `tests/` |
| 固定原生入口 | 既定原生构建和单测、同输入差分、独立字节／时间／哈希断言；`pnpm test:native` 与 `pnpm test:native-app` 是合成真实链路 |
| 桌面或生命周期 | `pnpm test:desktop` 加专项，以独立数据根和生产 preload／IPC 验证错误、关闭、输出、中断及重启 |
| 台账与交付 | `pnpm test:acceptance`、`pnpm acceptance:check`、`python3 scripts/verify-release-readiness.py`；放行以 `pnpm acceptance:release` 和[外部发布条件](PARITY-REPORT.md)为准 |

同源差分用于验证适配未损失语义，关键读取还需独立参照。发布预检可用 `--build-dir` 指向按 `dist/` 布局暂存的桌面产物；签名、依赖分发、干净机器、权限及稳定性须在实际目标环境另验。
