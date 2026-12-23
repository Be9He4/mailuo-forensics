# 研判简报

文件流转复核 · 合成演示

案件：39ab442c-8e95-4100-a86e-f69e96aa32eb · 报告：7dc55655-9d6d-4914-927b-00daf51ba05c · 生成时间：2026-12-23T00:06:29.004Z

检材及已导入原报告均为只读。本报告基于生成时已登记的记录与人工笔记，不重新扫描或验证原件。

采集可能不完整。无记录、无报错或未提供日志缺口，不代表未发生事件或采集完整。

显示时间是派生值；原始时间、角色和来源依据独立保存。未提供的时区不推定为 UTC。

## 目录

- [调查笔记](#notes)

- [调查引用](#references)

<a id="notes"></a>

## 调查笔记

### 清单\.csv 的两个版本

~~~markdown
## 文件内容
四份清单均为 33 字节。设计终端记录的 SHA-256 以 33909af5 开头，与其余三份不同。

## 时间与来源
06:15:00（UTC+8）是设计终端的写入事件时间。仅凭时间先后，无法确认文件如何流转。
~~~

- [清单\.csv](#ref-25d825f3-9a9d-4f08-81bd-5ee2d3718a9b)

- [写入清单\.csv · 设计终端 · D:/A/](#ref-a948fec3-a240-4468-b69d-7e4af90a735a)

- [name:清单\.csv](#ref-83db1e4a-40ac-4259-b5c9-8eb0f1a3a706)

~~~json
{
  "title": "清单.csv 的两个版本",
  "itemIds": [
    "25d825f3-9a9d-4f08-81bd-5ee2d3718a9b",
    "a948fec3-a240-4468-b69d-7e4af90a735a",
    "83db1e4a-40ac-4259-b5c9-8eb0f1a3a706"
  ],
  "tagIds": [
    "2149c66a-d006-4c87-8058-8275caf3c4a9"
  ],
  "id": "399ef66a-a4fb-4ba8-9e0c-93d0865ef208",
  "createdAt": "2026-12-23T00:05:21.708Z",
  "updatedAt": "2026-12-23T00:05:21.708Z",
  "history": [],
  "omittedReferences": 0,
  "tags": [
    "同名文件复核"
  ]
}
~~~

<a id="references"></a>

## 调查引用

将定位码带回原案件的「调查与报告 → 报告生成与历史」可回跳原记录。

<a id="ref-25d825f3-9a9d-4f08-81bd-5ee2d3718a9b"></a>

### 清单\.csv

~~~json
{
  "id": "25d825f3-9a9d-4f08-81bd-5ee2d3718a9b",
  "caseId": "39ab442c-8e95-4100-a86e-f69e96aa32eb",
  "target": {
    "kind": "wi-record",
    "reportId": "7cf697c3-5ac7-4eed-a819-7687df9bd0e9",
    "section": "files",
    "index": 0
  },
  "evidenceId": null,
  "evidenceLabel": "设计终端.json",
  "volumeId": null,
  "volumeLabel": null,
  "ref": {
    "basis": "logical-only",
    "table": "files",
    "rowIndex": "0",
    "origin": "7cf697c3-5ac7-4eed-a819-7687df9bd0e9",
    "limitation": "原报告 SHA-256 与原始数组行号；不推定底层记录偏移"
  },
  "sourceDigest": "a21ddf4595b8d090800950cb7f52aa3cfb0f5f954242f0f29e37f8763a47836b",
  "reportSha256": "401f534bb5b3388de057a172b59e71dc3fde6c647c381b4339231c587851ad48",
  "title": "清单.csv",
  "summary": "路径：D:/A/清单.csv\n名称：清单.csv\n大小（字节）：33\nSHA-256：33909af5c98a3cc82ae714a0098fe8a09c5a7418b6bd40b161126951c9ba38b8",
  "size": "33",
  "times": [
    {
      "role": "修改时间",
      "original": "2026-12-01T06:20:04+08:00",
      "display": null,
      "basis": "WI 原报告记录"
    },
    {
      "role": "采集开始",
      "original": "2026-12-01T10:30:00+08:00",
      "display": null,
      "basis": "WI 采集窗口"
    },
    {
      "role": "采集结束",
      "original": "2026-12-01T10:31:00+08:00",
      "display": null,
      "basis": "WI 采集窗口"
    }
  ],
  "addedAt": "2026-12-23T00:05:12.374Z",
  "tagIds": [],
  "tags": [],
  "citation": "mailuo-ref:39ab442c-8e95-4100-a86e-f69e96aa32eb/25d825f3-9a9d-4f08-81bd-5ee2d3718a9b"
}
~~~

<a id="ref-a948fec3-a240-4468-b69d-7e4af90a735a"></a>

### 写入清单\.csv · 设计终端 · D:/A/

~~~json
{
  "id": "a948fec3-a240-4468-b69d-7e4af90a735a",
  "caseId": "39ab442c-8e95-4100-a86e-f69e96aa32eb",
  "target": {
    "kind": "synthesis",
    "snapshotId": "13378551-636c-4dd2-b960-5f1754c83ba2",
    "entry": "event:12"
  },
  "evidenceId": null,
  "evidenceLabel": "综合研判 · 统一时间线",
  "volumeId": null,
  "volumeLabel": null,
  "ref": {
    "basis": "logical-only",
    "origin": "13378551-636c-4dd2-b960-5f1754c83ba2",
    "link": "event:12",
    "limitation": "综合研判快照；各原始来源见快照引用"
  },
  "sourceDigest": "a7c3d0d5cfd985edc211d16701eccf592c31a41c82c56668d734cf4b3ebb2fef",
  "title": "写入清单.csv · 设计终端 · D:/A/",
  "summary": "WI Event · 1 条来源",
  "size": null,
  "times": [
    {
      "role": "WI Event",
      "original": "2026-12-01T06:15:00+08:00",
      "display": "1796076900000000000 ns (Unix UTC)",
      "basis": "explicit-offset · second",
      "unit": "source-text"
    }
  ],
  "addedAt": "2026-12-23T00:05:14.947Z",
  "tagIds": [],
  "synthesis": {
    "title": "写入清单.csv · 设计终端 · D:/A/",
    "basis": "WI Event",
    "sources": [
      {
        "ref": {
          "basis": "logical-only",
          "table": "timeline",
          "rowIndex": "1",
          "column": "time",
          "origin": "7cf697c3-5ac7-4eed-a819-7687df9bd0e9",
          "limitation": "逻辑行或字段；未推定检材物理偏移"
        },
        "label": "设计终端.json",
        "original": "写入清单.csv · 设计终端 · D:/A/",
        "reportId": "7cf697c3-5ac7-4eed-a819-7687df9bd0e9",
        "reportSha256": "401f534bb5b3388de057a172b59e71dc3fde6c647c381b4339231c587851ad48",
        "target": {
          "kind": "wi-record",
          "reportId": "7cf697c3-5ac7-4eed-a819-7687df9bd0e9",
          "section": "timeline",
          "index": 1
        }
      }
    ],
    "flags": []
  },
  "tags": [],
  "citation": "mailuo-ref:39ab442c-8e95-4100-a86e-f69e96aa32eb/a948fec3-a240-4468-b69d-7e4af90a735a"
}
~~~

<a id="ref-83db1e4a-40ac-4259-b5c9-8eb0f1a3a706"></a>

### name:清单\.csv

~~~json
{
  "id": "83db1e4a-40ac-4259-b5c9-8eb0f1a3a706",
  "caseId": "39ab442c-8e95-4100-a86e-f69e96aa32eb",
  "target": {
    "kind": "synthesis",
    "snapshotId": "13378551-636c-4dd2-b960-5f1754c83ba2",
    "entry": "d29566d6-9c34-441e-a898-b07041161562:12"
  },
  "evidenceId": null,
  "evidenceLabel": "综合研判 · 跨检材关联",
  "volumeId": null,
  "volumeLabel": null,
  "ref": {
    "basis": "logical-only",
    "origin": "13378551-636c-4dd2-b960-5f1754c83ba2",
    "link": "d29566d6-9c34-441e-a898-b07041161562:12",
    "limitation": "综合研判快照；各原始来源见快照引用"
  },
  "sourceDigest": "9f6b7564a5f2ef9aa0486af2cb99bee8db4fea6ef2eb17bb7f158ac4f3604f39",
  "title": "name:清单.csv",
  "summary": "匹配归一化完整路径或文件名 · 冲突 · 弱 · 同路径／名称出现不同 SHA-256；对象未合并 · 路径分隔符与大小写已归一；保留原值，不能仅凭路径认定同一文件 · 4 条来源",
  "size": null,
  "times": [],
  "addedAt": "2026-12-23T00:05:18.086Z",
  "tagIds": [],
  "synthesis": {
    "title": "name:清单.csv",
    "basis": "匹配归一化完整路径或文件名",
    "sources": [
      {
        "ref": {
          "basis": "logical-only",
          "table": "files",
          "rowIndex": "0",
          "origin": "07e01e01-43b3-4c91-b99e-5ef55e5468de",
          "limitation": "逻辑行或字段；未推定检材物理偏移"
        },
        "label": "中转终端.json",
        "original": "E:/C/清单.csv",
        "reportId": "07e01e01-43b3-4c91-b99e-5ef55e5468de",
        "reportSha256": "49a87ae34c518d7b77f2164de860b79a25cab22cb9ca1b079bfbb5518b1eae0d",
        "observations": {
          "原始路径": "E:/C/清单.csv",
          "原始文件名": "清单.csv",
          "SHA-256": "e4b388cd77881836916b6d2c52ddf9a1a86b30828f5b91fe0622b4971108ffb8"
        },
        "target": {
          "kind": "wi-record",
          "reportId": "07e01e01-43b3-4c91-b99e-5ef55e5468de",
          "section": "files",
          "index": 0
        }
      },
      {
        "ref": {
          "basis": "logical-only",
          "table": "files",
          "rowIndex": "0",
          "origin": "3a136c79-14f9-4d4d-aa07-71dbe589f11d",
          "limitation": "逻辑行或字段；未推定检材物理偏移"
        },
        "label": "归档终端.json",
        "original": "F:/D/清单.csv",
        "reportId": "3a136c79-14f9-4d4d-aa07-71dbe589f11d",
        "reportSha256": "c73e45d4af1a956d3b231f73355c839818f57866b3d52cbc1c1138b0189580bd",
        "observations": {
          "原始路径": "F:/D/清单.csv",
          "原始文件名": "清单.csv",
          "SHA-256": "e4b388cd77881836916b6d2c52ddf9a1a86b30828f5b91fe0622b4971108ffb8"
        },
        "target": {
          "kind": "wi-record",
          "reportId": "3a136c79-14f9-4d4d-aa07-71dbe589f11d",
          "section": "files",
          "index": 0
        }
      },
      {
        "ref": {
          "basis": "logical-only",
          "table": "files",
          "rowIndex": "0",
          "origin": "7cf697c3-5ac7-4eed-a819-7687df9bd0e9",
          "limitation": "逻辑行或字段；未推定检材物理偏移"
        },
        "label": "设计终端.json",
        "original": "D:/A/清单.csv",
        "reportId": "7cf697c3-5ac7-4eed-a819-7687df9bd0e9",
        "reportSha256": "401f534bb5b3388de057a172b59e71dc3fde6c647c381b4339231c587851ad48",
        "observations": {
          "原始路径": "D:/A/清单.csv",
          "原始文件名": "清单.csv",
          "SHA-256": "33909af5c98a3cc82ae714a0098fe8a09c5a7418b6bd40b161126951c9ba38b8"
        },
        "target": {
          "kind": "wi-record",
          "reportId": "7cf697c3-5ac7-4eed-a819-7687df9bd0e9",
          "section": "files",
          "index": 0
        }
      },
      {
        "ref": {
          "basis": "logical-only",
          "table": "files",
          "rowIndex": "0",
          "origin": "d1609794-9f1b-4a61-aa66-e46618e2d49e",
          "limitation": "逻辑行或字段；未推定检材物理偏移"
        },
        "label": "审阅终端.json",
        "original": "C:/B/清单.csv",
        "reportId": "d1609794-9f1b-4a61-aa66-e46618e2d49e",
        "reportSha256": "6d58360ae0baee4abbe5e25a6d387396dc0a954899a9dc093a84042235e24a77",
        "observations": {
          "原始路径": "C:/B/清单.csv",
          "原始文件名": "清单.csv",
          "SHA-256": "e4b388cd77881836916b6d2c52ddf9a1a86b30828f5b91fe0622b4971108ffb8"
        },
        "target": {
          "kind": "wi-record",
          "reportId": "d1609794-9f1b-4a61-aa66-e46618e2d49e",
          "section": "files",
          "index": 0
        }
      }
    ],
    "flags": [
      "冲突",
      "弱",
      "同路径／名称出现不同 SHA-256；对象未合并",
      "路径分隔符与大小写已归一；保留原值，不能仅凭路径认定同一文件"
    ]
  },
  "tags": [],
  "citation": "mailuo-ref:39ab442c-8e95-4100-a86e-f69e96aa32eb/83db1e4a-40ac-4259-b5c9-8eb0f1a3a706"
}
~~~
