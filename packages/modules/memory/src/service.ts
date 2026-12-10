import {
  memoryArtifact,
  memoryEngineDescriptor,
  memoryImageSummary,
  memoryRunRecord,
  type InvestigationCapture,
  type InvestigationLanding,
  type MemoryArtifact,
  type MemoryImageSummary,
  type MemoryIndex,
  type MemoryPage,
  type MemoryResult,
  type MemoryRunInput,
  type MemoryRunRecord,
  type MemoryTarget,
} from '@contracts';
import { AppError, errorMessage, invariant, MemoryEngineError } from '@domain/errors';
import type { CaseLookup, MemoryAnalysisPort, MemoryStorePort } from '@domain/ports';
import type { TaskService } from '@modules/tasks';

const active = (r: MemoryRunRecord) => r.state === 'queued' || r.state === 'running';
const published = (r: MemoryRunRecord) => r.state === 'succeeded' || r.state === 'partial';
const csvCell = (value: string) => '"' + value.replaceAll('"', '""') + '"';
type Output = { name: 'memory.csv' | 'memory.json'; content: string };

export class MemoryService<ExportReceipt = unknown> {
  private registrations = new Map<
    string,
    { controller: AbortController; done: Promise<unknown> }
  >();
  private running = new Map<string, { caseId: string; taskId?: string }>();
  private closed = false;

  constructor(
    private readonly cases: CaseLookup,
    private readonly engine: MemoryAnalysisPort,
    private readonly store: MemoryStorePort,
    private readonly tasks: Pick<TaskService, 'start' | 'cancel' | 'completion'>,
    private readonly write: (
      caseId: string,
      destination: string,
      id: string,
      output: Output,
    ) => Promise<ExportReceipt>,
    private readonly id: () => string,
    private readonly now: () => string,
    private readonly digest: (text: string) => string,
  ) {}

  async engines() {
    return (await this.engine.engines()).map((descriptor) =>
      memoryEngineDescriptor.parse(descriptor),
    );
  }

  list(caseId: string) {
    invariant(this.cases.getCase(caseId), 'CASE_NOT_FOUND', '案件不存在');
    return this.store.update(caseId, (doc) => {
      if (!doc.runs.some((r) => active(r) && !this.running.has(r.id))) return doc;
      return {
        ...doc,
        runs: doc.runs.map((r) =>
          active(r) && !this.running.has(r.id)
            ? {
                ...r,
                state: 'failed',
                finishedAt: this.now(),
                error: {
                  code: 'MEMORY_INTERRUPTED',
                  message: '上次应用退出前分析未完成；可新建运行，不续跑。',
                },
              }
            : r,
        ),
      };
    });
  }

  register(caseId: string, path: string, raw: boolean) {
    invariant(!this.closed, 'WORKSPACE_CLOSED', '工作区已关闭');
    invariant(!this.registrations.has(caseId), 'MEMORY_BUSY', '本案已有镜像正在登记');
    const controller = new AbortController();
    const done = this.registerFile(caseId, path, raw, controller.signal);
    this.registrations.set(caseId, { controller, done });
    return done.finally(() => this.registrations.delete(caseId));
  }

  private async registerFile(caseId: string, path: string, raw: boolean, signal: AbortSignal) {
    const existing = await this.list(caseId);
    invariant(existing.images.length < 128, 'MEMORY_LIMIT', '每案最多登记 128 份内存镜像');
    const checked = await this.engine.inspect(path, raw, signal);
    signal.throwIfAborted();
    const old = existing.images.find((r) => r.path === checked.path);
    if (old) {
      invariant(
        old.size === checked.size &&
          old.sha256 === checked.sha256 &&
          JSON.stringify(old.source) === JSON.stringify(checked.source),
        'MEMORY_SOURCE_CHANGED',
        '原位置已有不同身份的镜像；请保留原登记并以新位置登记',
      );
      if (old.format !== 'unknown' || checked.format !== 'raw') return old;
      const image = memoryImageSummary.parse({ ...old, ...checked });
      await this.store.update(caseId, (doc) => ({
        ...doc,
        images: doc.images.map((r) => (r.id === old.id ? image : r)),
      }));
      return image;
    }
    const image = memoryImageSummary.parse({
      ...checked,
      id: this.id(),
      caseId,
      registeredAt: this.now(),
    });
    await this.store.update(caseId, (doc) => ({ ...doc, images: [image, ...doc.images] }));
    return image;
  }

