![脉络智证 · Mailuo Forensics · 电子数据取证工作台](docs/assets/mailuo.svg)

<p align="center">
  <a href="#工作台实览"><strong>界面图集</strong></a>　·　<a href="#快速开始">快速开始</a>　·　<a href="docs/USER-GUIDE.md">用户手册</a>
</p>

**脉络智证** 是面向 Windows 的电子数据取证工作台。你可以在同一个案件里对照磁盘文件、主机采集报告和离线内存分析结果，沿时间线查找线索，再从调查报告的引用回到原始记录。

**0.10.0 开发中**　Windows 版尚未通过[正式发布验收](docs/PARITY-REPORT.md)。查看[开发进度](docs/STATUS.md)和[验收总表](docs/acceptance/REPORT.md)。

<p>
<picture>
  <source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="docs/assets/detail-dark.png">
  <source media="(max-width: 640px)" srcset="docs/assets/detail-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/correlation-dark.png">
  <img alt="综合研判工作台。四份合成报告都记录了清单.csv，右侧关系图用虚线标出了哈希冲突。" src="docs/assets/correlation-light.png" width="100%">
</picture>
</p>

**四台电脑上的 `清单.csv` 内容相同吗？** 四份文件都是 33 字节。点选关系图中的文件节点，可以核对路径和来源。设计终端记录的 SHA-256 与其余三份不同。

<p>
<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/write-timeline-mobile.svg">
  <img alt="清单.csv 的四次写入。设计终端 06:15:00 属于 A 组，审阅 07:15:01、中转 08:15:02、归档 09:15:03 均属于 B 组。时间为 UTC+8。" src="docs/assets/write-timeline.svg" width="100%">
</picture>
</p>

上图按[四份合成报告](docs/demo)绘制。菱形标出 20 条事件中的 4 次写入，A、B 按完整 SHA-256 分组。时间先后能帮助缩小核查范围，单凭这些记录无法确定传输方向。

## 工作台实览

点图查看操作步骤。　[完整案例](docs/SHOWCASE.md) · [研判简报](docs/showcase/report/report.md#调查笔记)

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/SHOWCASE.md#检材预览">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/assets/gallery/bytes-dark.png">
          <img alt="检材分析中选中设计终端.json，右侧显示十六进制字节和偏移。" src="docs/assets/gallery/bytes-light.png" width="100%">
        </picture>
      </a>
      <br><strong>01　检材预览</strong><br>检查原始字节
    </td>
    <td width="50%" valign="top">
      <a href="docs/SHOWCASE.md#文件痕迹">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/assets/gallery/report-record-dark.png">
          <img alt="设计终端的文件痕迹表选中清单.csv，详情显示路径、33 字节和修改时间。" src="docs/assets/gallery/report-record-light.png" width="100%">
        </picture>
      </a>
      <br><strong>02　文件痕迹</strong><br>核对路径和时间
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/SHOWCASE.md#统一时间线">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/assets/gallery/timeline-dark.png">
          <img alt="按写入清单.csv 筛选，四条事件按时间排列，保留各自的报告来源。" src="docs/assets/gallery/timeline-light.png" width="100%">
        </picture>
      </a>
      <br><strong>03　统一时间线</strong><br>筛出四次写入
    </td>
    <td width="50%" valign="top">
      <a href="docs/SHOWCASE.md#调查篮">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/assets/gallery/basket-dark.png">
          <img alt="调查篮中并列显示文件、写入事件和同名文件关联三条引用。" src="docs/assets/gallery/basket-light.png" width="100%">
        </picture>
      </a>
      <br><strong>04　调查篮</strong><br>对照三条引用
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/SHOWCASE.md#调查笔记">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/assets/gallery/notes-dark.png">
          <img alt="调查笔记记录两个版本的差别，展开笔记引用关系便可查看其依据。" src="docs/assets/gallery/notes-light.png" width="100%">
        </picture>
      </a>
      <br><strong>05　调查笔记</strong><br>给笔记标明出处
    </td>
    <td width="50%" valign="top">
      <a href="docs/SHOWCASE.md#智能辅助">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/assets/gallery/assistant-dark.png">
          <img alt="本地离线模式下，所选材料生成一份带引用、待人工复核的草稿。" src="docs/assets/gallery/assistant-light.png" width="100%">
        </picture>
      </a>
      <br><strong>06　智能辅助</strong><br>复核离线草稿
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/SHOWCASE.md#报告选项">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/assets/gallery/brief-options-dark.png">
          <img alt="研判简报勾选调查笔记与调查引用，选择同时导出三种格式。" src="docs/assets/gallery/brief-options-light.png" width="100%">
        </picture>
      </a>
      <br><strong>07　报告选项</strong><br>选取导出章节
    </td>
    <td width="50%" valign="top">
      <a href="docs/SHOWCASE.md#离线简报">
        <img alt="离线 HTML 简报的首页包含采集限制、目录和带来源的调查笔记。" src="docs/assets/gallery/brief.png" width="100%">
      </a>
      <br><strong>08　离线简报</strong><br>从结论追到来源
    </td>
  </tr>
</table>

**简报样例**　[Markdown](docs/showcase/report/report.md) · [HTML 源文件](docs/showcase/report/report.html) · [JSON 数据](docs/showcase/report/report.json) · [SHA-256 清单](docs/showcase/report/manifest_sha256.txt)

## 快速开始

准备 **Git、Node.js 24+ 和 pnpm 11.25.0**。复现首页关系图只需导入仓库里的合成报告，无需原生引擎，也无需采集本机数据。

```sh
git -c core.autocrlf=false clone --no-recurse-submodules https://github.com/Be9He4/mailuo-forensics.git
cd mailuo-forensics
pnpm install --frozen-lockfile
pnpm dev:web
```

在浏览器打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)。网页入口仅用于本地开发，文件路径以运行服务的机器为准。

