import type { NativeBitlockerPort } from '@domain/ports';
import { invariant } from '@domain/errors';
import type { EvidenceService } from './service';
import type { TaskService } from '@modules/tasks/src/service';
export class BitlockerService {
  constructor(
    private evidence: EvidenceService,
    private native: NativeBitlockerPort,
    private tasks: TaskService,
  ) {}
  private async source(id: string) {
    const e = await this.evidence.prepared(id);
    invariant(e.kind === 'native', 'NOT_NATIVE', 'BitLocker 需要原生检材');
    return e;
  }
  async status(id: string) {
    return this.native.bitlockerStatus(await this.source(id));
  }
  async select(id: string, partitionId: number) {
    return this.native.bitlockerSelect(await this.source(id), partitionId);
  }
  async start(id: string, partitionId: number, recoveryPassword: string) {
    const e = await this.source(id);
    let credential = recoveryPassword;
    recoveryPassword = '';
    return this.tasks.startUnlock(
      e,
      (taskId, signal, stage) => {
        const result = this.native.unlockBitlocker(
          e,
          partitionId,
          credential,
          taskId,
          signal,
          stage,
        );
        credential = '';
        return result;
      },
      '解锁 BitLocker 分区',
    );
  }
}
