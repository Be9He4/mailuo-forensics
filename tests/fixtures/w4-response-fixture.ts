import { randomUUID } from 'node:crypto';
import type { ResponseWorkbenchPort } from '@modules/response/src/approval';
import type { WiResponseHost } from '@contracts';

export const fixtureResponseHost: WiResponseHost = {
  machineId: 'fixture-only',
  hostname: 'SYNTHETIC-W4',
  userSid: 'S-1-5-21-42',
  integrityRid: '8192',
  elevated: false,
  executableSha256: 'f'.repeat(64),
};
export function syntheticResponsePort(): ResponseWorkbenchPort {
  const targetRef = randomUUID();
  return {
    async inspect() {
      return fixtureResponseHost;
    },
    async targets() {
      return [{ targetRef, label: '合成计划任务', actions: ['delete_task'] }];
    },
    async blockedIps() {
      return {
        rules: [],
        cache: { status: 'missing', ips: [] },
        mismatch: { cacheOnly: [], systemOnly: [], comparable: true },
      };
    },
    async quarantineList() {
      return { status: 'missing', records: [], orphans: [], missingCopies: [] };
    },
    async preflight(request, host) {
      if (request.targetRef !== targetRef || request.action !== 'delete_task')
        throw new Error('Unknown fixture target');
      return {
        host,
        targetRef,
        runId: randomUUID(),
        snapshotId: randomUUID(),
        fingerprint: '7'.repeat(64),
        action: request.action,
        observedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 120000).toISOString(),
        sourceTime: null,
        before: [{ name: '任务状态', value: '合成：已启用' }],
        impact: '仅处理合成计划任务，不调用 Windows 任务计划程序。',
        permissions: ['合成授权'],
        reversibility: '使用 XML 备份回滚',
        plannedBackups: ['fixture-task.xml'],
      };
    },
    async execute({ host, targetRef, runId, snapshotId, fingerprint, action }) {
      return {
        host,
        targetRef,
        runId,
        snapshotId,
        fingerprint,
        action,
        executedAt: new Date().toISOString(),
        status: 'partial',
        after: [{ name: '任务状态', value: '合成：未删除' }],
        backups: [{ path: 'fixture-task.xml', sha256: '9'.repeat(64) }],
        residuals: ['合成任务仍登记'],
        detail: '合成效果：备份已写，删除未确认。',
      };
    },
  };
}
