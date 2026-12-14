/** Independent SQLite oracle: no Repository or delivery projection imports. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
function sourceJson(text: string): any {
  return JSON.parse(text, (_key, value, context?: { source?: string }) => {
    if (
      typeof value === 'number' &&
      (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
    ) {
      assert(context?.source, 'oracle runtime must preserve exact numeric literals');
      return context.source;
    }
    return value;
  });
}
function htmlText(text: string) {
  const entities: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
  };
  return text.replace(/&amp;|&lt;|&gt;|&quot;|&#39;/g, (value) => entities[value]);
}
function compareProjection(actual: any, source: any, path: string, subset = false) {
  if (Array.isArray(actual)) {
    assert(Array.isArray(source), path);
    assert.equal(actual.length, source.length, path);
    actual.forEach((item, index) =>
      compareProjection(item, source[index], `${path}/${index}`, subset),
    );
  } else if (actual && typeof actual === 'object') {
    assert(source && typeof source === 'object' && !Array.isArray(source), path);
    if (!subset)
      for (const key of Object.keys(source)) {
        if (!['raw', 'baseline', 'contextText', 'content', 'hits'].includes(key))
          assert(Object.hasOwn(actual, key), `${path}/${key}: omitted source field`);
      }
    for (const [key, value] of Object.entries(actual)) {
      assert(Object.hasOwn(source, key), `${path}/${key}: fabricated field`);
      compareProjection(value, source[key], `${path}/${key}`, subset);
    }
  } else assert.deepEqual(actual, source, path);
}
export async function auditDelivery(database: string, directory: string) {
  const summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  assert.equal(manifest.snapshotId, summary.snapshotId);
  assert.equal(manifest.caseId, summary.caseId);
  assert.equal(manifest.generatedAt, summary.generatedAt);
  assert.deepEqual((await readdir(directory)).sort(), [
    'manifest.json',
    'summary.html',
    'summary.json',
  ]);
  const html = await readFile(join(directory, 'summary.html'), 'utf8');
  assert(html.includes(summary.snapshotId));
  assert(!/<script|<a\s|<iframe|\ssrc=/i.test(html));
  const htmlEntries = Array.from(
    html.matchAll(/<article><pre>([\s\S]*?)<\/pre><\/article>/g),
    (m) => sourceJson(htmlText(m[1])),
  );
  assert.deepEqual(
    htmlEntries,
    Object.values(summary.sections).flat(),
    'HTML entries must match the JSON snapshot',
  );
  const preBlocks = Array.from(html.matchAll(/<pre>([\s\S]*?)<\/pre>/g), (m) =>
    sourceJson(htmlText(m[1])),
  );
  assert.deepEqual(preBlocks.at(-2), summary.capabilityGaps, 'HTML capability gaps differ');
  assert.deepEqual(preBlocks.at(-1), summary.tool, 'HTML tool identity differs');
  const [major, minor, patch] = String(summary.tool.version ?? '')
    .split('.')
    .map(Number);
  if (major > 0 || (major === 0 && (minor > 9 || (minor === 9 && patch >= 4)))) {
    for (const marker of ['EvtNext', 'BITS', '错误数量不证明采集完整性'])
      assert(
        summary.capabilityGaps.some((g: string) => g.includes(marker)),
        `missing confirmed collector limitation: ${marker}`,
      );
  }
  assert.deepEqual(
    manifest.files.map((f: any) => f.name).sort(),
    ['summary.html', 'summary.json'],
    'manifest must list both and only summary files',
  );
  for (const f of manifest.files) {
    const bytes = await readFile(join(directory, f.name));
    assert.equal(f.sha256, sha(bytes));
    assert.equal(f.bytes, String(bytes.length));
  }
  const db = new DatabaseSync(database, { readOnly: true });
  const expected = new Map<string, { hash: string; data: any; raw?: string }>();
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
    const caseId = summary.caseId;
    assert(['1.0.0', '1.1.0'].includes(summary.formatVersion), 'unknown summary version');
    assert.equal(manifest.formatVersion, summary.formatVersion, 'manifest version differs');
    const v2 = summary.formatVersion === '1.1.0';
    const rowEncoding = v2 ? 'sql-row-json-v2' : 'sql-row-json-v1';
    for (const [table, query, rowJson] of [
      [
        'cases',
        v2
          ? 'SELECT id,name,createdAt,archivedAt FROM cases WHERE id=?'
          : 'SELECT id,name,createdAt FROM cases WHERE id=?',
        true,
      ],
      [
        'evidence',
        v2
          ? 'SELECT id,caseId,name,sourcePath,kind,createdAt,sourceFingerprint,detachedAt FROM evidence WHERE caseId=?'
          : 'SELECT id,caseId,name,sourcePath,kind,createdAt,sourceFingerprint FROM evidence WHERE caseId=?',
        true,
      ],
      ['file_operations', 'SELECT id,record FROM file_operations WHERE caseId=?', false],
      [
        'evidence_operations',
        'SELECT o.id,o.record FROM evidence_operations o WHERE o.evidenceId IN (SELECT id FROM evidence WHERE caseId=?)',
        false,
      ],
      [
        'search_runs',
        'SELECT s.id,s.record FROM search_runs s WHERE s.evidenceId IN (SELECT id FROM evidence WHERE caseId=?)',
        false,
      ],
      ['acquisitions', 'SELECT id,record,raw FROM acquisitions WHERE caseId=?', false],
      ['collection_jobs', 'SELECT id,record FROM collection_jobs WHERE caseId=?', false],
      ['acquisition_runs', 'SELECT id,record FROM acquisition_runs WHERE caseId=?', false],
      ['acquisition_bundles', 'SELECT id,record FROM acquisition_bundles WHERE caseId=?', false],
      [
        'acquisition_attachments',
        "SELECT bundleId || ':' || rowIndex AS id,record FROM acquisition_attachments WHERE bundleId IN (SELECT id FROM acquisition_bundles WHERE caseId=?)",
        false,
      ],
    ] as const) {
      for (const row of db.prepare(query).all(caseId))
        expected.set(`${table}/${String(row.id)}`, {
          hash: sha(rowJson ? JSON.stringify(row) : String(row.record)),
          data: rowJson ? sourceJson(JSON.stringify(row)) : sourceJson(String(row.record)),
          ...(row.raw === undefined ? {} : { raw: String(row.raw) }),
        });
    }
    const baselines = new Set<string>();
    for (const { data } of expected.values())
      if (data.baselineRef && !baselines.has(data.baselineRef)) {
        const record = db
          .prepare('SELECT record FROM operation_baselines WHERE id=?')
          .get(data.baselineRef)?.record;
        assert(
          typeof record === 'string' && sha(record) === data.baselineRef,
          'missing or changed operation baseline',
        );
        baselines.add(data.baselineRef);
      }
    const seen = new Set<string>();
    const states: Record<string, number> = {};
    const expectedSections: Record<string, string> = {
      cases: 'case',
      evidence: 'evidence',
      file_operations: 'fileOperations',
      search_runs: 'searches',
      acquisitions: 'reports',
      collection_jobs: 'collections',
      acquisition_runs: 'collections',
      acquisition_bundles: 'bundles',
      acquisition_attachments: 'attachments',
    };
    for (const [section, entries] of Object.entries(summary.sections) as [string, any[]][]) {
      assert.equal(summary.counts[section], entries.length);
      for (const e of entries) {
        const key = `${e.reference.table}/${e.reference.id}`,
          row = expected.get(key);
        assert(row, key);
        assert.equal(e.reference.recordSha256, row.hash);
        assert.equal(
          e.reference.encoding,
          ['cases', 'evidence'].includes(e.reference.table) ? rowEncoding : 'stored-utf8',
        );
        if (section === 'gaps' && e.state === 'gap') continue;
        if (section === 'batches') continue; // Derived group rows reference their constituent file operations.
        const original = row.data;
        const wantedSection =
          e.reference.table === 'evidence_operations'
            ? original.mode === 'directory-export'
              ? 'directoryExports'
              : original.mode === 'evidence-hash' && original.scope === 'source-file'
                ? 'physicalHashes'
                : original.mode === 'evidence-hash' && original.scope === 'logical-disk'
                  ? 'logicalHashes'
                  : 'gaps'
            : expectedSections[e.reference.table];
        assert.equal(section, wantedSection, `${key}: wrong scope/section`);
        if (original.mode === 'evidence-hash')
          assert.equal(
            e.data.hashScope,
            original.scope === 'source-file'
              ? '物理源文件字节'
              : original.scope === 'logical-disk'
                ? '原始逻辑磁盘字节（加密分区仍为密文）'
                : '未知范围；未认定为任一整检材哈希',
            `${key}: scope label changed`,
          );
        if (e.reference.table === 'file_operations') {
          assert.equal(e.data.algorithm, 'SHA-256');
          assert.equal(e.data.hashScope, '单文件／记录来源视图');
        }
        assert(!seen.has(key), `${key}: duplicate source record`);
        seen.add(key);
        const source = { ...original };
        if (e.reference.table === 'evidence' && typeof source.sourceFingerprint === 'string')
          source.sourceFingerprint = sourceJson(source.sourceFingerprint);
        if (v2 && e.reference.table === 'evidence')
          assert.equal(
            e.data.registrationStatus,
            source.detachedAt === null ? '已登记' : '已移除登记',
          );
        if (v2 && e.reference.table === 'cases')
          assert.equal(e.data.archiveStatus, source.archivedAt === null ? '未归档' : '已归档');
        const required = [
          'detachedAt',
          'archivedAt',
          'baselineRef',
          'id',
          'caseId',
          'evidenceId',
          'sourcePath',
          'destination',
          'relativePath',
          'bundleId',
          'index',
          'startedAt',
          'finishedAt',
          'createdAt',
          'name',
          'hostname',
          'mode',
          'scope',
          'sourceFingerprint',
          'state',
          'status',
          'error',
          'errorCode',
          'view',
          'nodeId',
          'batch',
          'result',
          'context',
          'sha256',
          'expectedSize',
          'actualSize',
          'expectedSha256',
          'actualSha256',
          'reportId',
          'manifestState',
          'exportWarnings',
          'issues',
        ];
        for (const field of required)
          if (Object.hasOwn(source, field))
            assert(Object.hasOwn(e.data, field), `${key}: omitted ${field}`);
        for (const [field, value] of Object.entries(e.data))
          if (Object.hasOwn(source, field))
            compareProjection(
              value,
              source[field],
              `${key}/${field}`,
              e.reference.table === 'search_runs' && field === 'summary',
            );
        if (e.reference.table === 'search_runs' && Array.isArray(source.summary?.indexes)) {
          assert(Array.isArray(e.data.summary?.indexes), `${key}: missing index summaries`);
          for (const [index, native] of source.summary.indexes.entries())
            for (const field of [
              'imageId',
              'volumeKey',
              'indexed',
              'stale',
              'truncated',
              'builtAt',
              'entryCount',
              'sourceVolumeSize',
            ]) {
              if (Object.hasOwn(native, field))
                assert(
                  Object.hasOwn(e.data.summary.indexes[index], field),
                  `${key}/summary/indexes/${index}: omitted ${field}`,
                );
            }
        }
        let expectedState = String(
          original.state ?? original.result?.state ?? original.status ?? 'unknown',
        );
        if (['cases', 'evidence'].includes(e.reference.table)) expectedState = 'recorded';
        if (row.raw !== undefined) {
          const body = sourceJson(row.raw.replace(/^\uFEFF/, ''));
          expectedState =
            Array.isArray(body.errors) && Array.isArray(body.log_gaps)
              ? body.errors.length || body.log_gaps.length
                ? 'partial'
                : 'recorded'
              : 'unknown';
        }
        const knownStates = [
          'recorded',
          'unknown',
          'running',
          'importing',
          'succeeded',
          'complete',
          'partial',
          'failed',
          'cancelled',
          'interrupted',
          'verified',
          'control',
          'mismatch',
          'missing',
          'unlisted',
          'unsafe',
          'not-started',
        ];
        if (!knownStates.includes(expectedState)) {
          assert.equal(e.data.originalState, expectedState);
          expectedState = 'unknown';
        }
        assert.equal(e.state, expectedState, `${key}: state changed`);
        states[e.state] = (states[e.state] ?? 0) + 1;
        if (row.raw !== undefined) {
          assert.equal(e.reference.rawSha256, sha(row.raw));
          const report = sourceJson(row.raw.replace(/^\uFEFF/, ''));
          assert.deepEqual(e.data.errors, report.errors);
          assert.deepEqual(e.data.logGapsSummary, report.log_gaps);
          assert.equal(e.data.errorCount, report.errors.length);
          assert.equal(e.data.logGaps, report.log_gaps.length);
        }
      }
    }
    assert.equal(seen.size, expected.size, 'all case records referenced once outside gaps');
    assert.deepEqual(summary.states, states, 'state totals must come from source records');
    const sourceGroups = new Map<string, { key: string; hash: string; data: any }[]>();
    for (const [key, row] of expected)
      if (key.startsWith('file_operations/') && row.data.batch?.id) {
        const id = row.data.batch.id;
        const group = sourceGroups.get(id) ?? [];
        group.push({ key, hash: row.hash, data: row.data });
        sourceGroups.set(id, group);
      }
    assert.equal(
      summary.sections.batches.length,
      sourceGroups.size,
      'batch groups differ from source records',
    );
    const fileStates = new Map<string, string>(
      summary.sections.fileOperations.map((entry: any) => [
        `${entry.reference.table}/${entry.reference.id}`,
        entry.state,
      ]),
    );
    const seenGroups = new Set<string>();
    for (const group of summary.sections.batches) {
      const id = group.data.batchId,
        members = sourceGroups.get(id);
      assert(members, 'unknown batch');
      assert(!seenGroups.has(id), 'duplicate batch');
      seenGroups.add(id);
      assert.equal(group.data.savedItems, members.length, 'batch saved count differs');
      assert.equal(group.data.records.length, members.length, 'batch references omitted');
      const totals = members.map((m) => String(m.data.batch.total)),
        valid = totals.every((v) => /^\d+$/.test(v));
      const total = valid
        ? totals.reduce((max, v) => (BigInt(v) > max ? BigInt(v) : max), 0n)
        : null;
      assert.equal(
        group.data.expectedItems,
        total === null ? null : String(total),
        'batch expected count differs',
      );
      const byKey = new Map(members.map((m) => [m.key, m]));
      const actualKeys = new Set<string>();
      for (const member of group.data.records) {
        const key: string = `${member.reference.table}/${member.reference.id}`;
        const original = byKey.get(key);
        assert(original, 'batch references wrong member');
        assert(!actualKeys.has(key), 'batch duplicates member');
        actualKeys.add(key);
        assert.equal(member.reference.recordSha256, original.hash);
        assert.deepEqual(member.batch, original.data.batch);
        assert.equal(member.state, fileStates.get(key), 'batch member state differs');
      }
      const distinctIndices = new Set(members.map((m) => String(m.data.batch.index)));
      const complete =
        total !== null &&
        total === BigInt(members.length) &&
        distinctIndices.size === members.length &&
        group.data.records.every((m: any) => m.state === 'succeeded');
      assert.equal(group.state, complete ? 'succeeded' : 'partial', 'batch state differs');
    }
    for (const reference of manifest.references) {
      const original = expected.get(`${reference.table}/${reference.id}`);
      assert(original, 'manifest has an unknown source');
      assert.equal(reference.recordSha256, original.hash, 'manifest record hash differs');
      assert.equal(
        reference.encoding,
        ['cases', 'evidence'].includes(reference.table) ? rowEncoding : 'stored-utf8',
      );
      if (original.raw !== undefined) assert.equal(reference.rawSha256, sha(original.raw));
    }
    assert.equal(
      new Set(manifest.references.map((r: any) => `${r.table}/${r.id}`)).size,
      expected.size,
    );
    return {
      passed: true,
      records: expected.size,
      counts: summary.counts,
      states: summary.states,
      reportCounts: summary.sections.reports.map((r: any) => ({
        errors: r.data.errors.length,
        logGaps: r.data.logGapsSummary.length,
      })),
      snapshotId: summary.snapshotId,
    };
  } finally {
    db.close();
  }
}
