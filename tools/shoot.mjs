// Re-takes the four screenshots from the page main.ts writes, with headless Chrome, 1440 wide:
// the board, a protocol's detail view, the model's tests and a filtered view. Each view is a URL hash
// the page reads, so the shots are reproducible. A PNG over 350 KB is re-encoded as JPEG (macOS sips) to keep the dossier
// inside its 1.5 MiB cap.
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

const VIEWS = [
  ['1-board', '', 900],
  ['2-detail', '#p=hive-protocol', 900],
  ['3-model', '#tab=model', 1110],
  ['4-filtered', '#verdict=farm&scope=early&sort=per1k&dir=desc', 900],
];

rmSync(out, { recursive: true, force: true });
execFileSync('node', ['main.ts', '--input', snapshot, '--output', out], { cwd: root, stdio: 'inherit' });
mkdirSync(shots, { recursive: true });
for (const name of readdirSync(shots)) rmSync(join(shots, name));
for (const [name, hash, height] of VIEWS) {
  const png = join(shots, `${name}.png`);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=1440,${height}`, `--screenshot=${png}`, `file://${out}/dashboard/index.html${hash}`], { stdio: 'ignore' });
  if (statSync(png).size > 350_000) {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', png, '--out', join(shots, `${name}.jpg`)], { stdio: 'ignore' });
    rmSync(png);
  }
}
rmSync(out, { recursive: true, force: true });
execFileSync('node', ['main.ts', '--input', snapshot, '--output', out], { cwd: root, stdio: 'inherit' });
for (const name of readdirSync(shots)) process.stdout.write(`screenshots/${name}: ${statSync(join(shots, name)).size} bytes\n`);