  async start(caseId: string, imageId: string, input: MemoryRunInput) {
    invariant(!this.closed, 'WORKSPACE_CLOSED', '工作区已关闭');
    invariant(
      ![...this.running.values()].some((r) => r.caseId === caseId),
      'MEMORY_BUSY',
      '本案已有内存分析运行，请先等待或取消',
    );
    const id = this.id();
    const running: { caseId: string; taskId?: string } = { caseId };
    this.running.set(id, running);
    try {
      const doc = await this.list(caseId);
      const image = doc.images.find((row) => row.id === imageId);
      invariant(image, 'MEMORY_IMAGE_NOT_FOUND', '镜像未在本案登记');
      invariant(doc.runs.length < 1000, 'MEMORY_LIMIT', '内存工作区最多保存 1000 次运行');
      const engine =
        input.plugin === 'ioc-scan'
          ? 'builtin'
          : input.plugin === 'vmk-scan'
            ? 'lovelycarve-lc107'
            : 'volatility3';
      const queued = memoryRunRecord.parse({
        id,
        caseId,
        imageId,
        input,
        engine,
        queuedAt: this.now(),
        state: 'queued',
        engineVersion: null,
        pluginName: null,
        pluginVersion: null,
        count: 0,
        warnings: [],
        error: null,
        availability: null,
        startedAt: null,
        finishedAt: null,
      });
      await this.store.update(caseId, (current) => ({
        ...current,
        runs: [queued, ...current.runs],
      }));
      invariant(!this.closed, 'WORKSPACE_CLOSED', '工作区已关闭');
      let outcome: 'succeeded' | 'partial' | 'cancelled' = 'succeeded';
      const task = this.tasks.start(
        '离线内存分析 · ' + input.plugin,
        async (signal) => {
          const terminal = await this.execute(queued, image, signal);
          if (terminal.error) throw new AppError(terminal.error.code, terminal.error.message);
          invariant(
            terminal.state === 'succeeded' ||
              terminal.state === 'partial' ||
              terminal.state === 'cancelled',
            'MEMORY_ANALYSIS_FAILED',
            '分析未达到有效终态',
          );
          outcome = terminal.state;
          return id;
        },
        caseId,
        true,
        undefined,
        { outcome: () => outcome },
      );
      running.taskId = task.id;
      void this.tasks
        .completion(task.id)
        .finally(() => this.running.delete(id))
        .catch(() => {});
      return queued;
    } catch (error) {
      this.running.delete(id);
      // A queued entry, if already persisted but not admitted, is reported as interrupted on read.
      throw error;
    }
  }

  private save(run: MemoryRunRecord) {
    return this.store.update(run.caseId, (doc) => ({
      ...doc,
      runs: doc.runs.map((old) => (old.id === run.id ? run : old)),
    }));
  }

