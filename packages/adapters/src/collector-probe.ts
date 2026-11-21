import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { EngineStatus } from '@contracts';
const execute = promisify(execFile);
export async function probeCollector(
  repoRoot: string,
  platform: string = process.platform,
  version: (exe: string) => Promise<string> = async (exe) =>
    (await execute(exe, ['--version'], { windowsHide: true, timeout: 15000, maxBuffer: 65536 }))
      .stdout,
): Promise<EngineStatus> {
  const base = { id: 'wininspect', name: 'Windows 现场采集' };
  if (platform !== 'win32')
    return {
      ...base,
      state: 'unsupported',
      detail: '现场采集已接入；当前平台不支持 Windows 采集程序',
    };
  try {
    const baseline = JSON.parse(await readFile(resolve(repoRoot, 'baseline.lock.json'), 'utf8'));
    const artifact = baseline.collectorArtifact;
    if (!artifact) throw new Error('缺少固定采集器记录');
    const exe = resolve(repoRoot, artifact.path),
      bytes = await readFile(exe);
    if (createHash('sha256').update(bytes).digest('hex') !== artifact.sha256)
      throw new Error('固定采集器 SHA-256 不匹配');
    const output = (await version(exe)).trim();
    if (!/^LovelyWinInspect\s+\S+/.test(output)) throw new Error('版本响应无效');
    return {
      ...base,
      state: 'available',
      detail: `固定产物 SHA-256 与版本探测通过：${output}；未执行采集，不代表全部采集项已验收`,
    };
  } catch (e) {
    return {
      ...base,
      state: 'unavailable',
      detail: `现场采集已接入，程序探测未通过：${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
