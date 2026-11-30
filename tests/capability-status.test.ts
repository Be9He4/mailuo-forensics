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

  it('preserves the Linux-only mapping and limited recognition / case boundaries', () => {
    expect(
      capabilityEntries.filter((entry) => entry.verification === 'linux').map(({ id }) => id),
    ).toEqual(['LC-131']);
    for (const id of ['LC-111', 'LC-112'])
      expect(capabilityById.get(id)?.verification, id).toBe('limited');
    expect(capabilityById.get('LC-137')).toMatchObject({
      verification: 'limited',
      entry: expect.stringContaining('Linux'),
    });
    expect(capabilityById.get('LC-150')).toMatchObject({
      verification: 'limited',
      entry: expect.stringContaining('已加载'),
    });
  });

  it('records Windows releases from E6-A/B, 4A and VM-2 within their scopes', () => {
    for (const number of ['007', '050', '051', '052', '136', '142', '143', '146', '149', '153'])
      expect(capabilityById.get(`LC-${number}`)?.verification, number).toBe('both');
    expect(
      capabilityEntries.filter((entry) => entry.verification === 'windows').map(({ id }) => id),
    ).toEqual([
      'LC-011',
      'LC-090',
      'LC-091',
      'LC-092',
      'LC-093',
      'LC-094',
      'LC-095',
      'LC-096',
      'LC-097',
    ]);
    expect(
      Object.fromEntries(
        Object.keys(capabilityLabels).map((scope) => [
          scope,
          capabilityEntries.filter(({ verification }) => verification === scope).length,
        ]),
      ),
    ).toEqual({
      both: 123,
      linux: 1,
      windows: 9,
      limited: 20,
    });
    expect(capabilityEntries).toHaveLength(153);
    expect(inventory.every(({ id }) => capabilityById.has(id))).toBe(true);
  });

  it('matches the complete STATUS.md integration ledger, including platform scope', () => {
    const status = readFileSync(new URL('../docs/STATUS.md', import.meta.url), 'utf8');
    const ledger = status.split('### U2 能力矩阵接入台账')[1]?.split('台账共接入')[0] ?? '';
    const documented = [
      ...ledger.matchAll(/^\| (both|linux|windows|limited) \| ([\d ]+) \|/gm),
    ].flatMap(([, verification, numbers]) =>
      numbers!.split(' ').map((number) => `LC-${number}:${verification}`),
    );
    expect(documented.length).toBeGreaterThan(0);
    expect(capabilityEntries.map(({ id, verification }) => `${id}:${verification}`).sort()).toEqual(
      documented.sort(),
    );
  });
});
