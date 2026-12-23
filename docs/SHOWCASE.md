[返回首页](../README.md)　·　[启动演示](../README.md#快速开始)　·　[阅读简报](showcase/report/report.md#调查笔记)

# 四份同名清单，哪一份不同？

设计、审阅、中转、归档四台终端都留下了 `清单.csv` 的记录。文件名相同，大小都是 33 字节。跟随工作台里的三条引用，看看哪些记录能解释这批文件的差异。

<p>
<picture>
  <source media="(max-width: 640px)" srcset="assets/write-timeline-mobile.svg">
  <img alt="清单.csv 的四次写入。设计终端 06:15:00 属于 A 组，审阅 07:15:01、中转 08:15:02、归档 09:15:03 均属于 B 组。时间为 UTC+8。" src="assets/write-timeline.svg" width="100%">
</picture>
</p>

[预览检材](#检材预览) → [查文件](#文件痕迹) → [对时间](#统一时间线) → [看关联](#同名文件关联) → [整理引用](#调查篮) → [写笔记](#调查笔记) → [导出简报](#报告选项)

> 界面截图来自 Windows 上运行的 `pnpm dev:web` 开发版，时间轴插图根据[四份合成报告](demo)绘制。样例只含报告记录，没有原始 CSV 文件。跟做时先按[快速开始](../README.md#快速开始)创建案件并导入报告。

## 检材预览

要查看报告本身，在「检材分析 → 添加检材 → 登记文件夹」中选择 `docs/demo` 所在目录。选中 `设计终端.json`，切换到「字节与字符串」，就能按偏移核对它的原始字节。只想分析已导入的报告，可以跳到[文件痕迹](#文件痕迹)。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/bytes-dark.png">
  <img alt="检材分析中选中设计终端.json，右侧显示十六进制字节和偏移。" src="assets/gallery/bytes-light.png" width="100%">
</picture>
</p>

<details>
<summary>展开对照同一份 JSON 的文本预览</summary>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/filelist-dark.png">
  <img alt="检材分析显示四个 JSON 文件和设计终端报告的文本内容。" src="assets/gallery/filelist-light.png" width="100%">
</picture>
</p>

</details>

在「属性与固证」点「SHA-256」，任务中心会显示这份 **JSON 报告** 的摘要。它与[简报 JSON](showcase/report/report.json)中第一条引用的 `reportSha256` 一致。下文比较的是报告内记录的 **CSV 文件** 摘要，两者覆盖的内容不同。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/hash-dark.png">
  <img alt="设计终端.json 的 SHA-256 计算成功，摘要以 401f534bb5b3 开头。" src="assets/gallery/hash-light.png" width="100%">
</picture>
</p>

## 文件痕迹

在「现场采集」打开「设计终端」报告，进入「文件痕迹」，选中第一行 `清单.csv`。详情显示路径 `D:/A/清单.csv`、大小 33 字节、修改时间 `06:20:04`。点「加入调查篮」保留这条文件记录。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/report-record-dark.png">
  <img alt="设计终端的文件痕迹表选中清单.csv，详情显示路径、33 字节和修改时间。" src="assets/gallery/report-record-light.png" width="100%">
</picture>
</p>

## 统一时间线

在「综合研判」的统一时间线中输入 `写入清单.csv`，点「应用筛选」。20 条事件中留下 4 条。选中设计终端的写入事件，点「加入调查篮」。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/timeline-dark.png">
  <img alt="按写入清单.csv 筛选，四条事件按时间排列，保留各自的报告来源。" src="assets/gallery/timeline-light.png" width="100%">
</picture>
</p>

**怎样读这两个时间？** 设计终端在 `06:15:00` 记录了一次写入，文件条目的修改时间为 `06:20:04`。两者相差 5 分 4 秒。下表保留各自的字段含义，统一按 2026 年 12 月 1 日 UTC+8 列出。

| 报告 | 记录路径 | 写入事件 | 文件修改 | SHA-256 前 12 位 |
| --- | --- | --- | --- | --- |
| [设计终端](demo/设计终端.json) | `D:/A/清单.csv` | 06:15:00 | 06:20:04 | A · `33909af5c98a` |
| [审阅终端](demo/审阅终端.json) | `C:/B/清单.csv` | 07:15:01 | 07:20:04 | B · `e4b388cd7788` |
| [中转终端](demo/中转终端.json) | `E:/C/清单.csv` | 08:15:02 | 08:20:04 | B · `e4b388cd7788` |
| [归档终端](demo/归档终端.json) | `F:/D/清单.csv` | 09:15:03 | 09:20:04 | B · `e4b388cd7788` |

## 同名文件关联

进入「跨检材关联与关系图」，点「计算关联」，按「路径与文件名」筛选，选中 `name:清单.csv`。点设计终端的文件节点查看来源，再将这条关联加入调查篮。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/correlation-dark.png">
  <img alt="关系图标出同名文件的哈希冲突，四条来源仍能分别查看。" src="assets/correlation-light.png" width="100%">
</picture>
</p>

按照四份报告记录的**完整 SHA-256** 比对，设计终端单独成组，另外三台一致。图中的虚线提示同名冲突。仅凭这些时间和摘要，无法判断哪台终端把文件传给了谁。

## 调查篮

打开「调查与报告 → 调查篮」。此时三个条目分别回答三个问题。文件保存在哪里？什么时候记录了写入？还有哪些终端出现同名文件？

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/basket-dark.png">
  <img alt="调查篮中并列显示文件、写入事件和同名文件关联三条引用。" src="assets/gallery/basket-light.png" width="100%">
</picture>
</p>

在 `name:清单.csv` 这一行点「回跳原记录」，可以重新打开这条关联，逐一检查四条命中来源。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/citation-dark.png">
  <img alt="从调查篮回跳同名文件关联，查看冲突说明和四条命中来源。" src="assets/gallery/citation-light.png" width="100%">
</picture>
</p>

## 调查笔记

在「标签管理」新建标签「同名文件复核」。到「调查笔记」点「撰写笔记」，勾选刚才的三条引用和标签，保存后展开「笔记引用关系」。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/notes-dark.png">
  <img alt="调查笔记记录两个版本的差别，展开笔记引用关系便可查看其依据。" src="assets/gallery/notes-light.png" width="100%">
</picture>
</p>

这条笔记把**可核对的差异**和**仍需补证的问题**分开记录。读者可以沿着引用去核对文件哈希和事件时间。

## 智能辅助

想先起草一段调查记录，可以在「智能辅助」中选好材料，预览所选摘要，再点「生成草稿」。这里使用本地离线模式 `offline-local`。生成后可以对照引用复核、采纳或拒绝草稿。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/assistant-dark.png">
  <img alt="本地离线模式下，所选材料生成一份带引用、待人工复核的草稿。" src="assets/gallery/assistant-light.png" width="100%">
</picture>
</p>

<details>
<summary>查看草稿中的引用与复核选项</summary>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/draft-dark.png">
  <img alt="离线草稿保留已锚定的引用、复核正文和采纳或拒绝按钮。" src="assets/gallery/draft-light.png" width="100%">
</picture>
</p>

</details>

本例保留了上一步的人工笔记，草稿没有写入简报。

## 报告选项

在「报告生成与历史」选择「研判简报」，仅勾选「调查笔记」和「调查引用」。选择同时导出 HTML、Markdown 和 JSON，指定独立的输出目录，点「导出报告」。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/gallery/brief-options-dark.png">
  <img alt="研判简报勾选调查笔记与调查引用，选择同时导出三种格式。" src="assets/gallery/brief-options-light.png" width="100%">
</picture>
</p>

完整报告可能包含本机路径和来源信息。对外分享前，请逐项核对正文、结构化字段、引用及附件。

## 离线简报

**[阅读笔记](showcase/report/report.md#调查笔记)**　·　[查看三条引用](showcase/report/report.md#调查引用)　·　[HTML 源文件](showcase/report/report.html)　·　[JSON 数据](showcase/report/report.json)　·　[SHA-256 清单](showcase/report/manifest_sha256.txt)

<p>
<img alt="离线 HTML 简报的首页包含采集限制、目录和带来源的调查笔记。" src="assets/gallery/brief.png" width="100%">
</p>

将 `report.html` 保存到本地并用浏览器打开。在目录中点「调查笔记」，再点笔记下的文件名，可跳到这条记录的路径、摘要和原报告行号。

<p>
<img alt="从简报目录跳至笔记，笔记下方列出文件、写入事件和关联结果三个链接。" src="assets/gallery/brief-notes.png" width="100%">
</p>

> 报告内的章节跳转可以离线使用。要用 `mailuo-ref` 定位码在工作台回到原记录，需要生成简报时的案件。重新导入样例会生成新标识。

<details>
<summary>核对三个导出文件的 SHA-256</summary>

在仓库根目录运行。验证通过表示三份文件的字节与这次导出一致。

**PowerShell 7**

```powershell
$dir = 'docs/showcase/report'
foreach ($line in Get-Content -LiteralPath (Join-Path $dir 'manifest_sha256.txt')) {
    $expected, $name = $line -split '\s+', 2
    $actual = (Get-FileHash -LiteralPath (Join-Path $dir $name) -Algorithm SHA256).Hash
    if ($actual -ne $expected) { throw "校验失败 $name" }
    "通过 $name"
}
```

**WSL / Linux**

```sh
(cd docs/showcase/report && sha256sum -c manifest_sha256.txt)
```

</details>

[回到图集](../README.md#工作台实览)　·　[从头运行样例](../README.md#快速开始)　·　[查看用户手册](USER-GUIDE.md)
