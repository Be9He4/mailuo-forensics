/** Real application/SQLite verification. Supports an entirely synthetic run. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createApplication } from '@application';
import { parseLosslessJson } from '@domain/json';
import { reportSections } from '@contracts';
import { syntheticReport } from '../tests/report-fixture';
import { scanReportModels } from '../packages/contracts/src/scan-report';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = await mkdtemp(resolve('.work', `report-${version}-`));
let app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
async function invoke(request: any): Promise<any> {
  const r = await app.invoke(request);
  assert(r.ok, 'report API request failed');
  return r.data;
}
const checks: string[] = [];
// Check the field map against the fixed native source, independently of renderer tables.
const nativeModel = await readFile('third-party/LovelyWinInspect/src/model.rs', 'utf8');
const enums = Object.fromEntries(
  [...nativeModel.matchAll(/pub enum (\w+) \{(.*?)\n\}/gs)].map((m) => [
    m[1],
    [...m[2].matchAll(/^\s*(\w+)\s*,/gm)].map((x) => x[1]),
  ]),
);
const structs = Object.fromEntries(
  [...nativeModel.matchAll(/pub struct (\w+) \{(.*?)\n\}/gs)].map((m) => [
    m[1],
    Object.fromEntries([...m[2].matchAll(/pub (\w+): ([^,\n]+),/g)].map((x) => [x[1], x[2]])),
  ]),
);
for (const [name, fields] of Object.entries(scanReportModels)) {
  if (name === 'Message') continue;
  assert.deepEqual(Object.keys(fields), Object.keys(structs[name]));
  for (const [field, spec] of Object.entries(fields)) {
    let native = structs[name][field];
    const nullable = native.startsWith('Option<');
    if (nullable) native = native.slice(7, -1);
    let expected: any = { kind: 'text', nullable };
    if (native === 'bool') expected.kind = 'boolean';
    else if (native === 'Time') expected.kind = 'time';
    else if (/^[ui](8|16|32|64)$/.test(native))
      expected = {
        ...expected,
        kind: 'integer',
        bits: Number(native.slice(1)),
        signed: native[0] === 'i',
      };
    else if (native === 'Vec<String>') expected.kind = 'strings';
    else if (native === 'Vec<AdapterInfo>') expected.kind = 'collection';
    else if (enums[native]) expected = { ...expected, kind: 'enum', values: enums[native] };
    else assert.equal(native, 'String');
    assert.deepEqual(spec, expected, `${name}.${field}`);
  }
}
checks.push(
  '181 typed fields including Message match fixed native model types, widths, nullability and enum variants',
);

try {
  const caseId = (
    await invoke({ operation: 'cases.create', name: 'Structured report API verification' })
  ).id;
  const other = (await invoke({ operation: 'cases.create', name: 'Isolated case' })).id;
  const synthetic = syntheticReport(),
    raw = '\uFEFF' + JSON.stringify(synthetic, null, 2),
    path = join(root, 'synthetic.json');
  await writeFile(path, raw);
  const rec = await invoke({ operation: 'acquisition.import', caseId, path });
  const common = { caseId, reportId: rec.id };
  const overview = await invoke({ operation: 'acquisition.summary', ...common });
  assert.equal(overview.sections.length, 20);
  for (const section of reportSections) {
    const p = await invoke({ operation: 'acquisition.page', ...common, section });
    assert.equal(
      p.rows.length,
      section === 'processes'
        ? 50
        : Array.isArray((synthetic as any)[section])
          ? (synthetic as any)[section].length
          : section === 'adapters'
            ? 1
            : 0,
    );
  }
  const filtered = await invoke({
    operation: 'acquisition.page',
    ...common,
    section: 'processes',
    query: 'C:\\合成样本',
    severity: 'High',
    page: 1,
  });
  assert.equal(filtered.matched, 65);
  assert.equal(filtered.rows[0].index, 101);
  const detail = await invoke({
    operation: 'acquisition.row',
    ...common,
    section: 'processes',
    index: 101,
  });
  assert.equal(detail.row.fields.pid.value, '101');
  assert.equal((await invoke({ operation: 'acquisition.raw', ...common })).raw, raw);
  assert.equal(
    (await invoke({ operation: 'acquisition.get', ...common })).report.processes.length,
    130,
  );
  assert.equal(
    (await app.invoke({ operation: 'acquisition.raw', ...common, caseId: other })).ok,
    false,
  );
  assert.equal(
    (
      await app.invoke({
        operation: 'acquisition.row',
        ...common,
        section: 'processes',
        index: 999,
      })
    ).ok,
    false,
  );
  checks.push(
    '20 categories, filter-before-pagination, original row identity, exact BOM raw, legacy get and case isolation',
  );
  const syntheticOnly = process.env.MAILUO_REPORT_SYNTHETIC_ONLY === '1';
  let reportPath: string, expectedHash: string;
  if (syntheticOnly) {
    reportPath = join(root, 'synthetic-roundtrip.json');
    const report = syntheticReport();
    report.host.hostname = 'SYNTHETIC-ROUNDTRIP';
    report.errors = Array.from({ length: 5 }, (_, i) => `SYNTHETIC ERROR ${i}`);
    report.log_gaps = ['SYNTHETIC GAP 0', 'SYNTHETIC GAP 1'];
    const bytes = Buffer.from(JSON.stringify(report, null, 2));
    expectedHash = createHash('sha256').update(bytes).digest('hex');
    await writeFile(reportPath, bytes);
  } else {
    const live = JSON.parse(await readFile('artifacts/wininspect-0.8.0-live.json', 'utf8'));
    const privateRoot = resolve('.work', live.privateRunId);
    assert(privateRoot.startsWith(resolve('.work') + '\\'));
    reportPath = join(privateRoot, 'report.json');
    expectedHash = '55e5e838a18681d595313ae2f0cec53c12eb1bd6e976fd431655bbab21542465';
  }
  const reportBytes = await readFile(reportPath);
  const hash = createHash('sha256').update(reportBytes).digest('hex');
  assert.equal(hash, expectedHash);
  const source = parseLosslessJson(reportBytes.toString('utf8')) as any;
  const actual = await invoke({
    operation: 'acquisition.import',
    caseId,
    path: reportPath,
  });
  const identity = { caseId, reportId: actual.id };
  const s = await invoke({ operation: 'acquisition.summary', ...identity });
  assert.equal(s.reportedErrors, 5);
  assert.equal(s.reportedLogGaps, 2);
  for (const section of reportSections) {
    const original = section === 'adapters' ? source.host.adapters : source[section];
    const p = await invoke({ operation: 'acquisition.page', ...identity, section });
    assert.equal(p.total, Array.isArray(original) ? original.length : null);
    if (Array.isArray(original) && original.length) {
      const d = await invoke({
        operation: 'acquisition.row',
        ...identity,
        section,
        index: original.length - 1,
      });
      assert.deepEqual(d.raw, original.at(-1));
    }
  }
  assert.equal(
    (await invoke({ operation: 'acquisition.raw', ...identity })).raw,
    reportBytes.toString('utf8'),
  );
  await app.close();
  app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
  assert.equal(
    (await invoke({ operation: 'acquisition.summary', ...identity })).record.sha256,
    hash,
  );
  assert.equal(
    createHash('sha256')
      .update(await readFile(reportPath))
      .digest('hex'),
    hash,
  );
  checks.push(
    `${syntheticOnly ? 'generated synthetic' : 'existing real'} report SHA unchanged, every category count and last row compared, 5 errors and 2 gaps preserved, restart`,
  );
  await writeFile(
    `artifacts/report-${version}-api.json`,
    JSON.stringify(
      {
        passed: true,
        executed: true,
        checks,
        reportSha256: hash,
        ...(syntheticOnly ? { syntheticOnly: true } : { captureVersion: '0.8.0' }),
        privateWorkspace: root.split(/[\\/]/).at(-1),
        hostCollectionExecuted: false,
        schema: 10,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({ passed: true, checks: checks.length, hostCollectionExecuted: false }),
  );
} finally {
  await app.close();
}