  private async execute(queued: MemoryRunRecord, image: MemoryImageSummary, signal: AbortSignal) {
    let run = queued;
    let terminal: MemoryRunRecord;
    try {
      signal.throwIfAborted();
      run = { ...queued, state: 'running', startedAt: this.now() };
      await this.save(run);
      const output = await this.engine.run(image, run.input, signal);
      signal.throwIfAborted();
      const rows = output.rows.map(({ limitation, ...row }, index) =>
        memoryArtifact.parse({
          ...row,
          target: {
            kind: 'memory-artifact',
            imageId: image.id,
            runId: run.id,
            rowIndex: String(index),
          },
          ref: {
            basis: row.fileOffset === undefined ? 'logical-only' : 'physical-ranges',
            origin: run.id,
            nodeId: image.id,
            table: run.input.plugin,
            rowIndex: String(index),
            displayPath: image.path,
            recordKeys: {
              imageSha256: image.sha256,
              ...(row.virtualAddress !== undefined ? { virtualAddress: row.virtualAddress } : {}),
              ...(row.physicalAddress !== undefined
                ? { physicalAddress: row.physicalAddress }
                : {}),
              ...(row.engineOffset !== undefined ? { engineOffset: row.engineOffset } : {}),
              ...(row.rawTreePath ? { rendererTreePath: row.rawTreePath.join('.') } : {}),
              pluginName: output.pluginName,
              engineVersion: output.engineVersion,
              ...(output.pluginVersion ? { pluginVersion: output.pluginVersion } : {}),
            },
            limitation:
              limitation ?? (row.fileOffset === undefined ? '无可验证的镜像文件范围。' : undefined),
            ranges:
              row.fileOffset === undefined
                ? undefined
                : [{ offset: row.fileOffset, length: row.byteLength, unit: 'bytes' }],
          },
        }),
      );
      signal.throwIfAborted();
      terminal = {
        ...run,
        engineVersion: output.engineVersion,
        pluginName: output.pluginName,
        pluginVersion: output.pluginVersion,
        count: rows.length,
        warnings: output.warnings,
        finishedAt: this.now(),
        availability: 'available',
        state: output.partial ? 'partial' : 'succeeded',
      };
      // Commit point: once a verified complete artifact begins publication the outcome is final.
      await this.store.writeResult({ version: 1, run: terminal, rows });
    } catch (error) {
      const code = error instanceof AppError ? error.code : 'MEMORY_ANALYSIS_FAILED';
      const unavailable =
        code === 'MEMORY_SYMBOLS_UNAVAILABLE' || code === 'MEMORY_ENGINE_UNAVAILABLE';
      const message = errorMessage(error).slice(0, 4096) || '内存分析失败';
      terminal = signal.aborted
        ? { ...run, state: 'cancelled', finishedAt: this.now() }
        : {
            ...run,
            state: 'failed',
            finishedAt: this.now(),
            availability: unavailable ? 'unavailable' : null,
            ...(error instanceof MemoryEngineError ? error.provenance : {}),
            warnings: unavailable ? [message] : [],
            error: { code, message },
          };
    }
    await this.save(terminal);
    return terminal;
  }

  async cancel(caseId: string, runId: string) {
    const run = this.requireRun(await this.list(caseId), runId);
    const taskId = this.running.get(runId)?.taskId;
    if (active(run) && taskId) this.tasks.cancel(taskId);
    return run;
  }

  private requireRun(doc: MemoryIndex, runId: string) {
    const run = doc.runs.find((row) => row.id === runId);
    invariant(run, 'MEMORY_RUN_NOT_FOUND', '分析运行不在本案');
    return run;
  }

  async page(caseId: string, runId: string, page: number, size: number): Promise<MemoryPage> {
    const doc = await this.list(caseId);
    const run = this.requireRun(doc, runId);
    const items = published(run)
      ? (await this.readResult(run, doc.images.find((i) => i.id === run.imageId)!)).rows
      : [];
    return { run, total: run.count, items: items.slice(page * size, (page + 1) * size) };
  }

  async *synthesisResults(
    caseId: string,
    signal?: AbortSignal,
  ): AsyncGenerator<{ image: MemoryImageSummary; result: MemoryResult }> {
    const doc = await this.list(caseId);
    const byImage = new Map(doc.images.map((i) => [i.id, i]));
    for (const run of doc.runs) {
      signal?.throwIfAborted();
      if (!published(run) || run.input.plugin === 'vmk-scan') continue;
      const image = byImage.get(run.imageId)!;
      yield { image, result: await this.readResult(run, image) };
    }
  }

  private async readResult(run: MemoryRunRecord, image: MemoryImageSummary) {
    const result = await this.store.readResult(run);
    invariant(
      result.rows.every(
        (row) =>
          row.ref.displayPath === image.path &&
          row.ref.recordKeys?.imageSha256 === image.sha256 &&
          (row.fileOffset === undefined ||
            BigInt(row.fileOffset) + BigInt(row.byteLength!) <= BigInt(image.size)),
      ),
      'MEMORY_STORE_CORRUPT',
      '内存分析产物引用的镜像身份或字节区间不匹配',
    );
    return result;
  }

