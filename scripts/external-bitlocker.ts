/** Test-only external sample input; not a production API. */
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
export type ExternalOracle = {
  sampleId: string;
  raw: { path: string; bytes: string; sha256: string };
  ntfs?: { path: string; bytes: string; sha256: string };
  partition: {
    offset: string;
    bytes: string;
    sectorSize: string;
    encryptionMethod: number;
    identifier: string;
  };
  ranges: { offset: string; length: number; sha256: string }[];
  files: {
    path: string;
    inode: string;
    size: string;
    sha256: string;
    deleted: boolean;
    preview: { offset: string; length: number; hex: string };
  }[];
  deletedRecords?: { path: string; inode: string; size: string; deleted: boolean }[];
  search: { name: string; path: string; query: string; offset: string };
};
export async function fileSha(path: string) {
  const h = createHash('sha256');
  for await (const b of createReadStream(path)) h.update(b);
  return h.digest('hex');
}
export async function externalInput() {
  const { values } = parseArgs({
    options: {
      oracle: { type: 'string' },
      source: { type: 'string' },
      'source-sha256': { type: 'string' },
      label: { type: 'string' },
    },
  });
  assert(
    values.oracle,
    'Provide --oracle path/to/oracle.json; missing samples are not a passing test',
  );
  const oracle = JSON.parse(await readFile(resolve(values.oracle), 'utf8')) as ExternalOracle;
  assert(oracle.files.length >= 2 && oracle.ranges.length >= 3, 'Incomplete independent oracle');
  const credential =
    process.env.MAILUO_BDE_RECOVERY_PASSWORD ??
    (oracle.sampleId === 'BelkaCTF6-vault'
      ? '590238-514580-359986-088242-029766-319495-410509-636911'
      : oracle.sampleId === 'mailuo-synthetic-4kn'
        ? Array(8).fill('111111').join('-')
        : '');
  assert(credential, 'Set MAILUO_BDE_RECOVERY_PASSWORD for this sample');
  assert.equal(await fileSha(oracle.raw.path), oracle.raw.sha256, 'External source SHA256');
  const source = values.source
    ? {
        path: resolve(values.source),
        sha256: values['source-sha256']!,
        bytes: String((await stat(resolve(values.source))).size),
        format: 'vhdx',
      }
    : { ...oracle.raw, format: 'raw' };
  assert(source.sha256, '--source requires --source-sha256 from the acquisition record');
  if (values.source)
    assert.equal(await fileSha(source.path), source.sha256, 'Original container SHA256');
  assert(!values.label || /^-[a-z0-9-]+$/.test(values.label), 'Invalid report label');
  const suffix =
    values.label ??
    (oracle.sampleId === 'mailuo-synthetic-4kn' ? '-4kn' : '') +
      (source.format === 'vhdx' ? '-vhdx' : '');
  const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version as string;
  return { oracle, credential, version, source, suffix };
}
