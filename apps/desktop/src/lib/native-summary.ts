export const moduleSummaries: Readonly<Record<string, string>> = {
  cases: '提供案件列表、创建与删除的 IPC 接口。',
  image: '加载 RAW／DD／IMG、E01／EWF、VMDK、QCOW2、VDI 与 VHD／VHDX 镜像。',
  os_detect: '识别 Windows、Linux、macOS、ESXi、MikroTik、OpenWrt 与钉钉。',
  files: '列出分区，按需读取 Ext4、NTFS、Btrfs、FAT 与 CDFS 的目录树。',
  search: '对已加载镜像扫描 ASCII 模式，支持类似正则表达式的备选项。',
  carve: '后台按文件签名扫描、分页查看发现，并通过 DFXML 记录恢复结果。',
  report: '上游报告渲染器尚未接入。',
};

export const iosAuditSummaries: Readonly<Record<string, string>> = {
  'IOS-BACKUP-ENCRYPTED': '备份清单标为加密。设备口令状态与数据覆盖范围见原始发现。',
  'IOS-BACKUP-UNENCRYPTED':
    '备份清单标为未加密；不包含加密备份可保留的钥匙串、健康数据和 Safari 历史。',
  'IOS-BACKUP-BLOB-MISSING': '清单登记了文件，但对应的内容数据块缺失。',
  'IOS-BACKUP-BLOB-ORPHAN': '存在内容数据块，但备份清单未引用它。',
  'IOS-BACKUP-FILEID-MISMATCH': '清单中的文件 ID 与按域和相对路径重新计算的值不一致。',
  'IOS-BACKUP-DOMAIN-ABSENT': '备份未包含预期数据域；备份本身无法说明缺失原因。',
  'IOS-BACKUP-NOT-FINISHED': '状态清单未标记备份完成，可能在备份过程中中断。',
  'IOS-BACKUP-NO-FILE-ROWS': '备份清单没有文件记录。',
  'IOS-BACKUP-ENCRYPTION-STATE-CONTRADICTION': '备份清单的加密标志与实际清单数据库的状态不一致。',
};
