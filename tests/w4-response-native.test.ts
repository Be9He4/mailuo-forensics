import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { WinInspectResponseAdapter } from '@adapters/wininspect-response';
import { readWinInspectArtifact } from '@adapters/wininspect-installation';
import { wiResponseConfirmedActionSchema } from '@contracts';

// This probe also reads the host process and firewall inventory, not just file fixtures.
it.skipIf(
  process.platform !== 'win32' ||
    process.arch !== 'x64' ||
    process.env.MAILUO_SYNTHETIC_ONLY === '1',
)(
  'checks the locked native response contract using only live reads and file fixtures',
  async ({ skip }) => {
    const root = resolve('.');
    const artifact = await readWinInspectArtifact(root, 'responseArtifact');
    const exists = await access(artifact.path).then(
      () => true,
      () => false,
    );
    if (!exists && process.env.MAILUO_WI_REQUIRE_NATIVE !== '1') skip();
    const work = await mkdtemp(join(root, '.work', 'w4-native-probe-'));
    const state = join(work, 'workspace', 'response-state');
    await mkdir(dirname(state));
    const protectedRoot = join(work, 'evidence');
    await mkdir(protectedRoot);
    const adapter = new WinInspectResponseAdapter(
      artifact,
      () => [dirname(state), protectedRoot],
      undefined,
      state,
    );
    try {
      const desc = await adapter.describe();
      expect(desc.confirmedActions).toEqual(wiResponseConfirmedActionSchema.options);
      expect(desc.readActions).toEqual([
        'targets',
        'blocked-ips',
        'blockable-ip',
        'sha256',
        'quarantine-list',
      ]);
      expect(desc.subsystem).toBe('console');
      const host = await adapter.inspect();
      expect(host.executableSha256).toBe(artifact.sha256);
      expect(await adapter.blockableIp('::ffff:192.0.2.9')).toEqual({
        blockable: true,
        normalizedIp: '192.0.2.9',
      });
      expect(await adapter.blockableIp('::ffff:127.0.0.1')).toEqual({
        blockable: false,
        normalizedIp: null,
      });
      const firewall = await adapter.blockedIps();
      expect(firewall.cache).toEqual({ status: 'missing', ips: [] });
      expect(firewall.mismatch.comparable).toBe(true);
      expect(await adapter.quarantineList()).toEqual({
        status: 'missing',
        records: [],
        orphans: [],
        missingCopies: [],
      });
      const targets = await adapter.targets(host);
      expect(targets.some((entry) => entry.actions.includes('kill_process'))).toBe(true);
      expect(new Set(targets.map((entry) => entry.targetRef)).size).toBe(targets.length);
      expect(targets[0]).not.toHaveProperty('filePath');

      const sample = join(work, 'fixture.txt');
      const protectedFile = join(protectedRoot, 'evidence.txt');
      const bytes = Buffer.from('synthetic W4-2B probe\n');
      const digest = createHash('sha256').update(bytes).digest('hex');
      await writeFile(sample, bytes);
      await writeFile(protectedFile, bytes);
      expect(await adapter.hashFile(sample)).toMatchObject({
        sha256: digest,
        sizeBytes: String(bytes.length),
      });
      await expect(adapter.pickFile(protectedFile, host)).rejects.toMatchObject({
        code: 'WI_RESPONSE_PATH',
      });
      const junction = join(work, 'junction');
      await symlink(protectedRoot, junction, 'junction');
      await expect(adapter.pickFile(join(junction, 'evidence.txt'), host)).rejects.toMatchObject({
        code: 'WI_WORKER_PATH',
      });

      const picked = await adapter.pickFile(sample, host);
      expect(picked.actions).toEqual(['clear_hidden', 'quarantine_file', 'reveal_in_explorer']);
      const query = {
        operation: 'response.preflight',
        sessionId: randomUUID(),
        action: 'clear_hidden',
        targetRef: picked.targetRef,
      } as const;
      const snapshot = await adapter.preflight(query, host);
      expect(snapshot.before).toContainEqual({ name: 'sha256', value: digest });
      expect(snapshot.fingerprint).toMatch(/^[a-f\d]{64}$/);
      expect(await readFile(sample)).toEqual(bytes);
      await expect(lstat(state)).rejects.toMatchObject({ code: 'ENOENT' });

      await writeFile(sample, 'synthetic identity drift\n');
      await expect(adapter.preflight(query, host)).rejects.toMatchObject({
        code: 'WI_RESPONSE_NATIVE_REFUSED',
      });
      adapter.reset();
      await expect(adapter.preflight(query, host)).rejects.toMatchObject({
        code: 'WI_RESPONSE_HOST_CHANGED',
      });

      const quarantine = join(state, 'quarantine');
      await mkdir(quarantine, { recursive: true });
      await writeFile(join(quarantine, 'orphan.lwiq'), 'synthetic orphan');
      expect(await adapter.quarantineList()).toMatchObject({
        status: 'inconsistent',
        orphans: ['orphan.lwiq'],
        records: [],
      });
      await writeFile(join(quarantine, 'index.json'), '[{}]');
      await expect(adapter.quarantineList()).rejects.toThrow(/corrupt quarantine index/);

      for (const args of [
        ['--describe', 'extra'],
        ['targets', '1'],
        ['preflight', 'foo'],
        ['execute', 'foo'],
      ]) {
        const result = spawnSync(artifact.path, args, {
          shell: false,
          windowsHide: true,
          timeout: 5000,
        });
        expect(result.status, args.join(' ')).toBe(2);
        expect(result.stdout.byteLength).toBe(0);
      }
    } finally {
      adapter.reset();
      await rm(work, { recursive: true, force: true });
    }
  },
  60_000,
);
