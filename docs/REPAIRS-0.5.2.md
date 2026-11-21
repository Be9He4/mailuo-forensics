# 0.5.2 BitLocker 索引缓存最小修复

日期：2026-10-27。修复依据为 `artifacts/review-0.5.1-index-transition.json`，保留 0.5.1 历史交付及审核材料。

## 已确认问题

解锁任务可先于分区索引完成。此时早期目录返回 `empty-file.deleted=false`；索引就绪后原生重新枚举可得到 true，但界面未刷新，文件操作 context/result 仍复制早期节点，将 false 写入 SQLite。

## 修复

- BitlockerPanel 复用现有轮询，识别当前分区 pending → ready，发出内部 indexReady 事件；状态已更新后再处理下一次响应，因此同一次转换只触发一次。
- EvidenceBrowser 保留检材、分区、当前目录和目录历史，清空选择／预览，重置分页游标，从当前目录第一页加载。现有界面请求代次阻止旧结果覆盖；释放时组件卸载使旧通知失效。
- NativeEvidenceAdapter 的 BitLocker 文件上下文与文件任务入口共用 fileNode：通过现有 files get 获取最新原生节点与显示路径，更新对应缓存。普通来源继续使用原有缓存路径，目录导航缓存保留。查询错误直接传播；返回前核对会话代次，旧响应不能写入替代会话。
- 原生字段、deleted、时间和大小不改写；删除状态与可读性分开。历史记录不批量追改。

## 复现与回归

| 检查 | 结果与证据 |
| --- | --- |
| 真实 CLI 旧缓存复现 | `artifacts/bitlocker-0.5.2-index.json`；CBC-128、XTS-128、XTS-256 均先捕获 false，索引就绪后不再枚举即可哈希／导出并保存 true；应用关闭后核对 SQLite 6 条记录 |
| 查询失败与释放竞态单测 | `tests/bitlocker-metadata.test.ts`；新字段保留、查询失败拒绝旧缓存、查询期间释放拒绝回写、普通来源行为不变 |
| 当前界面就绪转换 | `artifacts/bitlocker-0.5.2-index-ui.json` 与截图；单次刷新、嵌套目录及历史保留、切换检材／分区／释放后旧响应不能刷新 |
| 全算法正常流程 | `artifacts/bitlocker-0.5.2-matrix.json`；独立 NTFS 字节、范围读取、删除展示、哈希导出、分区搜索及历史 |
| 实际 Windows Electron | `artifacts/bitlocker-0.5.2-matrix-desktop.json`；真实窗口、preload、IPC、SQLite、CLI，三算法正常流程，页面错误为空 |
| 自有检查 | `artifacts/check-0.5.2.log`；54 通过、1 跳过，类型／边界／构建通过 |
| 会话及常规取证回归 | `artifacts/regression-0.5.2-races.log`、`artifacts/regression-0.5.2-native-app.log` |
| 固定原生基线 | `artifacts/patch-0.5.2-verification.json`；七补丁、25 个最终文件阶段哈希及 CRLF 重放通过 |

早期窗口很短，单纯加快任务轮询在并行负载下可能错过窗口；没有捕获旧值的运行按失败处理。本轮测试夹具在真实原生解锁成功时立即取得目录响应，再原样延迟交给应用；不改变字节、节点或索引状态。受控 UI 测试的 pending 状态来自实际解锁结果，通过测试桥接回放；后续 ready 和刷新请求走真实应用及 CLI。该测试不冒充无干预 Electron 时序验收。

## 兼容与交付

版本 0.5.2；公共 API、schema v4、固定提交、七份原生补丁、CLI 和源指纹策略不变，无新增迁移，无重试框架。原生构建没有变动，记录现有 CLI／Dokan 哈希。交付为独立源码包和验证包，清单见 `artifacts/delivery-0.5.2.json`。

验收范围仍为自有合成 RAW／NTFS／512 字节扇区、恢复密码；不能据此宣称实际 Windows 发行卷、完整 4 KiB NTFS、容器或全部 P0／P1 已完成。
