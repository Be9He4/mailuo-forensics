import type {
  DirectoryPort,
  EvidenceRepository,
  CaseLookup,
  NativeEvidencePort,
} from '@domain/ports';
import { AppError, invariant } from '@domain/errors';
import type { EvidenceRecord, SourceFingerprint, TimezoneScope } from '@contracts';
import { fingerprintKey } from '@domain/source-fingerprint';

export class EvidenceService {
  constructor(
    private readonly repository: EvidenceRepository & CaseLookup,
    private readonly directories: DirectoryPort,
    private readonly id: () => string,
    private readonly now: () => string,
    private readonly native: NativeEvidencePort,
  ) {}
  nativeExport<R extends import('@contracts').NativeExportRequest>(
    request: R,
    signal?: AbortSignal,
  ) {
    const record = this.require(request.evidenceId);
    if (record.kind !== 'native' || !this.native.nativeExport)
      throw new AppError('NOT_NATIVE', '此操作需要原生检材');
    return this.native.nativeExport(record, request, signal);
  }
  async addDirectory(caseId: string, path: string): Promise<EvidenceRecord> {
    if (!this.repository.getCase(caseId)) throw new AppError('CASE_NOT_FOUND', '案件不存在');
    const source = await this.directories.register(path);
    const existing = this.repository
      .listEvidence()
      .find((item) => item.caseId === caseId && item.sourcePath === source.root);
    if (existing?.detachedAt) {
      this.validateRestore(existing, 'directory', source.sourceFingerprint);
      return this.restore(existing);
    }
    if (existing) return existing;
    const record: EvidenceRecord = {
      id: this.id(),
      caseId,
      name: source.name,
      sourcePath: source.root,
      kind: 'directory',
      createdAt: this.now(),
      sourceFingerprint: source.sourceFingerprint,
    };
    this.repository.insertEvidence(record);
    return record;
  }
  async addNative(caseId: string, path: string): Promise<EvidenceRecord> {
    if (!this.repository.getCase(caseId)) throw new AppError('CASE_NOT_FOUND', '案件不存在');
    const source = await this.native.register(path);
    const existing = this.repository
      .listEvidence()
      .find((item) => item.caseId === caseId && item.sourcePath === source.root);
    if (existing && existing.kind !== 'native')
      throw new AppError('EVIDENCE_CONFLICT', '此源已通过目录适配器登记，请在另一案件验证原生入口');
    if (existing?.detachedAt) this.validateRestore(existing, 'native', source.sourceFingerprint);
    const record: EvidenceRecord = existing ?? {
      id: this.id(),
      caseId,
      name: source.name,
      sourcePath: source.root,
      kind: 'native',
      createdAt: this.now(),
      sourceFingerprint: source.sourceFingerprint,
    };
    const ready = existing ? await this.withFingerprint(record) : record;
    await this.native.open(ready);
    try {
      if (!existing) this.repository.insertEvidence(record);
      return existing?.detachedAt ? this.restore(existing) : ready;
    } catch (error) {
      await this.native.release(record.id);
      throw error;
    }
  }
  private validateRestore(
    record: EvidenceRecord,
    kind: EvidenceRecord['kind'],
    current?: SourceFingerprint,
  ) {
    if (record.kind !== kind) throw new AppError('EVIDENCE_CONFLICT', '请用原登记方式恢复此检材');
    if (!record.sourceFingerprint || !current)
      throw new AppError('EVIDENCE_IDENTITY_UNKNOWN', '缺少可核对的源身份，不能把新来源接到旧历史');
    if (fingerprintKey(record.sourceFingerprint) !== fingerprintKey(current))
      throw new AppError('SOURCE_CHANGED', '此路径的检材身份已变化，不能恢复原登记');
  }
  private restore(record: EvidenceRecord) {
    this.repository.setEvidenceDetachedAt(record.id, null);
    return this.require(record.id);
  }
  async detach(caseId: string, id: string) {
    const record = this.require(id);
    if (record.caseId !== caseId) throw new AppError('CASE_EVIDENCE', '检材不属于此案件');
    if (record.detachedAt) return record;
    if (record.kind === 'native') {
      if (this.native.closeCase) await this.native.closeCase(record);
      else await this.native.release(id);
    }
    this.repository.setEvidenceDetachedAt(id, this.now());
    return this.require(id);
  }
  async closeNative(id: string) {
    const record = this.require(id);
    if (record.kind !== 'native') throw new AppError('NOT_NATIVE', '此检材不属于原生引擎');
    await this.native.release(id);
    return { evidenceId: id, closed: true };
  }
  require(id: string): EvidenceRecord {
    const result = this.repository.getEvidence(id);
    if (!result) throw new AppError('EVIDENCE_NOT_FOUND', '检材不存在');
    return result;
  }
  private async withFingerprint(record: EvidenceRecord): Promise<EvidenceRecord> {
    if (record.kind === 'native' && !record.sourceFingerprint) {
      const source = await this.native.register(record.sourcePath);
      this.repository.initializeEvidenceFingerprint(record.id, {
        ...source.sourceFingerprint,
        origin: 'legacy',
      });
      return this.require(record.id);
    }
    return record;
  }
  prepared(id: string): Promise<EvidenceRecord> {
    return this.withFingerprint(this.require(id));
  }
  async list(id: string, path: string, page: number, pageSize: number, cursor?: string | null) {
    const record = await this.withFingerprint(this.require(id));
    return record.kind === 'native'
      ? this.native.list(record, path, page, pageSize, cursor)
      : this.directories.list(record.sourcePath, path, page, pageSize);
  }
  async preview(id: string, path: string, offset: string, length: number) {
    const record = await this.withFingerprint(this.require(id));
    return record.kind === 'native'
      ? this.native.preview(record, path, offset, length)
      : this.directories.preview(record.sourcePath, path, offset, length);
  }
  async pluginAnalysis<R extends import('@contracts').PluginAnalysisRequest>(request: R) {
    const record = this.require(request.evidenceId);
    if (record.kind !== 'native') throw new AppError('NOT_NATIVE', '插件分析需要原生检材');
    if (!this.native.pluginAnalysis)
      throw new AppError('PLUGIN_UNSUPPORTED', '此原生适配器不支持插件分析');
    return this.native.pluginAnalysis(record, request);
  }
  requireRaidCryptoSource(caseId: string, id: string) {
    const record = this.require(id);
    if (record.caseId !== caseId) throw new AppError('CASE_EVIDENCE', '来源检材不属于当前案件');
    if (record.detachedAt) throw new AppError('EVIDENCE_DETACHED', '来源检材已移除登记');
    if (record.kind !== 'native' || record.sourceFingerprint?.kind !== 'file')
      throw new AppError('NATIVE_FILE_REQUIRED', '请选择指纹已登记的原生普通文件');
    return record;
  }
  raidCrypto<R extends import('@contracts').RaidCryptoRequest>(
    request: R,
    sourceIds: string[] = [],
    signal?: AbortSignal,
  ) {
    const owner = this.require(request.evidenceId);
    const record = this.requireRaidCryptoSource(owner.caseId, owner.id);
    const sources = [...new Set(sourceIds)].map((id) =>
      this.requireRaidCryptoSource(owner.caseId, id),
    );
    if (!this.native.raidCrypto)
      throw new AppError('RAID_CRYPTO_UNSUPPORTED', '原生 RAID 与加密卷接口不可用');
    return this.native.raidCrypto(record, request, sources, signal);
  }
  inspectTools<R extends import('@contracts').EvidenceInspectRequest>(request: R) {
    const record = this.require(request.evidenceId);
    if (record.kind !== 'native') throw new AppError('NOT_NATIVE', '检材检视需要原生检材');
    if (!this.native.inspectTools)
      throw new AppError('INSPECT_UNSUPPORTED', '此原生适配器不支持检材检视');
    return this.native.inspectTools(record, request);
  }
  caseFacts<R extends import('@contracts').CaseFactsRequest>(request: R) {
    const record = this.require(request.evidenceId);
    if (record.kind !== 'native') throw new AppError('NOT_NATIVE', '案件事实需要原生检材');
    if (!this.native.caseFacts)
      throw new AppError('CASE_FACTS_UNSUPPORTED', '此原生适配器不支持案件事实');
    return this.native.caseFacts(record, request);
  }
  requireBrowseTools(id: string) {
    const record = this.require(id);
    if (record.kind !== 'native' || !this.native.browseTools)
      throw new AppError('NOT_NATIVE', '此操作需要原生检材');
    return record;
  }
  browseTools<R extends import('@contracts').BrowseToolsRequest>(request: R) {
    return this.native.browseTools!(this.requireBrowseTools(request.evidenceId), request);
  }
  requireFilesystemForensics(id: string) {
    const record = this.require(id);
    if (record.kind !== 'native' || !this.native.filesystemForensics)
      throw new AppError('NOT_NATIVE', '文件系统取证需要已打开的原生检材');
    return record;
  }
  async filesystemForensics<R extends import('@contracts').FilesystemForensicsRequest>(request: R) {
    const record = this.requireFilesystemForensics(request.evidenceId);
    return this.native.filesystemForensics!(record, request);
  }
  async timezonesGet(id: string) {
    const record = this.require(id);
    if (record.kind !== 'native' || !this.native.timezonesGet)
      throw new AppError('NOT_NATIVE', '显示时区设置需要原生检材');
    return this.native.timezonesGet(record);
  }
  async timezonesSet(id: string, zone: string, scope?: TimezoneScope) {
    const record = this.require(id);
    if (record.kind !== 'native' || !this.native.timezonesSet)
      throw new AppError('NOT_NATIVE', '显示时区设置需要原生检材');
    return this.native.timezonesSet(record, zone, scope);
  }
  async investigationFile(
    id: string,
    path: string,
  ): Promise<{
    node: import('@contracts').FileRecord;
    identity?: string;
    displayPath?: string;
    volumeLabel?: string;
  }> {
    const record = await this.prepared(id);
    if (record.kind === 'native') {
      invariant(
        typeof this.native.investigationFile === 'function',
        'FILE_REFERENCE_UNAVAILABLE',
        '此引擎不支持文件引用',
      );
      return this.native.investigationFile(record, path);
    }
    invariant(
      typeof this.directories.reference === 'function',
      'FILE_REFERENCE_UNAVAILABLE',
      '此目录读取器不支持文件引用',
    );
    return this.directories.reference(record.sourcePath, path);
  }
  async fileMetadata(id: string, path: string) {
    const record = this.require(id);
    if (record.kind !== 'native' || !this.native.fileMetadata)
      throw new AppError('NOT_NATIVE', '此文件属性入口需要原生检材');
    return this.native.fileMetadata(record, path);
  }
  async structuredPreview(
    id: string,
    path: string,
    request: import('@contracts').StructuredPreviewRequest,
  ) {
    const record = await this.withFingerprint(this.require(id));
    if (record.kind !== 'native' || !this.native.structuredPreview)
      throw new AppError('UNSUPPORTED_OPERATION', '结构化预览需要登记原生检材并选择文件');
    return this.native.structuredPreview(record, path, request);
  }
  async csv(id: string, path: string, delimiter: string) {
    const record = await this.withFingerprint(this.require(id));
    if (record.kind !== 'native' || !this.native.csv)
      throw new AppError('UNSUPPORTED_OPERATION', 'CSV结构化预览需要登记原生检材并选择文件');
    return this.native.csv(record, path, delimiter);
  }
  async realm<O extends import('@contracts').RealmReadOptions>(
    id: string,
    path: string,
    options: O,
  ) {
    const record = await this.withFingerprint(this.require(id));
    if (record.kind !== 'native' || !this.native.realm)
      throw new AppError('UNSUPPORTED_OPERATION', 'Realm 分析需要通过原生检材入口登记并选择文件');
    return this.native.realm(record, path, options);
  }
  async bcp<R extends import('@contracts').BcpReadRequest>(id: string, request: R) {
    const e = await this.withFingerprint(this.require(id));
    if (e.kind !== 'native' || !this.native.bcp)
      throw new AppError('UNSUPPORTED_OPERATION', 'BCP需要通过原生目录检材入口登记根目录');
    return this.native.bcp(e, request);
  }
  async sqlite<O extends import('@contracts').SqliteReadOptions>(
    id: string,
    path: string,
    options: O,
  ) {
    const record = await this.withFingerprint(this.require(id));
    if (record.kind !== 'native' || !this.native.sqlite)
      throw new AppError('UNSUPPORTED_OPERATION', 'SQLite 分析需要通过原生检材入口登记并选择文件');
    return this.native.sqlite(record, path, options);
  }
  hash(
    id: string,
    path: string,
    signal: AbortSignal,
    progress: (value: string, total: string) => void,
  ) {
    const record = this.require(id);
    if (record.kind === 'native')
      throw new AppError(
        'UNSUPPORTED_OPERATION',
        '原生文件哈希尚未接入，不能将节点 ID 当作宿主路径',
      );
    return this.directories.hash(record.sourcePath, path, signal, progress);
  }
}
