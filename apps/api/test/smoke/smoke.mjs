#!/usr/bin/env node
/**
 * CP-60 — Smoke sobre un despliegue (docs/calidad/02-plan-de-pruebas.md, nivel "smoke").
 *
 * Verifica que una instancia recién desplegada arranca, conecta a la base,
 * autentica, sirve el módulo de índices, encola y termina una generación de liquidaciones (202 + tarea) y aplica la
 * regla de destinatarios de reportes (solo personal activo). Sin dependencias: Node ≥ 20 con fetch.
 *
 *   node apps/api/test/smoke/smoke.mjs --url https://api.ejemplo.com
 *   pnpm --filter @realfy/api test:smoke -- --url http://localhost:3001
 *
 * Sale con 0 si todos los pasos pasan y con 1 ante el primer fallo.
 */
import { execFileSync } from 'node:child_process';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const BASE = (args.url ?? process.env.SMOKE_URL ?? 'http://localhost:3001').replace(/\/$/, '');
const TIMEOUT_MS = Number(args.timeout ?? 15_000);

const results = [];
let token = null;

async function call(method, path, { body, auth } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(auth && token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* respuesta no JSON */ }
    return { status: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Marca verificado el correo de una cuenta recién registrada, directo en la base (`--db` o SMOKE_DATABASE_URL; contra un
 * localhost, la del despliegue efímero de CI). Hace falta el cliente `psql`.
 */
function markVerified(email) {
  const url = args.db ?? process.env.SMOKE_DATABASE_URL ?? (/localhost|127\.0\.0\.1/.test(BASE) ? 'postgresql://realfy:realfy@localhost:5432/realfy_smoke' : null);
  if (!url) throw new Error('la cuenta quedó sin verificar y no hay base para marcarla: pasá --db o SMOKE_DATABASE_URL');
  const sql = `UPDATE users SET "emailVerificationPending" = false, "emailVerifiedAt" = now() WHERE email = '${email.replace(/'/g, "''")}'`;
  execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-c', sql], { stdio: 'pipe' });
}

async function step(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - started, detail });
    console.log(`✔ ${name} (${Date.now() - started} ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push({ name, ok: false, ms: Date.now() - started, detail: String(err.message ?? err) });
    console.error(`✖ ${name} — ${err.message ?? err}`);
    throw err;
  }
}

function expect(cond, message) {
  if (!cond) throw new Error(message);
}

const stamp = Date.now();

try {
  await step('GET /api/health responde ok con base conectada', async () => {
    const { status, json } = await call('GET', '/api/health');
    expect(status === 200, `HTTP ${status}`);
    expect(json?.status === 'ok', `status=${json?.status}`);
    expect(json?.db === 'connected', `db=${json?.db}`);
    return `db=${json.db} sha=${json.buildSha ?? 'sin dato'}`;
  });

  await step('POST /api/auth/register crea una inmobiliaria y devuelve tokens', async () => {
    const { status, json } = await call('POST', '/api/auth/register', {
      body: {
        email: `smoke-${stamp}@realfy.test`,
        password: `Smoke${stamp}!a`,
        firstName: 'Smoke',
        lastName: 'Test',
      },
    });
    expect(status === 201, `HTTP ${status}: ${JSON.stringify(json).slice(0, 200)}`);
    if (json?.emailVerificationPending) {
      // En producción la cuenta nueva no ingresa hasta que su dueño abre el enlace que le llega por correo: el despliegue
      // efímero no tiene servicio de correo, así que se la marca verificada en su base (la única vía fuera de la API).
      expect(!json.tokens, 'una cuenta sin verificar no puede traer tokens');
      const refused = await call('POST', '/api/auth/login', { body: { email: `smoke-${stamp}@realfy.test`, password: `Smoke${stamp}!a` } });
      expect(refused.status === 403 && refused.json?.error === 'EMAIL_NOT_VERIFIED', `el ingreso sin verificar debía dar 403 EMAIL_NOT_VERIFIED, dio HTTP ${refused.status}`);
      markVerified(`smoke-${stamp}@realfy.test`);
      const login = await call('POST', '/api/auth/login', { body: { email: `smoke-${stamp}@realfy.test`, password: `Smoke${stamp}!a` } });
      expect(login.status === 200, `ingreso tras verificar: HTTP ${login.status}`);
      token = login.json.tokens.accessToken;
      return `tenant=${json.user?.tenantId} (verificada en la base)`;
    }
    expect(typeof json?.tokens?.accessToken === 'string', 'sin accessToken');
    token = json.tokens.accessToken;
    return `tenant=${json.user?.tenantId}`;
  });

  await step('GET /api/index-data lista paginado para la inmobiliaria nueva', async () => {
    const { status, json } = await call('GET', '/api/index-data?limit=5', { auth: true });
    expect(status === 200, `HTTP ${status}`);
    expect(Array.isArray(json?.items), 'items no es lista');
    expect(json.page === 1 && json.limit === 5, `page=${json.page} limit=${json.limit}`);
    return `total=${json.total}`;
  });

  await step('POST /api/index-data acepta una carga manual (RF-14)', async () => {
    const { status, json } = await call('POST', '/api/index-data', {
      auth: true,
      body: { indexType: 'ICL', period: '2026-01-01T00:00:00.000Z', value: '36.94', source: 'smoke' },
    });
    expect(status === 201, `HTTP ${status}: ${JSON.stringify(json).slice(0, 200)}`);
    expect(json?.indexType === 'ICL', 'indexType inesperado');
    return `id=${json.id}`;
  });

  await step('GET /api/index-data/latest devuelve el valor recién cargado', async () => {
    const { status, json } = await call('GET', '/api/index-data/latest', { auth: true });
    expect(status === 200, `HTTP ${status}`);
    const icl = Array.isArray(json) ? json.find((r) => r.indexType === 'ICL') : null;
    expect(icl && Number(icl.latest?.value) === 36.94, 'el ICL cargado no aparece como último valor');
    return 'ICL=36.94';
  });

  await step('POST /api/liquidaciones/generate encola la generación (202) y la tarea termina', async () => {
    const now = new Date();
    const { status, json } = await call('POST', '/api/liquidaciones/generate', {
      auth: true,
      body: { month: now.getUTCMonth() + 1, year: now.getUTCFullYear() },
    });
    // 202 + jobId es lo normal; 201 + resumen es la salida de emergencia (GENERATION_JOBS_INLINE=1).
    expect(status === 202 || status === 201, `HTTP ${status}: ${JSON.stringify(json).slice(0, 200)}`);
    if (status === 201) return 'generación en línea (201)';
    expect(typeof json?.jobId === 'string', 'la respuesta 202 no trae jobId');
    const deadline = Date.now() + 120_000;
    let job = json;
    while (job.status !== 'Terminada') {
      expect(job.status !== 'Fallida', `la generación falló: ${job.error}`);
      expect(Date.now() < deadline, `la generación sigue en ${job.status} tras 120 s`);
      await new Promise((r) => setTimeout(r, 1_000));
      const poll = await call('GET', `/api/liquidaciones/generate/${job.jobId}`, { auth: true });
      expect(poll.status === 200, `consulta de la tarea: HTTP ${poll.status}`);
      job = poll.json;
    }
    return `jobId=${job.jobId} Terminada`;
  });

  await step('POST /api/report-schedules solo acepta destinatarios del personal activo', async () => {
    const mail = `smoke-${stamp}@realfy.test`;
    const base = { reportType: 'cashFlow', frequency: 'monthly' };
    const outside = await call('POST', '/api/report-schedules', { auth: true, body: { ...base, recipients: [`ajeno-${stamp}@example.com`] } });
    expect(outside.status === 400 && outside.json?.error === 'REPORT_RECIPIENT_NOT_ALLOWED', `un correo ajeno debía dar 400 REPORT_RECIPIENT_NOT_ALLOWED, dio HTTP ${outside.status}`);
    const own = await call('POST', '/api/report-schedules', { auth: true, body: { ...base, recipients: [mail] } });
    expect(own.status === 201, `un usuario del personal debía dar 201, dio HTTP ${own.status}: ${JSON.stringify(own.json).slice(0, 200)}`);
    return 'ajeno 400, del personal 201';
  });

  await step('GET /api/index-data sin token responde 401', async () => {
    const { status } = await call('GET', '/api/index-data');
    expect(status === 401, `HTTP ${status}`);
  });
} catch {
  // el paso ya quedó registrado
}

const failed = results.filter((r) => !r.ok).length;
const summary = {
  url: BASE,
  at: new Date().toISOString(),
  passed: results.length - failed,
  failed,
  steps: results,
};
console.log(`\nSmoke ${BASE}: ${summary.passed} pasos ok, ${failed} fallidos`);
if (args.json) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(String(args.json), JSON.stringify(summary, null, 2));
}
process.exit(failed ? 1 : 0);
