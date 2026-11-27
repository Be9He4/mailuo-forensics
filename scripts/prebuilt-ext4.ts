import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, readFile, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const prebuiltExt4Env = 'MAILUO_PREBUILT_EXT4_DIR';
export type FixtureEntry = { path: string; bytes: number; sha256: string };
export type FixtureManifest = { version: 1; files: Record<string, FixtureEntry> };

export async function fixtureEntry(path: string, relativePath: string): Promise<FixtureEntry> {
  const { size } = await stat(path);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { path: relativePath, bytes: size, sha256: hash.digest('hex') };
}

/** Only the isolated copy is passed to consumers; the bundle is opened read-only. */
export async function copyPrebuiltExt4(group: string, destination: string): Promise<boolean> {
  const directory = process.env[prebuiltExt4Env];
  if (directory === undefined) return false;
  if (!directory)
    throw new Error(`${prebuiltExt4Env} must name the directory containing manifest.json`);

  const path = `${group}/${basename(destination)}`;
  const manifestPath = join(directory, 'manifest.json');
  const manifest: Partial<FixtureManifest> | null = JSON.parse(
    await readFile(manifestPath, 'utf8'),
  );
  const entry = manifest?.files?.[path];
  if (
    manifest?.version !== 1 ||
    entry?.path !== path ||
    !Number.isSafeInteger(entry.bytes) ||
    entry.bytes < 1 ||
    typeof entry.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(entry.sha256)
  ) {
    throw new Error(`Invalid or missing fixture entry: ${path} in ${manifestPath}`);
  }

  await copyFile(join(directory, path), destination, constants.COPYFILE_EXCL);
  try {
    const actual = await fixtureEntry(destination, path);
    if (actual.bytes !== entry.bytes || actual.sha256 !== entry.sha256) {
      throw new Error(
        `Prebuilt fixture size/SHA-256 mismatch: ${path} (expected ${entry.bytes} bytes, ${entry.sha256}; got ${actual.bytes} bytes, ${actual.sha256})`,
      );
    }
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  }
  return true;
}
