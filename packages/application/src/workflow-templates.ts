import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import {
  detectedOsSchema,
  detectedPlatformSchema,
  type EvidenceRecord,
  type WechatRowTarget,
  type WechatRun,
  type WechatScan,
  type WorkflowInput,
} from '@contracts';
import { errorMessage, invariant } from '@domain/errors';
import type { NativeEvidencePort } from '@domain/ports';
import type { StepDefinition, StepResult } from '@modules/workflows/src/engine';
import type { EvidenceService } from '@modules/evidence/src/service';
import type { InvestigationService } from '@modules/investigation/src/service';
import type { AcquisitionReader } from '@modules/acquisition/src/reader';
import type { OfflineReportService } from '@modules/acquisition/src/offline';
import type { SynthesisService } from '@modules/timeline/src/service';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { SourceHashAdapter } from '@adapters/source-hash';
import type { WechatCopyAdapter } from '@adapters/wechat-copy';
import { publishDerived } from '@adapters/workflow-files';
import type { wechatUseCases } from './wechat-use-cases';

type Ports = {
  evidence: EvidenceService;
  native: NativeEvidencePort;
  wechat: ReturnType<typeof wechatUseCases>;
  copies: WechatCopyAdapter;
  investigation: InvestigationService;
  reader: AcquisitionReader;
  offlineReports: OfflineReportService;
  synthesis: (signal: AbortSignal) => SynthesisService;
};
type Context = { directory: string };
const success = (kind: string, ref: string): StepResult => ({
  state: 'succeeded',
  artifacts: [{ kind, ref }],
});

