#!/usr/bin/env node
/**
 * Resume la salida de k6 (`--out json=archivo.json.gz`) en tablas Markdown:
 * por nivel (10 y 25 usuarios) o por escalón de la rampa, y por endpoint.
 *
 *   node apps/api/test/stress/summarize.mjs base.json.gz [--by=level|step] [--exclude-login]
 *
 * Calcula los percentiles exactos sobre todas las muestras de `http_req_duration`
 * (no los aproximados del resumen de k6) y cuenta como error todo estado >= 400
 * o 0 (sin respuesta). La duración es la del pedido completo vista desde el cliente.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';

const file = process.argv[2];
const by = (process.argv.find((a) => a.startsWith('--by=')) || '--by=level').slice(5);
const noLogin = process.argv.includes('--exclude-login');
if (!file) {
  console.error('uso: summarize.mjs <archivo.json[.gz]> [--by=level|step] [--exclude-login]');
  process.exit(1);
}

const input = file.endsWith('.gz') ? fs.createReadStream(file).pipe(zlib.createGunzip()) : fs.createReadStream(file);
const rl = readline.createInterface({ input });

/** grupo -> { all: [], byName: Map } */
const groups = new Map();
const times = new Map(); // grupo -> [primer, último] instante en ms
let payments = 0;

for await (const line of rl) {
  if (!line.includes('"type":"Point"')) continue;
  const o = JSON.parse(line);
  const t = o.data.tags || {};
  if (o.metric === 'payments_registered') payments += o.data.value;
  if (o.metric !== 'http_req_duration') continue;
  if (t.name === 'setup' || t.group === '::setup') continue;
  if (noLogin && t.name === 'POST /auth/login') continue;
  const g = t[by] || t.level || t.step || 'todo';
  if (!groups.has(g)) groups.set(g, { all: [], errors: 0, byName: new Map() });
  const grp = groups.get(g);
  const status = Number(t.status || 0);
  const failed = status === 0 || status >= 400;
  const rec = { d: o.data.value, failed };
  grp.all.push(rec);
  if (failed) grp.errors++;
  const name = t.name || t.url;
  if (!grp.byName.has(name)) grp.byName.set(name, { all: [], errors: 0 });
  const n = grp.byName.get(name);
  n.all.push(rec);
  if (failed) n.errors++;
  const ms = Date.parse(o.data.time);
  const tt = times.get(g);
  if (!tt) times.set(g, [ms, ms]);
  else {
    if (ms < tt[0]) tt[0] = ms;
    if (ms > tt[1]) tt[1] = ms;
  }
}

function pct(sorted, p) {
  if (sorted.length === 0) return NaN;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[i];
}
function stats(rows) {
  const d = rows.map((r) => r.d).sort((a, b) => a - b);
  return { n: d.length, p50: pct(d, 50), p95: pct(d, 95), p99: pct(d, 99), max: d[d.length - 1] };
}
const f = (x) => (Number.isNaN(x) ? '-' : x >= 1000 ? `${(x / 1000).toFixed(2)} s` : `${Math.round(x)} ms`);

const keys = [...groups.keys()].sort((a, b) => (isNaN(a) || isNaN(b) ? a.localeCompare(b) : Number(a) - Number(b)));

console.log(`### Global por ${by}${noLogin ? ' (sin login)' : ''}\n`);
console.log('| ' + by + ' | Pedidos | req/s | Errores | p50 | p95 | p99 | máx |');
console.log('|---|---|---|---|---|---|---|---|');
for (const k of keys) {
  const g = groups.get(k);
  const s = stats(g.all);
  const [a, b] = times.get(k);
  const secs = Math.max(1, (b - a) / 1000);
  console.log(`| ${k} | ${s.n} | ${(s.n / secs).toFixed(1)} | ${((100 * g.errors) / s.n).toFixed(2)} % | ${f(s.p50)} | ${f(s.p95)} | ${f(s.p99)} | ${f(s.max)} |`);
}
console.log(`\nCobros registrados: ${payments}\n`);

for (const k of keys) {
  const g = groups.get(k);
  console.log(`### Por endpoint, ${by} ${k}\n`);
  console.log('| Endpoint | Pedidos | Errores | p50 | p95 | p99 |');
  console.log('|---|---|---|---|---|---|');
  const rows = [...g.byName.entries()].map(([name, v]) => ({ name, v, s: stats(v.all) })).sort((a, b) => b.s.p95 - a.s.p95);
  for (const { name, v, s } of rows) {
    console.log(`| \`${name}\` | ${s.n} | ${((100 * v.errors) / s.n).toFixed(1)} % | ${f(s.p50)} | ${f(s.p95)} | ${f(s.p99)} |`);
  }
  console.log('');
}
