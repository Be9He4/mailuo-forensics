import { AsyncLocalStorage } from 'node:async_hooks';
import { LovelyCarveSession } from '@adapters/lovelycarve';

/** Records command names and outcomes while forwarding every request to the real CLI. */
export function observeNativeRequests() {
  const context = new AsyncLocalStorage<string>();
  const records: {
    operation: string;
    command: string;
    resolved: boolean;
    taskStatus?: string;
    automaticIndex?: boolean;
  }[] = [];
  // oxlint-disable-next-line typescript/unbound-method -- Forward with the actual receiver below.
  const original = LovelyCarveSession.prototype.request;
  LovelyCarveSession.prototype.request = async function (command, args) {
    const operation = context.getStore() ?? 'background';
    try {
      const result = await original.call(this, command, args);
      const status = command === 'tasks get' ? (result as { status?: string })?.status : undefined;
      records.push({
        operation,
        command,
        resolved: true,
        taskStatus: status,
        automaticIndex: status ? String(args?.taskId).startsWith('snapshot:') : undefined,
      });
      return result;
    } catch (error) {
      records.push({ operation, command, resolved: false });
      throw error;
    }
  };
  return {
    run<T>(operation: string, callback: () => T) {
      return context.run(operation, callback);
    },
    records,
    restore() {
      LovelyCarveSession.prototype.request = original;
    },
  };
}
