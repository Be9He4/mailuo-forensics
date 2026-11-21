# USN 日志读取窗口核验

2026-11-10。验证只读使用新工作目录内的合成 NTFS 镜像。TSK 独立核对 `$J` 的字节位置及内容。V3 稀疏样本包含 2 MiB 前导稀疏区，固定 CLI 能返回随后记录的 Unicode 名称、文件引用、USN、UTC 原时间和原因。先前驻留 V2 三条记录的分页也保持正确。

64 MiB 边界用两个镜像分开测试。恰好 64 MiB 的 `$J` 完整返回唯一记录。另一镜像在窗口内与窗口后各有一条记录，TSK 能从两个位置读出已知字节。固定 CLI 只返回窗口内记录，同时给出 `total=1`、`truncated=false` 和空游标，容易将未读范围误认为已读取。该缺陷登记为已复现。

隔离补丁将实际读取位置和逻辑流长度比较。超过窗口时返回 `truncated=true` 并省略未知总数，已读取记录仍可分页。原数组接口保留既有响应，时间线的无界遍历也保留原返回值。固定上游工作树和默认原生程序维持原身份。

隔离候选通过与固定CLI的实际差分，恰好达到上限、稀疏 V3 和驻留 V2 分页均与固定版的完整结果一致。验收登记绑定补丁 SHA、候选二进制 SHA、构建回执与实际文件差分回执。

候选树运行 `just test --lib filesystem_journal`，3 项原生定向单测通过，含 USN 截断状态和既有分页回归。链接器提示 OpenSSL 静态库缺少 PDB 调试符号。

固定版复现使用 `python scripts/verify-lc-usn-window.py`，隔离构建使用 `python scripts/build-lc-usn-candidate.py`。使用 `python scripts/verify-lc-usn-window.py --candidate` 对同一批样本运行两份程序并核对回执哈希。候选范围为当前 Windows CLI 的窗口状态传播，真实大型日志与桌面接入仍待验收。
