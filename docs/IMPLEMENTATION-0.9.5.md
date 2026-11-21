# 0.9.5 最终取消边界修复

2026-10-30。按最初交付完成标准重新复核，发现最终 `progress('3','3')` 回调触发取消后，原适配器没有再次检查信号，会返回complete并保留manifest.json。此问题位于自有交付模块，属于“取消不显示成功、不留下成功清单”的本轮约定范围。

将原首文件取消用例扩为1／2／3三个进度节点。修复前2个通过、最终节点1个失败，明确收到complete；修复仅在最终进度回调后、成功返回前新增一次signal.throwIfAborted，复用原catch撤除最终清单和写入incomplete.json。修复后3个节点全部通过。红／绿日志分别为artifacts/delivery-final-cancel-red.log和delivery-final-cancel-green.log，均为自有合成资料。

`pnpm check`：23文件／147测试通过／1平台跳过，边界、类型、生产构建通过。真实CLI22合成记录、29旧私有／30EVTX记录强审计、生产Electron合成和私有预览／导出回归通过；原报告错误／缺口和附件关联保持。无新采集、提权、处置或原生重建；schema v7、基线、锁、补丁和固定原生产物不变。

本轮同时重新逐项核对约定交付与全项目门槛，见ACCEPTANCE-SCOPE-AUDIT-0.9.5.md。用户对“直到验收”的结束范围尚待澄清，目标保持active，不宣称完整P0／P1通过，也不将原计划允许保留的缺口静默改成已验收。
