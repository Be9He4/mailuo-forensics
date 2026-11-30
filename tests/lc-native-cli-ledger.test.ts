import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import commands from '../docs/generated/lc-native-cli.json';

it('lists the complete independent CLI inventory with consistent direct and indirect evidence', () => {
  const doc = (name: string) => readFileSync(new URL(`../docs/${name}`, import.meta.url), 'utf8');
  const review = doc('acceptance/LC-NATIVE-CLI-0.10.0.md');
  const map = doc('acceptance/LC-ENTRY-MAP-0.10.0.md');
  const status = doc('STATUS.md');
  const ids = commands.map((_, i) => `LC-NATIVE-${String(i + 1).padStart(3, '0')}`);
  for (const content of [review, map, status]) {
    expect([...content.matchAll(/^\| (LC-NATIVE-\d{3}) \|/gm)].map(([, id]) => id)).toEqual(ids);
  }
  for (const [i, { path }] of commands.entries()) {
    const id = ids[i];
    const indirect = path === 'sessions serve';
    const scope = indirect ? 'Linux 间接实测' : 'Linux 限定实测通过';
    expect(review).toContain(`| ${id} | \`${path}\` | ${scope} |`);
    expect(map.split('\n').find((line) => line.startsWith(`| ${id} |`))).toContain(
      `| ${path} | native-cli |`,
    );
    expect(map.split('\n').find((line) => line.startsWith(`| ${id} |`))).toContain(scope);
    expect(status).toContain(`| ${id} | \`${path}\`：${indirect ? '间接实测' : '通过'}，`);
  }
});
