import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import inventory from '../docs/generated/capabilities.json';
import {
  capabilityById,
  capabilityEntries,
  capabilityLabels,
} from '../apps/desktop/src/lib/capability-status';

describe('desktop capability matrix', () => {
  it('uses only unique, known registration IDs and legal platform scopes', () => {
    const registered = new Set(inventory.map(({ id }) => id));
    expect(new Set(capabilityEntries.map(({ id }) => id)).size).toBe(capabilityEntries.length);
    for (const { id, entry, verification } of capabilityEntries) {
      expect(registered.has(id), id).toBe(true);
      expect(entry, id).toContain('→');
      expect(Object.hasOwn(capabilityLabels, verification), id).toBe(true);
    }
  });

  it('states E6-A Linux scope and the fixed engine limits', () => {
    for (const id of ['007', '136', '142', '143', '146', '149'])
      expect(capabilityById.get(`LC-${id}`)?.verification).toBe('linux');
    expect(capabilityById.get('LC-137')).toMatchObject({
      verification: 'limited',
      entry: expect.stringContaining('Linux'),
    });
    expect(capabilityById.get('LC-150')).toMatchObject({
      verification: 'limited',
      entry: expect.stringContaining('已加载'),
    });
  });

  it('matches the complete STATUS.md integration ledger, including platform scope', () => {
    const status = readFileSync(new URL('../docs/STATUS.md', import.meta.url), 'utf8');
    const ledger = status.split('### U2 能力矩阵接入台账')[1]?.split('其余编号仍为')[0] ?? '';
    const documented = [...ledger.matchAll(/^\| (both|linux|limited) \| ([\d ]+) \|/gm)].flatMap(
      ([, verification, numbers]) =>
        numbers!.split(' ').map((number) => `LC-${number}:${verification}`),
    );
    expect(documented.length).toBeGreaterThan(0);
    expect(capabilityEntries.map(({ id, verification }) => `${id}:${verification}`).sort()).toEqual(
      documented.sort(),
    );
  });
});