  async resolve(
    caseId: string,
    target: MemoryTarget,
  ): Promise<{ capture: InvestigationCapture; landing: InvestigationLanding }> {
    const doc = await this.list(caseId);
    const run = this.requireRun(doc, target.runId);
    const image = doc.images.find((i) => i.id === target.imageId && i.id === run.imageId);
    invariant(
      image && published(run),
      'MEMORY_ARTIFACT_NOT_FOUND',
      '该内存记录不在已保存的分析结果中',
    );
    const { rows } = await this.readResult(run, image);
    const artifact = rows.find((row) => row.target.rowIndex === target.rowIndex);
    invariant(artifact, 'MEMORY_ARTIFACT_NOT_FOUND', '该内存分析行不存在');
    const detail = JSON.stringify(artifact.fields);
    return {
      capture: {
        title: artifact.title,
        summary: detail.slice(0, 16384),
        evidenceId: null,
        evidenceLabel: '离线内存镜像 · ' + image.name,
        volumeId: null,
        volumeLabel: null,
        ref: artifact.ref,
        sourceDigest: this.digest(memoryDigestInput(image, run, artifact)),
        size: artifact.byteLength ?? null,
        times: memoryTimes(artifact).map(([role, original]) => ({
          role,
          original,
          display: null,
          unit: 'source-text',
          basis: '离线内存镜像解析行的原始时间字段',
        })),
      },
      landing: { kind: 'memory-artifact', target: artifact.target, artifact },
    };
  }

  async export(caseId: string, runId: string, destination: string, format: 'csv' | 'json') {
    const doc = await this.list(caseId);
    const run = this.requireRun(doc, runId);
    invariant(published(run), 'MEMORY_EXPORT_UNAVAILABLE', '仅可导出成功或部分完成的分析');
    const image = doc.images.find((i) => i.id === run.imageId)!;
    const result = await this.readResult(run, image);
    const metadata = JSON.stringify({ image, run });
    const fields = [
      'row',
      'title',
      'fileOffset',
      'byteLength',
      'virtualAddress',
      'physicalAddress',
      'engineOffset',
      'rawTreePath',
      'fields',
      'sourceRef',
      'imageAndRun',
    ];
    const csv = () =>
      fields.join(',') +
      '\r\n' +
      [
        ['', '', '', '', '', '', '', '', '', '', metadata],
        ...result.rows.map((row) => [
          row.target.rowIndex,
          /^\s*[=+\-@\t\r]/.test(row.title) ? "'" + row.title : row.title,
          row.fileOffset ?? '',
          row.byteLength ?? '',
          row.virtualAddress ?? '',
          row.physicalAddress ?? '',
          row.engineOffset ?? '',
          JSON.stringify(row.rawTreePath ?? null),
          JSON.stringify(row.fields),
          JSON.stringify(row.ref),
          '',
        ]),
      ]
        .map((line) => line.map(csvCell).join(','))
        .join('\r\n') +
      '\r\n';
    return this.write(
      caseId,
      destination,
      this.id(),
      format === 'json'
        ? { name: 'memory.json', content: JSON.stringify({ ...result, image }, null, 2) + '\n' }
        : { name: 'memory.csv', content: csv() },
    );
  }

  async close() {
    this.closed = true;
    const registrations = [...this.registrations.values()];
    registrations.forEach(({ controller }) => controller.abort());
    await Promise.allSettled(registrations.map(({ done }) => done));
  }
}

export function memoryTimes(row: MemoryArtifact): [string, string][] {
  return Object.entries(row.fields).filter(
    (pair): pair is [string, string] =>
      /^(?:CreateTime|Created|CreatedTime|ExitTime|LoadTime|LastWriteTime|LastWrite)$/i.test(
        pair[0],
      ) &&
      typeof pair[1] === 'string' &&
      !!pair[1].trim() &&
      pair[1].length <= 8192,
  );
}

export function memoryDigestInput(
  image: MemoryImageSummary,
  run: MemoryRunRecord,
  artifact: MemoryArtifact,
) {
  return JSON.stringify([image.sha256, run, artifact]);
}
