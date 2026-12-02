/** Real iOS reader regressions using copies of the upstream synthetic fixtures. */
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
  stat,
  realpath,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { verifyFileOperation, waitFileTask } from './verify-file-operations';
import type { TaskRecord } from '@contracts';
import type { AppResponse, CaseRecord, EvidenceRecord, FilePage, Preview } from '@contracts';

function data<T>(response: AppResponse): T {
  assert(response.ok, response.ok ? '' : `${response.error.code}: ${response.error.message}`);
  return response.data as T;
}

async function findNode(
  list: (parent: string) => Promise<{ id: string; name: string; kind: string }[]>,
  name: string,
): Promise<string> {
  const pending = [''];
  while (pending.length) {
    const nodes = await list(pending.shift()!);
    const found = nodes.find((node) => node.name === name && node.kind === 'file');
    if (found) return found.id;
    pending.push(...nodes.filter((node) => node.kind === 'dir').map((node) => node.id));
  }
  throw new Error(`Missing synthetic iOS file: ${name}`);
}

export async function verifyNativeIos(cliPath: string, temporaryRoot: string) {
  const verified: string[] = [];
  const blobId = '237587581264bcaf56b49aa388e2de87551695f5';
  for (const name of ['plain-backup', 'no-size-backup']) {
    const root = join(temporaryRoot, `ios-${name}`);
    const source = join(root, 'source');
    const workspace = join(root, 'workspace');
    const outside = join(workspace, 'outside-bucket');
    const bucket = join(source, '23');
    const saved = join(source, 'saved-23');
    await cp(
      resolve('third-party/LovelyCarve/src-tauri/vendor/ios-backup/tests/data', name),
      source,
      { recursive: true },
    );
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, blobId), 'LEAK');
    const app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.'), cliPath });
    const direct = new LovelyCarveSession(cliPath, { timeoutMs: 60_000 });
    let replaced = false;
    try {
      const c = data<CaseRecord>(
        await app.invoke({ operation: 'cases.create', name: `合成 iOS ${name}` }),
      );
      const evidence = data<EvidenceRecord>(
        await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }),
      );
      const appNode = (name: string) =>
        findNode(async (parent) => {
          const page = data<FilePage>(
            await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: parent }),
          );
          return page.items.map((node) => ({
            id: node.path,
            name: node.name,
            kind: node.kind === 'directory' ? 'dir' : node.kind,
          }));
        }, name);
      let nodeId = await appNode('com.apple.example.plist');
      const normal = data<Preview>(
        await app.invoke({
          operation: 'files.preview',
          evidenceId: evidence.id,
          path: nodeId,
          offset: '1',
          length: 2,
        }),
      );
      assert.equal(normal.text, 'in');
      await verifyFileOperation(
        app,
        evidence.id,
        nodeId,
        Buffer.from('tiny'),
        join(root, 'tiny-export.bin'),
      );
      const control = await appNode('Manifest.db');
      const controlBytes = data<Preview>(
        await app.invoke({
          operation: 'files.preview',
          evidenceId: evidence.id,
          path: control,
          length: 16,
        }),
      );
      assert.equal(
        controlBytes.hex,
        (await readFile(join(source, 'Manifest.db'))).subarray(0, 16).toString('hex'),
      );
      // Enumerate both real sessions before replacing the content bucket.
      const opened = (await direct.request('images open', { path: source })) as { id: string };
      const directNode = await findNode(async (parentId) => {
        const page = (await direct.request('files list', {
          imageId: opened.id,
          parentId,
          pageSize: 100,
        })) as { items: { id: string; name: string; kind: string }[] };
        return page.items;
      }, 'com.apple.example.plist');
      const normalStream = (await direct.request('files read', {
        imageId: opened.id,
        nodeId: directNode,
      })) as { data: string };
      assert.equal(normalStream.data, Buffer.from('tiny').toString('hex'));
      await rename(bucket, saved);
      await symlink(outside, bucket, process.platform === 'win32' ? 'junction' : 'dir');
      replaced = true;
      const hashEscape = data<TaskRecord>(
        await app.invoke({ operation: 'files.hash', evidenceId: evidence.id, path: nodeId }),
      );
      const hashFailed = await waitFileTask(app, hashEscape.id);
      assert.equal(hashFailed.state, 'failed');
      assert.match(hashFailed.error!, /SOURCE_OUTSIDE_ROOT/);
      // Re-enumerate after the failed job has released the old session.
      if (name === 'plain-backup') nodeId = await appNode('com.apple.example.plist');
      const outsideExport = join(root, 'outside-must-not-export.bin');
      const exportEscape = data<TaskRecord>(
        await app.invoke({
          operation: 'files.export',
          evidenceId: evidence.id,
          path: nodeId,
          destination: outsideExport,
        }),
      );
      assert.equal((await waitFileTask(app, exportEscape.id)).state, 'failed');
      assert(!(await readdir(root)).includes('outside-must-not-export.bin'));
      const escaped = await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: nodeId,
        length: 4,
      });
      assert(!escaped.ok, 'iOS range must not return outside blob bytes');
      assert.match(escaped.error.message, /SOURCE_OUTSIDE_ROOT/);
      await assert.rejects(
        direct.request('files read', {
          imageId: opened.id,
          nodeId: directNode,
        }),
        /SOURCE_OUTSIDE_ROOT/,
      );
      if (name === 'no-size-backup') {
        // Force a fresh native open; the preceding failures need not discard every cached session.
        data(await app.invoke({ operation: 'evidence.closeNative', evidenceId: evidence.id }));
        const reopened = await app.invoke({
          operation: 'files.list',
          evidenceId: evidence.id,
          path: '',
        });
        assert(!reopened.ok, 'Unknown-size open must not swallow a boundary failure');
        assert.match(reopened.error.message, /SOURCE_OUTSIDE_ROOT/);
      }
      await direct.close();
      await rm(bucket);
      await rename(saved, bucket);
      replaced = false;
      nodeId = await appNode('com.apple.example.plist');
      const restored = data<Preview>(
        await app.invoke({
          operation: 'files.preview',
          evidenceId: evidence.id,
          path: nodeId,
          length: 4,
        }),
      );
      assert.equal(restored.text, 'tiny');
      assert.equal(await readFile(join(source, '23', blobId), 'utf8'), 'tiny');
      verified.push(
        `${name}: exact range/control/stream, junction refusal, restored reopen${name === 'no-size-backup' ? ', size fallback refuses outside blob' : ''}`,
      );
    } finally {
      await direct.close();
      await app.close();
      if (replaced) {
        await rm(bucket);
        await rename(saved, bucket);
      }
    }
  }
  for (const name of ['encrypted-backup', 'no-size-encrypted']) {
    const source = join(temporaryRoot, `file-jobs-${name}`);
    await cp(
      resolve('third-party/LovelyCarve/src-tauri/vendor/ios-backup/tests/data', name),
      source,
      { recursive: true },
    );
    const direct = new LovelyCarveSession(cliPath, { timeoutMs: 60_000 });
    try {
      const parent = (await direct.request('images open', { path: source })) as { id: string };
      const child = (await direct.request('ios-backups unlock', {
        imageId: parent.id,
        password: 'test-password-1234',
      })) as { id: string };
      const node = await findNode(
        async (parentId) =>
          (
            (await direct.request('files list', {
              imageId: child.id,
              parentId,
              pageSize: 100,
            })) as { items: { id: string; name: string; kind: string }[] }
          ).items,
        'com.apple.example.plist',
      );
      for (const mode of ['hash', 'export']) {
        const taskId = randomUUID();
        const destination = join(temporaryRoot, `${name}-export.bin`);
        const parentPath = await realpath(temporaryRoot);
        const parent = await stat(parentPath, { bigint: true });
        await direct.request('files jobs create', {
          taskId,
          imageId: child.id,
          nodeId: node,
          mode,
          expectedSize: '4',
          ...(mode === 'export'
            ? {
                destination,
                expectedParent: {
                  path: parentPath,
                  device: parent.dev.toString(),
                  fileId: parent.ino.toString(),
                },
              }
            : {}),
        });
        let completed = false;
        for (let attempt = 0; attempt < 300; attempt++) {
          const task = (await direct.request('tasks get', { taskId })) as {
            status: string;
            error?: string;
            view: { fileResult?: { sha256: string; bytes: string; outputVerified: boolean } };
          };
          if (task.status === 'success') {
            assert.equal(
              task.view.fileResult?.sha256,
              createHash('sha256').update('tiny').digest('hex'),
            );
            assert.equal(task.view.fileResult?.bytes, '4');
            if (mode === 'export') {
              assert(task.view.fileResult.outputVerified);
              assert.equal(await readFile(destination, 'utf8'), 'tiny');
            }
            completed = true;
            break;
          }
          assert(task.status === 'running' || task.status === 'queued', task.error ?? task.status);
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }
        assert(completed, 'Encrypted iOS job must terminate');
      }
      verified.push(
        `${name}: real CLI unlock plus native hash/export matches independent tiny plaintext`,
      );
    } finally {
      await direct.close();
    }
  }
  return verified;
}
