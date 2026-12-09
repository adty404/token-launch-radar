// Re-takes the three screenshots from the page main.ts writes, with headless Chrome, 1440 wide: the
// evidence-first board with pinned rows, a protocol's detail view and the compare view of the pins. Each
// view is a URL hash the page reads, so the shots are reproducible. A PNG over 500 KB is re-encoded as
// JPEG (macOS sips) to keep each under the dossier's 512 KiB cap.
//
//   node tools/shoot.mjs <snapshot.json> [chrome binary]

import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const snapshot = resolve(process.argv[2] ?? join(root, '../kit/token-radar-01-kit/input/snapshot.json'));
const chrome = process.argv[3] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const out = join(root, 'out');
const shots = join(root, 'screenshots');

const PINS = 'pin=veda,b14g,syncswap,agni-finance';
const VIEWS = [
  ['1-board', `#${PINS}`, 1440],
  ['2-detail', `#${PINS}&p=b14g`, 900],
  ['3-compare', `#${PINS}&ev=0&tab=compare`, 1000],
];

rmSync(out, { recursive: true, force: true });
execFileSync('node', ['main.ts', '--input', snapshot, '--output', out], { cwd: root, stdio: 'inherit' });
mkdirSync(shots, { recursive: true });
for (const name of readdirSync(shots)) rmSync(join(shots, name));
for (const [name, hash, height] of VIEWS) {
  const png = join(shots, `${name}.png`);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=1440,${height}`, `--screenshot=${png}`, `file://${out}/dashboard/index.html${hash}`], { stdio: 'ignore' });
  if (statSync(png).size > 500_000) {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', png, '--out', join(shots, `${name}.jpg`)], { stdio: 'ignore' });
    rmSync(png);
  }
}
rmSync(out, { recursive: true, force: true });
execFileSync('node', ['main.ts', '--input', snapshot, '--output', out], { cwd: root, stdio: 'inherit' });
for (const name of readdirSync(shots)) process.stdout.write(`screenshots/${name}: ${statSync(join(shots, name)).size} bytes\n`);