export function workflowSteps(
  caseId: string,
  input: WorkflowInput,
  p: Ports,
): StepDefinition<Context>[] {
  const definitions: StepDefinition<Context>[] = [];
  function step(
    id: string,
    label: string,
    prerequisite: string,
    dependsOn: string[],
    execute: StepDefinition<Context>['execute'],
    options: Pick<
      StepDefinition<Context>,
      'optional' | 'acceptPartial' | 'afterTerminal' | 'check'
    > = {},
  ) {
    definitions.push({ id, label, dependsOn, prerequisite, execute, ...options });
  }
  async function artifact(directory: string, name: string, value: unknown) {
    await publishDerived(directory, name, value);
    return join(directory, name);
  }
  if (input.template === 'triage') {
    let record: EvidenceRecord;
    const adapter = () => {
      invariant(
        p.native instanceof NativeEvidenceAdapter,
        'WORKFLOW_NATIVE',
        '当前未接入固定 LovelyCarve CLI',
      );
      return p.native;
    };
    step('open', '以只读方式打开检材', '当前案件已登记原生镜像或目录', [], async (_, signal) => {
      record = await p.evidence.prepared(p.wechat.owns(input.evidenceId, caseId).id);
      invariant(
        record.kind === 'native',
        'WORKFLOW_NATIVE',
        '快速初筛需使用原生检材登记；普通文件夹不具备原生索引及 NTFS 时间线',
      );
      await adapter().workflowRead(record, signal, async () => {});
      return success('evidence', record.id);
    });
    step(
      'identify',
      '识别系统与平台',
      '原生检材已打开',
      ['open'],
      async ({ directory }, signal) => {
        const result = await adapter().workflowIdentify(record, signal);
        const os = detectedOsSchema.parse(result.os),
          platform = detectedPlatformSchema.parse(result.platform);
        const ref = await artifact(directory, 'platform.json', {
          evidenceId: record.id,
          os,
          platform,
        });
        return !os.partitions.some((part) => part.detections.length) ||
          !platform.platform ||
          os.partitions.some((part) => part.error) ||
          platform.warnings.length
          ? {
              state: 'partial',
              reason: '部分系统或平台未识别；保留原生检测结果',
              artifacts: [{ kind: 'platform', ref }],
            }
          : success('platform', ref);
      },
    );
    step(
      'index',
      '建立文件索引',
      '原生卷可索引；平台未知不阻止索引',
      ['open', 'identify'],
      async ({ directory }, signal) => {
        const report = await adapter().workflowIndex(record, signal);
        return success(
          'index',
          await artifact(directory, 'indexes.json', { evidenceId: record.id, indexes: report }),
        );
      },
      { acceptPartial: ['identify'] },
    );
    step(
      'hash',
      '计算源文件 SHA-256',
      '单文件 RAW／VHDX 检材',
      ['index'],
      async ({ directory }, signal) => {
        if (
          record.sourceFingerprint?.kind !== 'file' ||
          !/\.(raw|img|dd|vhdx)$/i.test(record.sourcePath)
        )
          return { state: 'partial', reason: '非单文件 RAW／VHDX；未计算源文件摘要' };
        const result = await new SourceHashAdapter().hash(record, signal, () => {});
        return success(
          'source-sha256',
          await artifact(directory, 'source-sha256.json', {
            evidenceId: record.id,
            sourcePath: record.sourcePath,
            fingerprint: record.sourceFingerprint,
            ...result,
          }),
        );
      },
    );
    step(
      'timeline',
      '建立 NTFS 时间线',
      '原生检材有 NTFS 卷及完整索引',
      ['index', 'hash'],
      async ({ directory }, signal) => {
        const result = await adapter().timeline(
          record,
          { operation: 'timeline.build', evidenceId: record.id },
          signal,
          true,
        );
        return success(
          'timeline',
          await artifact(directory, 'timeline.json', { evidenceId: record.id, native: result }),
        );
      },
      { acceptPartial: ['hash'] },
    );
  } else if (input.template === 'windows-report') {
    let reportSha: string, analysisPath: string, correlationPath: string;
    let analysisCounts: {
      findings: number;
      timeline: number;
      highOrCritical: number;
      logGaps: string[];
    };
    let correlationCounts: unknown;
    step('verify', '核验已导入报告', '报告已导入当前案件且原始内容摘要匹配', [], async () => {
      const { record, raw } = p.reader.raw(caseId, input.reportId);
      reportSha = record.sha256;
      invariant(
        createHash('sha256').update(raw).digest('hex') === reportSha,
        'SOURCE_CHANGED',
        '原报告 SHA-256 不匹配',
      );
      return success('wi-report', input.reportId);
    });
    step(
      'w3',
      '生成离线研判结果',
      '需要安装与当前版本匹配的 Windows 离线研判引擎',
      ['verify'],
      async (_, signal) => {
        const analysis = await p.offlineReports.run(
          caseId,
          input.reportId,
          { kind: 'analyze' },
          signal,
        );
        invariant(analysis.kind === 'analyze', 'WORKFLOW_W3', '离线研判引擎未返回分析结果');
        analysisPath = analysis.artifactPath;
        analysisCounts = analysis.analysis.summary;
        return success('wi-analysis', analysisPath);
      },
    );
    step(
      'correlate',
      '跨检材关联',
      '已保存原始采集报告与离线研判结果',
      ['w3'],
      async ({ directory }, signal) => {
        const synthesis = p.synthesis(signal);
        const snapshot = await synthesis.capture(caseId);
        signal.throwIfAborted();
        const result = await synthesis.correlate(
          {
            operation: 'synthesis.correlate',
            caseId,
            snapshotId: snapshot.snapshotId,
            includeNotes: false,
            windowSeconds: 300,
          },
          signal,
        );
        correlationCounts = result.counts;
        const output = await synthesis.save({
          operation: 'synthesis.save',
          caseId,
          snapshotId: snapshot.snapshotId,
          runId: result.runId,
          destination: directory,
        });
        correlationPath = join(output.directory, 'correlation.json');
        const reasons = [...snapshot.warnings];
        const groups = new Set(
          snapshot.sources
            .filter(
              (source) => source.count && /^(native|wi-original|wi-derived):/.test(source.key),
            )
            .map((source) => source.key.replace(/^wi-(?:original|derived):([^:]+).*$/, 'wi:$1')),
        );
        if (groups.size < 2) reasons.push('可供关联的独立来源不足两份');
        return reasons.length
          ? {
              state: 'partial',
              reason: reasons.slice(0, 6).join('；'),
              artifacts: [{ kind: 'correlation', ref: correlationPath }],
            }
          : success('correlation', correlationPath);
      },
    );
    step(
      'draft',
      '生成调查报告草稿',
      '已有可复核的报告、离线研判与关联结果',
      ['w3', 'correlate'],
      async ({ directory }, signal) => {
        signal.throwIfAborted();
        const path = join(directory, 'investigation-draft.md');
        const file = await open(path, 'wx', 0o600);
        try {
          await file.writeFile(
            [
              '# Windows 报告深度研判 · 调查报告草稿',
              '',
              '待分析员复核；自动发现不是定性结论。',
              '',
              `- 案件：${caseId}`,
              `- 原报告：${input.reportId}`,
              `- 原报告 SHA-256：${reportSha}`,
              `- 离线研判结果：${analysisPath}`,
              `- 关联快照：${correlationPath}`,
              '',
              `离线研判发现 ${analysisCounts.findings} 条（高危及以上 ${analysisCounts.highOrCritical} 条），时间线 ${analysisCounts.timeline} 条。`,
              `日志缺口：${JSON.stringify(analysisCounts.logGaps)}`,
              `关联计数（五分钟窗口）：${JSON.stringify(correlationCounts)}`,
              '',
              '复核时按关联快照中的来源定位码回到原始记录，记录歧义、冲突及未覆盖来源。',
              '',
            ].join('\n'),
          );
          await file.sync();
        } finally {
          await file.close();
        }
        return success('report-draft', path);
      },
      { acceptPartial: ['correlate'] },
    );
  } else {
    let scan: WechatScan;
    const outputs: WechatRun[] = [];
    const prepared: WechatRun[] = [];
    const targets: WechatRowTarget[] = [];
    step(
      'scan',
      '扫描微信账号目录',
      '当前案件已登记可读检材',
      [],
      async ({ directory }, signal) => {
        scan = await p.wechat.scan(p.wechat.owns(input.evidenceId, caseId).id, signal);
        const ref = await artifact(directory, 'wechat-scan.json', scan);
        if (!scan.candidates.length || scan.limitations.length)
          return {
            state: scan.candidates.length ? 'partial' : 'failed',
            reason: scan.limitations.join('；') || '没有发现受支持的微信数据库候选',
            artifacts: [{ kind: 'wechat-candidates', ref }],
          };
        return success('wechat-candidates', ref);
      },
    );
    step(
      'decrypt',
      '解密 SQLCipher 副本',
      '非明文候选需要操作者提供匹配密钥及预设',
      ['scan'],
      async (_, signal) => {
        const failures: string[] = [];
        if (!input.key) return { state: 'partial', reason: '未提供密钥；未解析未知文件头候选' };
        for (const candidate of scan.candidates.filter(
          (candidate) => candidate.cipher !== 'plaintext',
        )) {
          signal.throwIfAborted();
          try {
            prepared.push(
              await p.wechat.prepare(
                input.evidenceId,
                scan.id,
                candidate.nodeId,
                input.key,
                signal,
              ),
            );
          } catch (error) {
            signal.throwIfAborted();
            failures.push(`${candidate.path}：${errorMessage(error)}`);
          }
        }
        const artifacts = prepared.map(({ id }) => ({ kind: 'wechat-copy', ref: id }));
        if (failures.length)
          return {
            state: prepared.length ? 'partial' : 'failed',
            reason: failures.join('；').slice(0, 4000),
            artifacts,
          };
        return { state: 'succeeded', artifacts };
      },
      {
        optional: true,
        acceptPartial: ['scan'],
        check: () =>
          !scan.candidates.some((candidate) => candidate.cipher === 'unknown')
            ? '没有需要解密的候选'
            : undefined,
      },
    );
    step(
      'parse',
      '解析联系人、会话与聊天统计',
      '至少一份可解析数据库副本',
      ['scan', 'decrypt'],
      async ({ directory }, signal) => {
        const failures: string[] = [];
        outputs.push(...prepared);
        for (const candidate of scan.candidates.filter(
          (candidate) => candidate.cipher === 'plaintext',
        )) {
          signal.throwIfAborted();
          try {
            outputs.push(
              await p.wechat.prepare(
                input.evidenceId,
                scan.id,
                candidate.nodeId,
                undefined,
                signal,
              ),
            );
          } catch (error) {
            signal.throwIfAborted();
            failures.push(`${candidate.path}：${errorMessage(error)}`);
          }
        }
        invariant(outputs.length, 'WORKFLOW_WECHAT', '没有可统计的微信数据库副本');
        const stats = [];
        for (const run of outputs) {
          const counts = await p.copies.statistics(input.evidenceId, run.id, signal);
          stats.push({ runId: run.id, source: run.database.source, counts });
          if (input.keyword && run.tables.includes('messages')) {
            const result = await p.copies.page(input.evidenceId, run.id, 'messages', {
              keyword: input.keyword,
            });
            targets.push(
              ...result.rows.map(
                (row): WechatRowTarget => ({
                  kind: 'wechat-record',
                  evidenceId: run.evidenceId,
                  runId: run.id,
                  table: 'messages',
                  sourceTable: row.sourceRef.table!,
                  rowId: row.rowId,
                }),
              ),
            );
            if (result.hasNext)
              failures.push(`${run.database.path}：自动入篮仅取前 50 条命中，其余可在微信面板筛选`);
          }
        }
        const ref = await artifact(directory, 'wechat-statistics.json', {
          databases: stats,
          failures,
        });
        const artifacts = [
          { kind: 'wechat-statistics', ref },
          ...outputs.map(({ id }) => ({ kind: 'wechat-copy', ref: id })),
        ];
        return failures.length
          ? { state: 'partial', reason: failures.join('；').slice(0, 4000), artifacts }
          : { state: 'succeeded', artifacts };
      },
      { acceptPartial: ['scan'], afterTerminal: ['decrypt'] },
    );
    step(
      'basket',
      '将关键词命中加入调查篮',
      '操作者明确提供关键词；仅将匹配记录入篮',
      ['parse'],
      async (_, signal) => {
        if (!targets.length) return { state: 'skipped', reason: '无关键词命中' };
        const selected = targets.slice(0, 100);
        const doc = await p.investigation.addRecords(caseId, selected, signal);
        const artifacts = doc.items
          .filter((item) =>
            selected.some(
              (target) =>
                item.target.kind === 'wechat-record' &&
                item.target.runId === target.runId &&
                item.target.sourceTable === target.sourceTable &&
                item.target.rowId === target.rowId,
            ),
          )
          .map(({ id }) => ({ kind: 'investigation-item', ref: id }));
        return targets.length > selected.length
          ? { state: 'partial', reason: '自动入篮上限 100 条；其余可手动复核', artifacts }
          : { state: 'succeeded', artifacts };
      },
      {
        optional: true,
        check: () => (input.keyword ? undefined : '未提供关键词；未自动挑选线索'),
        acceptPartial: ['parse'],
      },
    );
  }
  return definitions;
}
