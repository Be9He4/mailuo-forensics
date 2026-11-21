# 独立 NTFS 合成工具

仅用于本项目新建的测试镜像，不链接到生产应用。

上游：Tuxera NTFS-3G 2022.10.3，来源及原始归档 SHA-256 见 upstream.json。上游源代码保留全部署名，许可证见归档内 COPYING／COPYING.LIB；本目录适配代码按 GPL-2.0-or-later 提供。

构建入口：python scripts/build-ntfs-fixture-tools.py。默认使用项目内已有 MinGW-W64 GCC 13.2.0；也可通过 MAILUO_FIXTURE_GCC 指定该编译器。无需系统安装、驱动、WSL 或挂载。

适配只处理普通文件的读写、定位、刷新和 stat，使用 64 位文件偏移；不实现设备 ioctl。固定数字所有者为 0，无宿主用户／组映射。MinGW 缺少的 POSIX 类型／宏在测试配置中定义，宿主账户查询返回无映射；实际 NTFS 格式化和文件／目录创建仍由上游库执行。mkntfs 中 st_blocks 的尺寸回退转换为普通文件 st_size/512，实际样本使用非零 st_size。

生成器使用 pytsk3 核对完整卷及每个文件，用 libbde 核对完整解密明文，用 libvhdi 核对 VHDX 的完整逻辑流。受控删除记录仅清除 MFT IN_USE 标志并保留目录索引项，用于复现残留索引的删除标记问题，不宣称模拟完整的 Windows 删除过程。
