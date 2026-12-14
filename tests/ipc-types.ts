// Compile-only fixtures: no bridge calls are executed.
import type { AppRequest, OperationResultMap, WiResponseTargetInventory } from '@contracts';
import type { invoke } from '../apps/desktop/src/lib/bridge';
type Equal<A, B> = [A, B] extends [B, A] ? true : false;
type Assert<T extends true> = T;
export type AllOperationsBound = Assert<Equal<keyof OperationResultMap, AppRequest['operation']>>;
export async function checkBridge(call: typeof invoke) {
  const task = await call({ operation: 'tasks.get', taskId: 'id' });
  const state = task?.state;
  // @ts-expect-error a case is not a task, and tasks.get may return null
  const wrong: OperationResultMap['cases.create'] = task;
  // @ts-expect-error cannot choose the return type independently of the operation
  await call<string>({ operation: 'workspace.get' });
  const targets: WiResponseTargetInventory = await call({
    operation: 'response.targets',
    sessionId: 'id',
    includeWarnings: true,
  });
  return { wrong, targets, state };
}
