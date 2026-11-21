# 0.5.3 公开完整 BitLocker 样本验收

日期：2026-10-27。用户选择公开完整样本优先，范围沿用现有 RAW／NTFS／48 位恢复密码入口。

1. 从 https://belkasoft.com/belkactf6/info 获取第二份官方材料，逐层解包并完整提取题解所指的 desktop.ini:vault.vhdx；记录原始与派生文件的 SHA-256、大小和来源。公共恢复密码来源：https://belkasoft.com/belkactf6-writeup 。
2. 项目隔离目录安装 libbde-python 20260916、libvhdi-python 20260901，记录 wheel 哈希，复用已有 pyewf／pytsk3／7-Zip 并记录版本。pyvhdi 将 VHDX 转 RAW，pybde 解密，pytsk3 建立独立文件内容和位置参照。材料不挂载、不改写。
3. 增加接收真实样本及独立参照的 CLI／应用及 Electron 验收入口；流式处理大文件，覆盖分区来源、解锁、浏览、预览、搜索定位、哈希导出、取消、释放重开和重启历史。
4. 比较引导区、跨扇区及深层数据；完整比较 Spending.xlsx 和其他普通文件。保留全卷元数据呈现差异，不以明文全卷哈希替代文件内容正确性判断。
5. 运行自有检查、三算法合成矩阵、索引转换与会话竞态、实际 Electron 流程，并设置真实 BDE_XTS_ORACLE 执行对应原生 oracle；不得将环境变量缺失的空执行计为通过。
6. 仅修复确认差异；公共 API／schema v4／指纹策略保持不变。原生有改动时追加独立补丁，保持固定提交和前七补丁，按原配方测试并重建。完成后复审并输出独立源码／验证包，保留旧交付。

完成门槛：主样本独立内容差分、真实 CLI／应用和 Windows Electron 全部通过。完整 4 KiB NTFS、VHDX 加密卷直接接入、其他凭据单列待验收。样本获取或独立参照失败时只报告已完成范围和阻塞，不标记整体完成。
