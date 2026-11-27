// Each row is a desktop entry point. The platform scope follows the matching ledger in STATUS.md.
type Verification = 'both' | 'linux' | 'limited';
type Group = readonly [Verification, string, readonly number[]];

const groups = [
  ['both', '检材分析 → 打开原生检材 / 释放会话 / 文件列表及范围预览', [3, 6, 24, 25, 48, 49, 53]],
  ['both', '检材分析 → 检材搜索（原生索引、文件名与内容搜索）', [27, 28, 33, 34, 151]],
  ['both', '检材分析 → 打开 NTFS 时间线 / USN 日志（Windows 试用回执）', [38, 39, 42, 44, 75, 76]],
  ['both', '检材分析 → 打开文件恢复（Windows 试用回执）', [12, 13, 14, 20, 21, 22, 23]],
  ['both', '检材分析 → 文件检视器 → 结构化预览', [79, 80, 81, 82, 83]],
  ['both', '检材分析 → 文件检视器 → 导出文件（原生文件任务）', [56]],

  ['linux', '检材分析 → 坏区与镜像导出', [5, 8]],
  ['linux', '检材搜索 → 原生搜索历史与 CSV', [35, 36, 37]],
  ['linux', '检材分析 → 打开文件恢复 → 扫描历史', [15, 16, 17, 18, 19]],
  ['linux', '检材分析 → 递归平铺', [26, 30, 31, 32, 45, 46]],
  ['linux', '检材分析 → NTFS 时间线 → 统计与范围', [40, 41, 43]],
  ['linux', '检材分析 → 文件检视器 → 类型识别', [64]],
  ['linux', '检材分析 → 导出 mactime', [58]],
  ['linux', '检材分析 → 文件检视器 → 数据流', [59, 60, 61]],
  ['linux', '检材分析 → 目录统计', [62]],
  ['linux', '检材分析 → ext4 日志', [77, 78]],
  ['linux', '检材分析 → 文件检视器 → 结构化', [84, 85, 86, 87, 89]],
  ['linux', '检材分析 → 文件检视器 → 多算法哈希', [63, 67]],
  ['linux', '检材分析 → 文件检视器 → 保存类型', [70]],
  ['linux', '检材分析 → 案件事实与标签 → 文件哈希／文件类型', [65, 66, 68, 69]],
  ['linux', '检材分析 → 案件事实与标签 / 文件检视器 → 原生标签', [71, 72, 73, 74]],
  ['linux', '检材分析 → 案件事实与标签 → 原生案件选项', [147, 148]],
  ['linux', '检材分析 → 检材与索引 → 检材概览', [4, 110, 131]],
  ['linux', '检材分析 → 检材与索引 → 卷索引', [29, 153]],
  ['linux', '检材分析 → 检材与索引 → Docker 与 iOS', [47, 104]],
  ['linux', '文件检视器 → 字节与字符串 → 范围读取（files read 替代 fs_read_large）', [50]],
  ['linux', '检材分析 → 文件检视器 → 预览 → 媒体与识别 → 原生媒体临时文件', [51, 52]],
  ['linux', '检材分析 → 文件检视器 → 智能文本／内容探针', [54, 55]],
  ['linux', '能力矩阵与引擎状态 → 引擎功能模块', [135]],
  ['linux', '案件概览 → 原生会话检材与原生案件台账', [7, 142, 143, 146, 149]],
  ['linux', '能力矩阵与引擎状态 → 受控工作区路径 → 查询', [136]],
  ['linux', '检材分析 → 派生镜像', [9, 10, 101, 102, 105, 106, 107, 108, 109]],
  ['linux', '检材分析 → 分析与插件 → 系统识别', [113, 114, 124]],
  [
    'linux',
    '检材分析 → 分析与插件 → 插件与任务',
    [115, 116, 117, 118, 123, 125, 126, 127, 128, 129, 130, 133, 134],
  ],
  ['linux', '检材分析 → 分析与插件 → 分析结果', [119, 120, 121, 122]],

  ['limited', '检材分析 → 检材搜索 → BCP目录与记录', [1, 2]],
  [
    'limited',
    '文件检视器 → 预览 → 媒体与识别 → 二维码识别（轻量错误已验；待 OpenCV contrib）',
    [111],
  ],
  ['limited', '文件检视器 → 预览 → 媒体与识别 → OCR（轻量错误已验；CPU 构建缺离线依赖）', [112]],
  ['limited', '检材分析 → 文件检视器 → CSV／TSV', [88]],
  ['limited', '检材分析 → 目录菜单 → 导出当前目录（应用递归、有界原生读取）', [57]],
  ['limited', '检材分析 → 分区的 BitLocker 解锁（原生后台任务）', [98, 99, 100]],
  ['limited', '检材分析 → iOS 解锁（原生后台任务）', [103]],
  ['limited', '案件概览 → 原生案件检材台账 → 移除已加载检材登记', [150]],
  ['limited', '能力矩阵与引擎状态 → 受控工作区路径 → 定位（Linux 不启动文件管理器）', [137]],
  ['limited', '任务中心 → 取消正在运行的原生任务', [132]],
  ['limited', '案件概览 → 工作区案件会话 / 原生派生案件', [138, 139, 140, 141, 144, 145]],
  ['limited', '检材搜索 → 准备索引（核对索引发布）', [152]],
  ['limited', '检材分析 → 添加检材 → 物理磁盘枚举', [11]],
  ['limited', '检材分析 → 案件检材 → 只读挂载与共享', [90, 91, 92, 93, 94, 95, 96, 97]],
] as const satisfies readonly Group[];

export const capabilityEntries = groups.flatMap(([verification, entry, ids]) =>
  (ids as readonly number[]).map((id) => ({
    id: `LC-${String(id).padStart(3, '0')}`,
    verification,
    entry,
  })),
);

export const capabilityById = new Map(capabilityEntries.map((item) => [item.id, item]));
export const e6cCapabilities = new Set([
  'LC-011',
  ...Array.from({ length: 8 }, (_, i) => 'LC-0' + (90 + i)),
]);
export const e6cVerification =
  '已有端到端入口与受控契约／非提权边界验证；真实物理盘读取、Dokany 挂载与 SMB 共享需授权隔离 Windows 环境实测。';
export const capabilityLabels = {
  both: '双平台已验',
  linux: 'Linux 差分已验 · Windows 待复验',
  limited: '平台范围见验证回执',
} satisfies Record<Verification, string>;

export function recognitionFeatureLabel(enabled: boolean | null | undefined) {
  return enabled === true ? '已编译' : enabled === false ? '未启用' : '状态未知';
}
