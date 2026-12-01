#!/usr/bin/env node
/** Synthetic CLI protocol peer. It accepts only the expected offline argv and user-free fixture bytes. */
import { readFile, writeFile } from 'node:fs/promises';
const argv = process.argv.slice(2);
const banner = 'Volatility 3 Framework 2.99.1';
const plugins = [
  'pslist',
  'psscan',
  'pstree',
  'netscan',
  'cmdline',
  'dlllist',
  'malfind',
  'hivelist',
];
const prefix = ['--offline', '--parallelism', 'off', '-q', '-r', 'json'];
if (prefix.some((arg, i) => argv[i] !== arg)) process.exit(77);
if (argv.at(-1) === '-h') {
  console.error(banner);
  console.log(
    plugins.map((p) => `windows.${p === 'malfind' ? 'malware.' : ''}${p}.${p}`).join('\n'),
  );
} else {
  if (
    argv[6] !== '--cache-path' ||
    argv[7] !== process.cwd() ||
    argv[8] !== '-o' ||
    argv[9] !== process.cwd() ||
    argv[10] !== '-f' ||
    argv.length !== 13
  )
    process.exit(78);
  const plugin = argv[12].split('.').at(-1);
  if (!plugins.includes(plugin)) process.exit(79);
  const evidence = await readFile(argv[11]);
  if (!evidence.includes('EX05-PEER-FIXTURE') || evidence.length > 4096) process.exit(80);
  console.error(banner);
  if (evidence.includes('MISSING_SYMBOLS')) {
    // Real CLI requirement messages can be printed to stdout, not necessarily stderr.
    console.log(
      'Unsatisfied requirement plugins.PsList.kernel.symbol_table_name: Windows kernel symbols',
    );
    process.exitCode = 1;
  } else if (evidence.includes('NONZERO')) {
    console.log('[]');
    console.error('synthetic plugin failure');
    process.exitCode = 9;
  } else if (evidence.includes('BROKEN_JSON')) {
    console.log('[{');
  } else if (evidence.includes('EMPTY_RESULT')) {
    console.log('[]');
  } else if (evidence.includes('WAIT')) {
    await writeFile('peer-running', String(process.pid));
    setInterval(() => {}, 1000);
  } else {
    const address = '18446744073709551000';
    const row = {
      PID: 4242,
      ImageFileName: 'ex05-agent.exe',
      Args: 'ex05-agent.exe --synthetic',
      ForeignAddr: '192.0.2.10',
      SHA256: 'c'.repeat(64),
      CreateTime: '2026-01-01T03:05:06.123456789+03:00',
      'Offset(V)': '__VIRTUAL__',
      __children: [],
    };
    if (plugin === 'psscan') {
      delete row['Offset(V)'];
      row['Offset(P)'] = '0x' + BigInt(address).toString(16);
    }
    if (plugin === 'pstree') row.__children.push({ ...row, PID: 4243, __children: [] });
    if (evidence.includes('WARN')) console.error('WARNING incomplete synthetic run');
    console.log(JSON.stringify([row]).replaceAll('"__VIRTUAL__"', address));
  }
}
