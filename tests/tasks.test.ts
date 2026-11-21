import { expect, it } from 'vitest';
import { TaskService } from '@modules/tasks/src/service';
import { randomUUID } from 'node:crypto';

it('does not claim cancellation until running work actually acknowledges it', async () => {
  const service = new TaskService(randomUUID, () => new Date().toISOString());
  let finish: () => void = () => undefined;
  const task = service.start('controlled test task', async (signal) => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    if (signal.aborted) throw new Error('acknowledged abort');
    return 'unexpected';
  });
  expect(service.cancel(task.id).state).toBe('cancelling');
  expect(service.list()[0].state).toBe('cancelling');
  finish();
  await service.close();
  expect(service.list()[0].state).toBe('cancelled');
  expect(service.list()[0].result).toBeUndefined();
});
