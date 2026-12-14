# 第三方来源与许可

## LovelyCarve

- 来源 https://github.com/LovelyTeams/LovelyCarve
- 提交 cf727b2bb09002e2513762cf3989cd3bccf0d8f8
- 许可 AGPL-3.0-only
- 原作者及贡献者署名保留于原仓库 LICENSE、THIRD_PARTY_NOTICES.md 与 vendor 说明。
- 插件子模块提交 fd742cdede791f8ec3f76e40bcd15a90ab7f6020。
- 本应用通过 CLI 协议进行接入；固定提交另附 `third-party/patches/lovelycarve-folder-boundary.patch`。修改清单为 `folder_image.rs`、`folder_image/ios.rs`、`folder_image/ios_tests.rs`、`image.rs`、`image/metadata.rs`、`vendor/ios-backup/core/src/backup/stream.rs` 及该 vendor 的 `UPSTREAM.md`。内容包括 Host 与 iOS blob 的同一句柄边界核验、实际根身份、ImageInfo 的可选 sourceIdentity 和定向测试。根路径在对象创建时固定，Windows 根句柄保持至会话释放。补丁及七份修改文件哈希记录于 baseline.lock.json，未升级上游提交。iOS vendor 的 Apache-2.0 许可和原作者来源保留于其目录。

0.2.0 另附独立 `third-party/patches/lovelycarve-file-jobs.patch`，新增 CLI 单文件后台任务，修改 CLI 目录／分发及现有 TaskManager 的可选文件结果／阶段。复用上游 FsSession、MultiHasher 和 write_new；原 files hash/export 保持兼容。原始提交不变，两个补丁、共 14 份文件的哈希见 baseline.lock.json。本地 1 条新命令与原始 174 条单列。NTFS 验证使用该固定源码的合成 testfs1 及其生成脚本描述的独立预期字节，未执行挂载生成脚本，未宣称其为自主解析器或真实案件样本。

0.3.0 新增独立 lovelycarve-search-jobs.patch，复用上游搜索引擎、TaskManager 和 search.db，仅增加异步启动及无需打开源的记录读取适配。三个补丁共 16 个最终文件；重叠文件的各阶段与最终哈希分别保留，未升级固定提交或依赖。原始 174 条 CLI 与本地 3 条扩展单列。

## LovelyWinInspect


- 来源 https://github.com/LovelyTeams/LovelyWinInspect
- 提交 525087c48a96967705936ed2de3c736385e69931
- 许可 AGPL-3.0-only
- 原作者及贡献者署名保留于原仓库。
- 应用通过固定采集器进行 Windows 采集和报告导入。独立事件诊断与离线 EVTX 候选沿用原提交及许可，补丁按应用顺序保留在 `third-party/candidate-patches/`。

## 独立现场采集端

- 保留 LovelyWinInspect 原作者及贡献者署名和许可证（随包 `LICENSE.LovelyWinInspect`）；Worker 二进制遵循基线的固定提交和产物锁。
- 独立引导程序使用 Go 标准库和运行时，不引入 Go 第三方模块。Go Authors 的许可见随包 `LICENSE.Go`，专利条款见 `PATENTS.Go`（工具链含此文件时）。

## 应用依赖

Windows x64 标准便携试用版的 LovelyCarve CLI 静态链接 OpenSSL 3.6.3（Cargo 锁定的 `openssl-src`），随包附 OpenSSL 许可。随 CLI 分发的 `dokan2.dll` 从锁定的 `dokan-sys 0.3.1+dokan206` 所含 Dokany 源码构建，随包保留 Dokany 的 LGPL 与 MIT 许可。

Noto Sans CJK SC 字体由 Noto 项目提供，采用 SIL Open Font License 1.1。来源 https://github.com/notofonts/noto-cjk ，完整许可证位于 `apps/desktop/src/assets/fonts/OFL.txt`。界面优先使用系统字体，缺字时与 PDF 预览共用 Noto Sans SC 的本地 WOFF2 分片（file-viewer/vendor/pdf/fonts/，同目录附 OFL-1.1.txt）。完整预览另保留旧版 PPT 引擎所需的字体。

Vue、Pinia、Electron、Vite、TypeScript、Zod、Lucide 等依赖按各自许可证使用。精确版本及间接依赖由 pnpm-lock.yaml 固定；后续分发安装包时应生成完整依赖许可及运行库清单。

源码目录与代码生成结果用于可追溯开发，不意味着已完成全部格式兼容验证。任何分发必须保留适用的许可、署名和对应源码材料。

0.3.1 追加 lovelycarve-checked-open.patch：目录根发布前核验及派生索引指纹修复。前三补丁不变；四补丁共 19 份最终文件，固定提交、依赖及原许可不变。本地 CLI 另加 searches sources open，实际 178 条。

0.3.2 追加 lovelycarve-search-repairs.patch：传递目录条目截断状态，更新派生索引指纹及目录分页。前四补丁、固定提交、依赖、原许可和署名保持不变；CLI 仍为原始 174 条加 4 条本地扩展。

0.4.0 追加 lovelycarve-ios-unlock-jobs.patch，复用固定 iOS 解密器，增加异步 CLI 启动、稳定子视图构造、结果发布及不完整投影标记。前五补丁字节及全部固定提交、依赖、许可和署名不变。六补丁共 23 份最终文件；原始 CLI 174 条与 5 条本地扩展分列。

## 微信数据库副本工具

`mailuo-wechat-copy`（AGPL-3.0-only）逐页解密逻辑改编自 SecurityRonin 的 sqlite-core（Apache-2.0）；随包保留 `wechat-copy-sqlite-core-LICENSE`。密码学实现来自 RustCrypto 的 aes、cbc、cipher、hmac、pbkdf2、sha1、sha2 和 zeroize 等 crate。直接及传递依赖的版本、作者和许可原文见 [helper 署名](packages/adapters/native/wechat-copy/NOTICE.md)，构建与便携包均以 `wechat-copy-NOTICE.md` 分发。
