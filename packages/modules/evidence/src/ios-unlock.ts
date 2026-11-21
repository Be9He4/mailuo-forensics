import type { NativeUnlockPort } from '@domain/ports';
import { invariant } from '@domain/errors';
import type { EvidenceService } from './service';
import type { TaskService } from '@modules/tasks/src/service';
export class IosUnlockService {
  constructor(
    private evidence: EvidenceService,
    private native: NativeUnlockPort,
    private tasks: TaskService,
  ) {}
  private async source(id: string) {
    const e = await this.evidence.prepared(id);
    invariant(e.kind === 'native', 'NOT_NATIVE', 'iOS 解锁需要原生检材');
    return e;
  }
  async status(id: string) {
    return this.native.iosStatus(await this.source(id));
  }
  async view(id: string, view: 'original' | 'ios-unlocked') {
    return this.native.iosView(await this.source(id), view);
  }
  async start(id: string, password: string) {
    const e = await this.source(id);
    let credential = password;
    password = '';
    return this.tasks.startUnlock(e, (taskId, signal, stage) => {
      const result = this.native.unlockIos(e, credential, taskId, signal, stage);
      credential = '';
      return result;
    });
  }
}
