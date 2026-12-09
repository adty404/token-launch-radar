// Launch Radar: a token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>), runs the model in
// dashboard/model.js (the same file the page runs, so the page and board.json cannot disagree), checks
// the board against the gate's rules, and writes into /output (or MAKEFUN_OUTPUT_DIR / --output):
//
//   board.json    the ranked board: the gate's five fields per row, then the model's working
//   data.js       the snapshot and board.json's values, for the page to recompute and compare
//   dashboard/    the static page, copied as it is
//   screenshots/  the three screenshots, copied as they are
//   dossier.json  what the judge reads, written last by the vendored make.fun library
//
// Locally:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/token-radar-01-kit/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}
interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] }
interface BoardRow { rank: number; slug: string; name: string; implied_value_usd: number; farm_steps: string[]; [extra: string]: unknown }
interface Plan { verdict: string; capital: number; fees: number; drop: number; net: number; hourly: number; chain: string }
interface Value { age_days: number | null; launch: number; odds: number; p10: number; p25: number; p75: number; p90: number; rank_lo: number; rank_hi: number }
interface RadarRow { rank: number; slug: string; name: string; implied_value_usd: number; farm_steps: string[]; scope: string; category: string | null; chains: string[]; tvl_usd: number; change_7d: number | null; value: Value; plan: Plan }
interface Radar { rows: RadarRow[]; setAside: unknown[]; ledger: { comps: number }; model: { version: string } }

const here = fileURLToPath(new URL('.', import.meta.url));
const model = createRequire(import.meta.url)('./dashboard/model.js') as {
  buildRadar(s: Snapshot): Radar;
};

/** The row board.json carries: the gate's five fields, then the model's working. */
function boardRow(r: RadarRow): BoardRow {
  const v = r.value;
  return {
    rank: r.rank, slug: r.slug, name: r.name, implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps,
    scope: r.scope, category: r.category, chains: r.chains, tvl_usd: r.tvl_usd, change_7d: r.change_7d, age_days: v.age_days,
    value_if_launched_usd: Math.round(v.launch), token_odds: Number(v.odds.toFixed(4)), implied_p10_usd: v.p10, implied_p25_usd: v.p25, implied_p75_usd: v.p75, implied_p90_usd: v.p90,
    rank_p5: v.rank_lo, rank_p95: v.rank_hi, farm_verdict: r.plan.verdict, farm_capital_usd: r.plan.capital, farm_drop_usd: Number(r.plan.drop.toFixed(2)),
    farm_fees_usd: Number(r.plan.fees.toFixed(2)), farm_net_usd: Number(r.plan.net.toFixed(2)), farm_net_per_hour_usd: Number(r.plan.hourly.toFixed(2)), farm_chain: r.plan.chain,
  };
}

const TEXT_MAX_BYTES = 65_536;
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`launch radar: ${message}\n`);
  process.exit(1);
}

/** Parse the snapshot and hold it to the ten fields the rules promise, so a bad input fails loudly. */
function readSnapshot(file: string): Snapshot {
  const s = JSON.parse(readFileSync(file, 'utf8')) as Snapshot;
  if (!Array.isArray(s.protocols) || !Array.isArray(s.watchlist) || typeof s.as_of !== 'string') fail(`${file} is not a token-radar snapshot`);
  for (const p of s.protocols) {
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || !Array.isArray(p.chains) || !(p.tvl_usd >= 0)) fail(`protocol ${JSON.stringify(p.slug)} is malformed`);
  }
  return s;
}

/** The gate's board rules, checked before anything is written: null when the board passes. */
function gateIssue(rows: BoardRow[], s: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows; the gate takes 100 to 4,000`;
  const known = new Set(s.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    if (!known.has(r.slug)) return `row ${i}: ${r.slug} is not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `row ${i}: ${r.slug} appears twice`;
    seen.add(r.slug);
    if (/\s/.test(r.slug) || r.name.trim() === '') return `row ${i}: slug or name malformed`;
    if (r.rank !== i + 1) return `row ${i}: rank ${r.rank}, expected ${i + 1}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) return `row ${i}: implied value ${r.implied_value_usd}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `row ${i}: implied value rises with rank`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i}: ${r.farm_steps.length} farm steps`;
    for (const step of r.farm_steps) if (step.trim().length < 20 || step.trim().length > 600) return `row ${i}: a farm step is ${step.trim().length} characters`;
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size === 1) return 'every row has the same implied value';
  const missing = s.watchlist.filter((slug) => !seen.has(slug));
  return missing.length ? `watchlist not covered: ${missing.slice(0, 5).join(', ')}` : null;
}

/** Copy a directory's regular files (no dot-files), refusing names the dossier would refuse. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) {
    if (!FILE_NAME.test(n)) fail(`${from}/${n}: names are letters, digits and . _ -`);
    copyFileSync(join(from, n), join(to, n));
  }
  return names;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|dir> or mount /input`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = readSnapshot(inputFile);
const radar = model.buildRadar(snapshot);
const rows = radar.rows.map(boardRow);
const issue = gateIssue(rows, snapshot);
if (issue !== null) fail(`the board would fail the gate: ${issue}`);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: radar.model, as_of: snapshot.as_of, source: snapshot.source, rows })}\n`);
const values = Object.fromEntries(rows.map((r) => [r.slug, r.implied_value_usd]));
writeFileSync(
  join(out, 'data.js'),
  `// Written by main.ts from the sealed snapshot. The page recomputes the board from RADAR_SNAPSHOT with\n` +
    `// dashboard/model.js and checks every value against RADAR_BOARD, board.json's own figures.\n` +
    `window.RADAR_SNAPSHOT = ${JSON.stringify(snapshot)};\nwindow.RADAR_BOARD = ${JSON.stringify(values)};\n`,
);

const pages = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) fail(`screenshots/ holds ${shots.length} images; hand in 3 or 4`);

// Last: the scorer rebuilds the dossier from this directory and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

const watched = rows.filter((r) => r.scope === 'watchlist').length;
process.stdout.write(
  `launch radar ${radar.model.version}: ${snapshot.protocols.length} protocols, ${rows.length} ranked (${watched}/${snapshot.watchlist.length} watchlist, ${rows.length - watched} early), ` +
    `${radar.setAside.length} set aside, ${radar.ledger.comps} priced comps\n` +
    `launch radar: wrote board.json, data.js, dashboard/ (${pages.length} files), screenshots/ (${shots.length}) and dossier.json to ${out}\n`,
);
