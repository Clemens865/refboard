import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const from = 'release/mac-arm64/Refboard.app';
const to = '/Applications/Refboard.app';
if (!fs.existsSync(from)) throw new Error(`${from} is missing. Run npm run package first.`);
try {
  execFileSync('/usr/bin/pkill', ['-f', `${to}/Contents/MacOS/Refboard`]);
} catch {
  // It was not running.
}
fs.rmSync(to, { recursive: true, force: true });
execFileSync('/usr/bin/ditto', [from, to]);
console.log(`Installed ${to}`);
