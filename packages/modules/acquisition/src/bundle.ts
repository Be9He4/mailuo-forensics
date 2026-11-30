import {
  standaloneCollectorManifestTitle,
  standaloneCollectorReceiptName,
  type BundleRecord,
  type AttachmentRecord,
  type FileProgress,
  type AcquisitionRecord,
  type StandaloneCollectorReceipt,
} from '@contracts';
import type {
  AcquisitionRepository,
  CaseLookup,
  BundlePort,
  BundleFile,
  BundleSession,
} from '@domain/ports';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { AcquisitionService } from './service';
import { bundlePath, parseBundleManifest, type ManifestEntry } from './manifest';
import { parseStandaloneReceipt, verifyStandaloneBundle } from './standalone-bundle';
export class BundleImportService {
  constructor(
    private repository: AcquisitionRepository & CaseLookup,
    private files: BundlePort,
    private reports: AcquisitionService,
    private id: () => string,
    private now: () => string,
  ) {}
  create(caseId: string, path: string): BundleRecord {
    invariant(this.repository.getCase(caseId), 'CASE_NOT_FOUND', '案件不存在');
    const record: BundleRecord = {
      id: this.id(),
      caseId,
      sourcePath: path,
      startedAt: this.now(),
      state: 'running',
      manifestState: 'missing',
      exportWarnings: null,
      issues: [],
      total: 0,
      completed: 0,
    };
    this.repository.saveBundle(record);
    this.repository.saveCollectionRun({ id: record.id, caseId, origin: 'external' });
    return record;
  }
  get(caseId: string, id: string) {
    const record = this.repository.getBundle(caseId, id);
    invariant(record, 'BUNDLE_NOT_FOUND', '该案件下没有这个附件包');
    return { record, run: this.repository.getCollectionRun(caseId, id) };
  }
  async run(
    record: BundleRecord,
    signal: AbortSignal,
    publish: FileProgress,
    authoritativeReport?: AcquisitionRecord,
  ): Promise<BundleRecord> {
    let session: BundleSession | undefined,
      index = 0;
    let standalone = false;
    const failedCopies = new Map<string, unknown>();
    const saved = new Map<string, { destination: string; sha256: string; bytes: string }>();
    const save = (item: AttachmentRecord) => {
      this.repository.saveAttachment(item);
      record.completed++;
      this.repository.saveBundle(record);
      publish(String(record.completed), String(record.total), '附件包核验');
    };
    try {
      session = await this.files.open(record.caseId, record.id, record.sourcePath);
      record.destination = session.destination;
      const files = await session.enumerate(signal);
      record.issues.push(...session.issues);
      record.total = files.length;
      this.repository.saveBundle(record);
      const groups = new Map<string, BundleFile[]>();
      for (const file of files) {
        try {
          file.relativePath = bundlePath(file.relativePath);
          const key = file.relativePath.toLowerCase();
          groups.set(key, [...(groups.get(key) ?? []), file]);
        } catch (e) {
          record.issues.push(`${file.relativePath}：${errorMessage(e)}`);
        }
      }
      const copy = async (file: BundleFile) => {
        if (signal.aborted) throw new AppError('TASK_CANCELLED', '导入已取消');
        invariant(file.readable, 'BUNDLE_FILE', '不是可读取普通文件');
        bundlePath(file.relativePath);
        const key = file.relativePath.toLowerCase();
        if (saved.has(key)) return saved.get(key)!;
        if (failedCopies.has(key)) throw failedCopies.get(key);
        let result;
        try {
          result = await session!.copy(file, signal, (done, total, stage) =>
            publish(
              String(record.completed),
              String(record.total),
              `${file.relativePath}：${stage} ${done}/${total}`,
            ),
          );
        } catch (e) {
          failedCopies.set(key, e);
          throw e;
        }
        saved.set(key, result);
        return result;
      };
      let entries: ManifestEntry[] = [];
      const receiptFiles = groups.get(standaloneCollectorReceiptName);
      standalone = receiptFiles !== undefined;
      const manifestFiles = groups.get('manifest_sha256.txt');
      if (manifestFiles?.length === 1) {
        try {
          const m = await copy(manifestFiles[0]);
          const raw = await session.text(m.destination);
          standalone ||=
            raw.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] === standaloneCollectorManifestTitle;
          const parsed = parseBundleManifest(raw);
          entries = parsed.entries;
          record.issues.push(...parsed.issues);
          record.manifestState = parsed.issues.length ? 'failed' : 'verified';
        } catch (e) {
          if (signal.aborted) throw e;
          record.manifestState = 'failed';
          record.issues.push('清单读取失败：' + errorMessage(e));
        }
      } else record.issues.push('缺少唯一清单；附件无法核对预期值');
      let receipt: StandaloneCollectorReceipt | undefined;
      if (standalone) {
        invariant(!authoritativeReport, 'COLLECTOR_RECEIPT', '本机采集不能附带独立采集回执');
        invariant(
          record.manifestState === 'verified' &&
            receiptFiles?.length === 1 &&
            BigInt(receiptFiles[0].size) <= 2n * 1024n * 1024n,
          'COLLECTOR_RECEIPT',
          '独立采集包缺少唯一有效的清单或回执',
        );
        const file = await copy(receiptFiles[0]);
        receipt = parseStandaloneReceipt(await session.text(file.destination));
        invariant(
          receipt.outcome !== 'failed' && receipt.outcome !== 'cancelled',
          'COLLECTOR_OUTCOME',
          '独立采集未发布可导入报告：' + receipt.outcome,
        );
      }
      const reportFiles = groups.get('report.json');
      invariant(reportFiles?.length === 1, 'BUNDLE_REPORT', '包根目录缺少唯一的 report.json');
      const reportCopy = await copy(reportFiles[0]);
      if (authoritativeReport) {
        invariant(
          authoritativeReport.caseId === record.caseId &&
            authoritativeReport.sha256 === reportCopy.sha256,
          'BUNDLE_REPORT',
          '包内报告与 Worker 权威报告不一致',
        );
        record.reportId = authoritativeReport.id;
      } else if (!standalone) {
        record.reportId = (await this.reports.import(record.caseId, reportCopy.destination)).id;
      }
      this.repository.saveBundle(record);
      const warningsFiles = groups.get('export_warnings.json');
      if (warningsFiles?.length === 1) {
        try {
          const w = await copy(warningsFiles[0]);
          const value = JSON.parse((await session.text(w.destination)).replace(/^\uFEFF/, ''));
          invariant(
            Array.isArray(value.warnings) &&
              value.warnings.every((w: unknown) => typeof w === 'string'),
            'BUNDLE_WARNINGS',
            '导出警告结构异常',
          );
          record.exportWarnings = value.warnings;
        } catch (e) {
          if (signal.aborted) throw e;
          record.issues.push('导出警告读取失败：' + errorMessage(e));
        }
      } else record.issues.push('导出警告未知：旧包或缺少警告文件');
      const expected = new Map<string, ManifestEntry>();
      for (const entry of entries) {
        if (entry.key && !expected.has(entry.key)) expected.set(entry.key, entry);
        if (!entry.key || entry.error) {
          record.total++;
          save({
            bundleId: record.id,
            index: index++,
            relativePath: entry.path,
            expectedSize: entry.size,
            expectedSha256: entry.sha256,
            status: 'unsafe',
            error: entry.error,
          });
        }
      }
      let allVerified = true;
      for (const file of files) {
        if (signal.aborted) throw new AppError('TASK_CANCELLED', '导入已取消');
        const item: AttachmentRecord = {
          bundleId: record.id,
          index: index++,
          relativePath: file.relativePath,
          expectedSize: null,
          expectedSha256: null,
          status: 'failed',
        };
        try {
          const key = bundlePath(file.relativePath).toLowerCase(),
            entry = expected.get(key);
          item.expectedSize = entry?.ambiguous ? null : (entry?.size ?? null);
          item.expectedSha256 = entry?.ambiguous ? null : (entry?.sha256 ?? null);
          invariant(groups.get(key)?.length === 1, 'BUNDLE_DUPLICATE', '清单或文件目标重复／异常');
          const copied = await copy(file);
          item.destination = copied.destination;
          item.actualSha256 = copied.sha256;
          item.actualSize = copied.bytes;
          if (!entry && key === 'manifest_sha256.txt') {
            const ref = receipt?.artifacts.find((artifact) => artifact.relativePath === key);
            item.expectedSize = ref?.sizeBytes ?? null;
            item.expectedSha256 = ref?.sha256 ?? null;
            if (ref && (ref.sizeBytes !== copied.bytes || ref.sha256 !== copied.sha256)) {
              item.status = 'mismatch';
              item.error = '根清单大小或 SHA-256 与独立采集回执不匹配';
            } else item.status = 'control';
          } else if (!entry && standalone && key === standaloneCollectorReceiptName) {
            item.status = 'control';
          } else if (!entry) {
            item.status = 'unlisted';
            item.error = '文件未列入清单';
          } else if (entry.error) {
            item.status = 'mismatch';
            item.error = entry.error + '；已保留实际副本';
          } else if (
            BigInt(entry.size!) !== BigInt(copied.bytes) ||
            entry.sha256 !== copied.sha256
          ) {
            item.status = 'mismatch';
            item.error = '大小或 SHA-256 不匹配；已保留实际副本';
          } else item.status = 'verified';
        } catch (e) {
          if (signal.aborted) throw e;
          item.error = errorMessage(e);
        }
        if (!['verified', 'control'].includes(item.status)) allVerified = false;
        save(item);
      }
      for (const entry of entries)
        if (entry.key && !entry.error && !groups.has(entry.key)) {
          allVerified = false;
          record.total++;
          save({
            bundleId: record.id,
            index: index++,
            relativePath: entry.path,
            expectedSize: entry.size,
            expectedSha256: entry.sha256,
            status: 'missing',
            error: '清单文件缺失',
          });
        }
      if (!allVerified && record.manifestState !== 'missing') record.manifestState = 'failed';
      if (receipt) {
        invariant(
          allVerified && record.manifestState === 'verified' && record.issues.length === 0,
          'COLLECTOR_DIGEST',
          '独立采集包有未核验或不一致的文件；未导入报告',
        );
        const result = await verifyStandaloneBundle(
          receipt,
          expected,
          saved,
          (destination) => session!.text(destination),
          record.exportWarnings,
        );
        invariant(!signal.aborted, 'TASK_CANCELLED', '导入已取消');
        const imported = this.reports.importVerified(record.caseId, {
          raw: result.raw,
          name: 'report.json',
          sha256: reportCopy.sha256,
          sourcePath: reportCopy.destination,
        });
        record.reportId = imported.id;
        this.repository.saveCollectionRun({
          id: record.id,
          caseId: record.caseId,
          origin: 'standalone',
          collectorReceipt: receipt,
          diagnostics: result.diagnostics,
          executableSha256: receipt.worker.sha256,
          startedAt: receipt.startedAt,
          finishedAt: receipt.finishedAt,
          exitCode: receipt.exitCode,
          stdoutPath: saved.get('stdout.log')!.destination,
          stderrPath: saved.get('stderr.log')!.destination,
        });
      }
      record.state =
        allVerified &&
        record.manifestState === 'verified' &&
        record.exportWarnings !== null &&
        record.exportWarnings.length === 0 &&
        record.issues.length === 0
          ? 'complete'
          : 'partial';
    } catch (e) {
      record.state = signal.aborted ? 'cancelled' : 'failed';
      if (standalone && !signal.aborted) record.manifestState = 'failed';
      record.issues.push(errorMessage(e));
    } finally {
      try {
        await session?.close();
      } catch (e) {
        record.issues.push('释放临时会话失败：' + errorMessage(e));
        if (record.state === 'complete') record.state = 'partial';
      }
      record.finishedAt = this.now();
      this.repository.saveBundle(record);
    }
    return record;
  }
}
