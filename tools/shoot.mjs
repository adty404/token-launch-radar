// Re-takes the four screenshots from the page main.ts writes, with headless Chrome, 1440 wide: the board under
// its headline tests, ledger and term tests; a protocol's detail view; the model sandbox with a reader's own terms
// switched in those tests; and the board filtered to farm verdicts by net per hour. Each view is a URL hash the
// page reads, so the shots are reproducible; a view with an anchor is clipped from that element down, over the
// DevTools protocol (Node's own WebSocket). A PNG over 500 KB is re-encoded as JPEG (macOS sips) to keep each
// under the dossier's 512 KiB cap.
//
//   node tools/shoot.mjs <snapshot.json> [chrome binary]

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const snapshot = resolve(process.argv[2] ?? join(root, '../kit/token-radar-01-kit/input/snapshot.json'));
const chrome = process.argv[3] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const out = join(root, 'out');
const shots = join(root, 'screenshots');
const PORT = 9333;

// [file, hash, height, anchor]: the clip starts at the anchor's top (less a margin), else at the page top.
const VIEWS = [
  ['1-board', '', 1440],
  ['2-detail', '#p=aegis-yusd', 800],
  ['3-sandbox', '#tab=sandbox&sv=size,category,placebo&so=category,age', 860, '.ev-head'],
  ['4-farm-filter', '#verdict=farm&sort=hour&dir=desc', 880, '#tabs'],
];

rmSync(out, { recursive: true, force: true });
execFileSync('node', ['main.ts', '--input', snapshot, '--output', out], { cwd: root, stdio: 'inherit' });
mkdirSync(shots, { recursive: true });
for (const name of readdirSync(shots)) rmSync(join(shots, name));

const browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(out, '.chrome')}`, 'about:blank'], { stdio: 'ignore' });
try {
  let page = null;
  for (let i = 0; i < 100 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const waiting = new Map();
  const events = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg.result); waiting.delete(msg.id); } else if (msg.method) events.push(msg.method);
  });
  const send = (method, params = {}) => new Promise((r) => { id += 1; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Page.enable');
  for (const [name, hash, height, anchor] of VIEWS) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height, deviceScaleFactor: 1, mobile: false });
    events.length = 0;
    await send('Page.navigate', { url: `file://${out}/dashboard/index.html?shot=${name}${hash}` });
    while (!events.includes('Page.loadEventFired')) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 300));
    const top = anchor ? (await send('Runtime.evaluate', { expression: `Math.max(0, Math.round(document.querySelector('${anchor}').getBoundingClientRect().top + scrollY) - 12)`, returnByValue: true })).result.value : 0;
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: top, width: 1440, height, scale: 1 }, captureBeyondViewport: true });
    const png = join(shots, `${name}.png`);
    writeFileSync(png, Buffer.from(shot.data, 'base64'));
    if (statSync(png).size > 500_000) {
      execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', png, '--out', join(shots, `${name}.jpg`)], { stdio: 'ignore' });
      rmSync(png);
    }
  }
  ws.close();
} finally {
  const exited = new Promise((r) => browser.once('exit', r));
  browser.kill();
  await exited;
}
rmSync(out, { recursive: true, force: true });
execFileSync('node', ['main.ts', '--input', snapshot, '--output', out], { cwd: root, stdio: 'inherit' });
for (const name of readdirSync(shots)) process.stdout.write(`screenshots/${name}: ${statSync(join(shots, name)).size} bytes\n`);
