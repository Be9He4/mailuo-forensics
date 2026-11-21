# 0.5.1 BitLocker AES-XTS 兼容验证

## 实施结果

现有恢复密码解锁入口已完成 AES-128-CBC、AES-XTS-128、AES-XTS-256 的合成 RAW／完整 NTFS／512 字节扇区验证。没有发现需要修改原生解密器或应用运行逻辑的算法差异；固定上游、七份补丁、180 条 CLI、公共操作和 schema v4 均保持不变。主应用版本及界面标识为 0.5.1。

独立 Python 生成器以 PyCryptodome 生成 CCM/CBC，以 cryptography 生成 XTS；XTS 的两个 AES 子密钥不同，数据单元编号使用物理扇区号，包括重定位启动扇区。新矩阵含三种算法的独立恢复密码及卷身份；原有默认 CBC 样本输出保持字节兼容。

生成器只读固定 testfs1，并在新的自有明文副本中清除 empty-file 的 MFT IN_USE 标志。清单保留基础明文哈希、修改后的完整明文哈希、记录偏移、方法代码、各分区密文哈希和文件预期哈希；不修改上游样本或工具。

## 验收路径

- 原生异步解锁三种算法后，使用已有原生导出命令读取完整合成镜像，将各卷完整 2 MiB NTFS 与独立明文逐字节比较；另核对非对齐范围及分区外字节。该命令仅作测试读者入口，主应用没有新增整卷导出功能。
- 生产应用验证三种算法的错误密码、取消、索引就绪、驻留／非驻留／删除文件读取、跨扇区预览、SHA-256 和核验导出。
- 三卷同时解锁时，分别验证名称／内容搜索和两条一页的游标分页；结果只含所选分区。第四个普通 FAT12 分区仍可搜索。
- 验证释放、重开、重启后重新锁定；离线内容历史保留，锁定时不能定位，重新解锁后来源身份和字节定位保持一致。
- Windows Electron 实际完成三种算法的解锁、删除标记、哈希导出和搜索定位；原有错误密码、切换检材、取消、重开／重启用例继续执行。

删除项核验以完整 MFT 索引就绪后的列表为准。该合成记录的目录索引仍保留条目，索引构建期间的实时目录枚举与完整 MFT 结果可能不同；本轮没有把该阶段当作完整删除项验收，也没有修改其行为。

## 运行入口

需要现有 pnpm 依赖，以及仅用于测试的 Python PyCryptodome 和 cryptography。

```powershell
pnpm check
pnpm test:bitlocker:matrix
pnpm test:bitlocker:matrix:desktop
pnpm test:bitlocker
pnpm test:bitlocker:races
pnpm test:native-app
pnpm test:ios
python scripts/verify-patches.py
```

单独生成样本：

```powershell
python scripts/synthetic-bitlocker.py <新的合成输出目录> --matrix
```

在 LovelyCarve 目录用固定工具链运行 `just test-bitlocker`。六算法 × 512／4096 字节的既有独立向量是读者级验证，不能替代完整 4 KiB NTFS 验收。外部 oracle 的环境变量未配置时，部分测试函数会直接返回；其 harness 的 ok 不计为真实外部镜像通过。

## 结果及边界

当前完整应用矩阵见 BITLOCKER-COMPATIBILITY.md。原始语料、工作副本、完整明文与导出结果分别记录来源和哈希；已知合成恢复密码没有出现在应用工作区。

Windows 实际发行卷、完整 4 KiB 扇区 NTFS、EWF／VHD 等封装容器、其他凭据、物理设备和挂载均不计为本轮验收。源指纹仍为既有元数据策略。审核见 REVIEW-0.5.1.md，交付清单为 artifacts/delivery-0.5.1.json。
