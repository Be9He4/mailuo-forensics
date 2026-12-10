// Test-only process peer. It never collects host data.
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2),
  path = args[args.indexOf('--json') + 1];
if (process.env.PEER_MODE === 'wait') {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  console.log('CHILD ' + child.pid);
  setInterval(() => {}, 1000);
} else {
  process.stdout.write('[主机信');
  setTimeout(() => {
    process.stdout.write('息] synthetic (1 ms)\n');
    writeFileSync(path, readFileSync(process.env.PEER_REPORT));
    process.exit(process.env.PEER_MODE === 'nonzero' ? 1 : 0);
  }, 20);
}
