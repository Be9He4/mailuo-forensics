/** Controlled transport timing only: every byte and state is returned by the real CLI. */
import assert from 'node:assert/strict';
import { LovelyCarveSession } from '@adapters/lovelycarve';
export function earlyBitlockerSession(exe: string, cwd: string) {
  const session = new LovelyCarveSession(exe, { cwd });
  const send = session.request.bind(session);
  const targets = new Map<unknown, { imageId: unknown; partitionId: unknown }>();
  const pages = new Map<string, unknown>();
  session.request = async (command, args) => {
    const pageKey = `${String(args?.imageId)}/${String(args?.parentId)}`;
    if (command === 'files list' && pages.has(pageKey)) {
      const page = pages.get(pageKey);
      pages.delete(pageKey);
      return page;
    }
    if (command === 'bitlocker jobs create')
      targets.set(args?.taskId, { imageId: args?.imageId, partitionId: args?.partitionId });
    let result: any = await send(command, args);
    const target = targets.get(args?.taskId);
    if (command === 'tasks get' && target) {
      const deadline = Date.now() + 60_000;
      while (['queued', 'running'].includes(result.status)) {
        assert(Date.now() < deadline, 'real unlock deadline');
        await new Promise((r) => setTimeout(r, 1));
        result = await send(command, args);
      }
      if (result.status === 'success') {
        const parentId = `part:${String(target.partitionId)}`;
        // Capture the actual directory reply immediately, then delay delivery to the app.
        const page = await send('files list', { imageId: target.imageId, parentId, pageSize: 100 });
        pages.set(`${String(target.imageId)}/${parentId}`, page);
      }
      targets.delete(args?.taskId);
    }
    return result;
  };
  return session;
}