1. **概览**　创建一个演示案件。
2. **采集**　点「导入采集报告」，依次填入 [`docs/demo`](docs/demo) 中四个 JSON 文件的绝对路径，每次导入一份。
3. **研判**　在「跨检材关联与关系图」点「计算关联」，按「路径与文件名」筛选，选中 `name:清单.csv`。
4. **调查**　选中「设计终端」对应的节点，点「加入调查篮」。切换到「调查与报告」，打开这条引用并记录核对结果。

想继续核对写入时间、整理笔记或导出简报，可按[案例图解](docs/SHOWCASE.md#统一时间线)操作。

> **使用真实检材前**，请先备份整个工作区，将原件、工作区和导出目录分开存放。导入历史报告只读取已保存的数据，现场采集和处置需要另行授权。详见[数据保护与回退](docs/USER-GUIDE.md#先建案件再登记检材)。

## 工作台导览

| 工作区 | 可以做什么 |
| --- | --- |
| [案件概览](docs/CASE-LIFECYCLE-ACCEPTANCE-0.10.0.md) | 登记检材、跟踪任务、归档案件。交接时生成摘要和清单，列出未完成项。 |
| [检材分析](docs/USER-GUIDE.md#浏览挂载和查找证据) | 浏览目录与镜像，预览文本、十六进制和结构化数据，从搜索命中定位到原文件及字节偏移。 |
| [现场采集](docs/USER-GUIDE.md#区分采集分析和处置) | 导入 Windows 报告与附件包，按来源查看权限不足、读取失败和日志缺口。 |
| [综合研判](docs/acceptance/EX02-SYNTHESIS.md) | 对照多份检材的时间线，按哈希、路径、账户或网络指标查找关联。时区不明的事件单独列出。 |
| [调查与报告](docs/acceptance/EX03-INVESTIGATION-REPORTS.md) | 用调查篮、标签和笔记整理引用，导出 HTML、Markdown 或 JSON 报告及 SHA-256 清单。 |

专项指南　[离线内存分析](docs/USER-GUIDE.md#检查离线内存镜像) · [微信与自动工作流](docs/acceptance/EX01-EX04-WECHAT-WORKFLOWS.md) · [智能辅助](docs/USER-GUIDE.md#用智能辅助起草调查笔记) · [独立采集端](apps/collector/README.md)

## 开发与验证

桌面端基于 Electron、Vue 3、TypeScript 和 Node.js，通过隔离的 preload 和 IPC 访问应用服务。SQLite 保存案件数据。运行桌面端无需启动网页服务。参阅[架构说明](docs/ARCHITECTURE.md)和[开发与扩展手册](docs/DEVELOPER-GUIDE.md)。

**原生引擎的访问条件**　LovelyCarve 上游仓库已设为私有。未获访问权限时，仍可运行上面的演示、浏览普通目录、导入报告和整理调查笔记。打开原生镜像需要匹配的 LovelyCarve CLI，本机采集需要另行构建并核验 LovelyWinInspect Worker。

<details>
<summary><strong>启动桌面端与构建应用</strong></summary>

在安装依赖后，先检查引擎和运行环境，再启动 Electron 开发窗口。

```sh
pnpm run doctor
pnpm dev
```

若没有准备原生引擎，检查结果会显示缺少固定源码或二进制文件。运行 `pnpm build` 构建工作台，再用 `pnpm start` 启动。Windows 候选包还需要锁定原生产物，按[发布操作手册](docs/RELEASE-RUNBOOK.md)执行。

</details>

<details>
<summary><strong>恢复固定上游与构建原生引擎</strong></summary>

仅在拥有两套上游及插件子模块的访问权限时执行。使用 Python 3.11+ 和 Git，按 [baseline.lock.json](baseline.lock.json) 固定的提交和补丁顺序恢复源码。已有目录若包含本地改动，先在独立检出中操作。

```sh
git submodule update --init
python3 scripts/bootstrap_upstream.py --no-inventory
python3 scripts/upstream_patches.py
```

Windows 上可将 `python3` 换成 `python`。需要重新生成源码盘点时再运行 `pnpm inventory`。按[原生构建说明](docs/BUILD-NATIVE.md)准备匹配的 CLI 与 Worker。设置 `MAILUO_LC_CLI` 可指定 CLI 的绝对路径。

</details>

<details>
<summary><strong>运行测试与核对发布条件</strong></summary>

在具备相应依赖的开发环境中按需运行。常规测试使用合成样本。

| 检查 | 命令 |
| --- | --- |
| 模块边界、类型、单元测试与生产构建 | `pnpm check` |
| 网页与桌面交互 | `pnpm test:ui`、`pnpm test:desktop` |
| 真实 CLI 与应用集成 | `pnpm test:native`、`pnpm test:native-app` |
| 验收登记与发布装配 | `pnpm check:acceptance` |
| 构建后预检与正式放行条件 | `python3 scripts/verify-release-readiness.py`、`pnpm acceptance:release` |

网页测试需要 Playwright Chromium。可运行 `pnpm exec playwright install chromium`，或用 `MAILUO_TEST_CHROMIUM` 指向已有浏览器。配置 `MAILUO_LC_CLI` 后，桌面测试会追加真实 CLI 流程。

**Windows 实机采集会读取主机数据。** 仅在获得授权的隔离环境中按[原生构建说明](docs/BUILD-NATIVE.md)准备采集器，先运行 `pnpm test:wininspect:live`，再用 `pnpm test:wininspect:desktop` 验证已有报告的导入。真实报告、日志、数据库和截图应保存在私有目录中。

</details>

<details>
<summary><strong>数据目录、哈希与交付摘要</strong></summary>

- Electron 默认将工作数据保存在 `userData`，网页开发环境默认为 `.mailuo`。可用 `MAILUO_DATA_ROOT` 指定独立目录。工作区与检材根目录不能互相包含。升级前请阅读[工作区 v11 迁移与回退](docs/EXPORT-WORKSPACE-V11.md)。
- 登记检材保留来源引用。重开时若收到 `SOURCE_CHANGED`，先核查原件。源文件、逻辑磁盘与单个文件的哈希覆盖不同范围，导出回读仅核验对应输出。
- 在「案件概览」生成交付摘要并导出 `summary.json`、`summary.html` 和 `manifest.json`。摘要保留身份信息、路径和原记录引用，不复制检材或附件。分享前应核对敏感信息。

</details>

[版本记录](docs/HISTORY.md) · [完整计划](docs/PLAN.md) · [P0／P1 验收计划](docs/PLAN-P0-P1-FULL-ACCEPTANCE.md) · [常见问题](docs/USER-GUIDE.md#常见错误先查哪一项)

## 许可与致谢

脉络智证的自有代码采用 [AGPL-3.0-only](LICENSE)。感谢 **LovelyCarve** 和 **LovelyWinInspect** 的作者与贡献者。上游版本、补丁、复用范围及各组件许可见[第三方说明](THIRD_PARTY_NOTICES.md)。
