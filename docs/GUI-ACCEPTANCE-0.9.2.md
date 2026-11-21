# 0.9.2 原生GUI基础验收

日期2026-10-29，当前Windows普通权限。结论：两个原生GUI的本轮基础操作通过；不计为原生GUI全部功能、发布包或其他Windows验收。

## LovelyWinInspect

使用固定采集器的逐字节副本，专属APPDATA位于私有工作目录，auto_scan=false、auto_check_update=false、lookback_days=1。GPU探测退出0并报告图形能力可用；进程Hidden启动没有可见窗口，结束该自有实例后以可见窗口进行交互验收。没有触发自动扫描、快速排查、提权、处置或图形失败采集回退。

实际总览→安全基线→文件管理导航通过；在专属工作目录创建32字节UTF-8中英文样本文本，通过路径输入打开，文本预览与样本一致。样本SHA为49626504a11e25761902aa35eb626abcd233d8a4f5bfbace9b6381fa85602731。原生窗口正常关闭。含工作树路径的截图只在私有目录保存，未进入公共验证包。

## LovelyCarve

最初前端构建缺少Bun。按上游packageManager取得Bun1.4.2，仅解压在项目.tools，执行冻结锁文件安装与原有just build-fe配方通过。构建中的bigint目标兼容提示保留，不据此扩展浏览器／平台覆盖。

使用原有just build轻量desktop配方，独立CARGO_TARGET_DIR，不覆盖已有CLI／DLL；不启用QR／OCR。初次完整构建4分10秒；随后通过TAURI_CONFIG仅覆盖应用标识为app.lovelycarve.mailuo092，独立标识构建1分17秒。使用独立WebView资料与临时目录，前端默认联网更新为关闭。原生源码和原生锁文件未更改；构建配置覆盖是本次验收身份，不能冒充原标识发布产物。

Debug桌面配合just dev-fe的127.0.0.1:14200回环开发前端验收：实际新建独立案件，打开本轮合成FAT12镜像，显示分区信息，进入文件列表、展开分区、预览KNOWN.TXT，显示已知内容DELIVERY_FAT12。关闭后独立核对源镜像SHA与事先物理哈希相同，case.db完整性为ok。应用窗口正常退出，自有回环前端进程树随后停止。

验收不包括发布构建／安装器、二维码OCR、物理设备、挂载、恢复、完整格式矩阵。截图只在私有目录保存。机器可读结果见artifacts/gui-0.9.2-acceptance.json，构建日志与固定来源身份随验证包提供。
