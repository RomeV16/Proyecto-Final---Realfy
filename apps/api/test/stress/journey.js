/**
 * Recorrido de la prueba de estrés (docs/prueba-de-estres.md).
 *
 * Cada usuario virtual es un administrador de una de las 10 inmobiliarias sembradas
 * (reparto según su tamaño). Inicia sesión una vez y repite un recorrido realista con
 * pausas de 1 a 3 s: panel, listados con filtros y búsqueda, fichas, liquidaciones,
 * cobros y reportes.
 *
 * Escenarios (variable SCENARIO):
 *   base  10 usuarios virtuales 3 min, y a continuación 25 durante 3 min.
 *   ramp  escalones de RAMP_STEP_VUS usuarios cada RAMP_STEP_SECONDS segundos hasta
 *         RAMP_MAX_VUS; cada pedido lleva la etiqueta `step` para medir cada escalón.
 *   smoke 1 usuario virtual, 1 iteración (comprobación del recorrido).
 *
 *   k6 run -e K6_URL=https://<api> -e SCENARIO=base --out json=base.json.gz apps/api/test/stress/journey.js
 *
 * Variables: K6_URL, SCENARIO, SEED_PASSWORD, RAMP_STEP_VUS (25), RAMP_STEP_SECONDS (60),
 * RAMP_MAX_VUS (400), THINK_MIN/THINK_MAX (1 y 3 s).
 */
import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = (__ENV.K6_URL || 'http://localhost:3001').replace(/\/$/, '');
const API = `${BASE}/api`;
const PASSWORD = __ENV.SEED_PASSWORD || 'Estres-Prueba-2026!';
const SCENARIO = __ENV.SCENARIO || 'base';
const STEP_VUS = Number(__ENV.RAMP_STEP_VUS || 25);
const STEP_SECONDS = Number(__ENV.RAMP_STEP_SECONDS || 60);
const MAX_VUS = Number(__ENV.RAMP_MAX_VUS || 400);
const THINK_MIN = Number(__ENV.THINK_MIN || 1);
const THINK_MAX = Number(__ENV.THINK_MAX || 3);
const TENANTS = 10;
const WEIGHTS = [0.22, 0.17, 0.13, 0.11, 0.1, 0.08, 0.07, 0.05, 0.04, 0.03];

// Un 4xx o 5xx cuenta como error (los códigos esperados del recorrido son 2xx).
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 399 }));

const paymentsMade = new Counter('payments_registered');
const paymentPoolEmpty = new Counter('payment_pool_empty');

function buildScenarios() {
  if (SCENARIO === 'smoke') {
    return { smoke: { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '2m' } };
  }
  if (SCENARIO === 'ramp') {
    const steps = Math.ceil(MAX_VUS / STEP_VUS);
    const stages = [];
    for (let i = 1; i <= steps; i++) {
      stages.push({ target: i * STEP_VUS, duration: '15s' }); // subida hasta el escalón
      stages.push({ target: i * STEP_VUS, duration: `${STEP_SECONDS}s` }); // meseta medida
    }
    return { ramp: { executor: 'ramping-vus', startVUs: 0, stages, gracefulRampDown: '10s' } };
  }
  return {
    vu10: { executor: 'constant-vus', vus: 10, duration: '3m', gracefulStop: '15s', tags: { level: '10vu' } },
    vu25: { executor: 'constant-vus', vus: 25, duration: '3m', startTime: '3m20s', gracefulStop: '15s', tags: { level: '25vu' } },
  };
}

export const options = {
  scenarios: buildScenarios(),
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  // Umbral informativo de la ruptura: p95 > 2 s o errores > 1 %. No aborta: la tabla por escalón la arma summarize.mjs.
  thresholds: { http_req_duration: ['p(95)<2000'], http_req_failed: ['rate<0.01'] },
  noConnectionReuse: false,
};

const JSON_H = { 'Content-Type': 'application/json' };

function login(tenant) {
  const res = http.post(`${API}/auth/login`, JSON.stringify({ email: `admin-${tenant}@estres.test`, password: PASSWORD }), {
    headers: JSON_H,
    tags: { name: 'POST /auth/login' },
    timeout: '30s',
  });
  check(res, { 'login 200': (r) => r.status === 200 });
  return res.status === 200 ? res.json('tokens.accessToken') : null;
}

export function setup() {
  const t0 = Date.now();
  const data = { t0, tenants: [] };
  for (let t = 0; t < TENANTS; t++) {
    const token = login(t);
    if (!token) throw new Error(`no se pudo iniciar sesión en la inmobiliaria ${t} (¿está sembrada?)`);
    const h = { headers: { Authorization: `Bearer ${token}` }, tags: { name: 'setup' } };
    const get = (path) => http.get(`${API}${path}`, h).json();
    const ids = (path) => get(path).items.map((x) => x.id);
    const props = ids('/properties?limit=100');
    const owners = ids('/persons?role=Propietario&limit=50');
    const tenantsPeople = ids('/persons?role=Inquilino&limit=50');
    const contracts = ids('/contracts?status=Activo&limit=100');
    // Pool de cobros: liquidaciones enviadas y sin cobrar.
    const pool = [];
    for (let page = 1; page <= 30; page++) {
      const r = get(`/liquidaciones?status=Enviada,Vencida&limit=100&page=${page}`);
      for (const l of r.items) if (!l.payments || l.payments.length === 0) pool.push({ id: l.id, total: String(l.total) });
      if (page >= r.totalPages) break;
    }
    const recent = ids('/liquidaciones?limit=100');
    data.tenants.push({ props, owners, people: tenantsPeople, contracts, pool, recent });
  }
  return data;
}

// Estado por usuario virtual (los módulos de k6 se ejecutan una vez por VU).
let token = null;
let tokenAt = 0;
let myTenant = null;
let myRank = 0;

function tenantOfVu(vu) {
  const r = ((vu * 37) % 100) / 100; // dispersa los VU por el reparto de pesos
  let acc = 0;
  for (let i = 0; i < TENANTS; i++) {
    acc += WEIGHTS[i];
    if (r < acc) return i;
  }
  return TENANTS - 1;
}

const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];
const think = () => sleep(THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN));

function stepTag(data) {
  if (SCENARIO !== 'ramp') return {};
  const elapsed = (Date.now() - data.t0) / 1000;
  const per = STEP_SECONDS + 15;
  return { step: String(Math.min(Math.floor(elapsed / per) + 1, Math.ceil(MAX_VUS / STEP_VUS))) };
}

function get(path, name, extra) {
  const res = http.get(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` }, tags: { name: `GET ${name}`, ...extra }, timeout: '30s' });
  check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  think();
  return res;
}

function post(path, name, body, extra) {
  const res = http.post(`${API}${path}`, JSON.stringify(body || {}), {
    headers: { ...JSON_H, Authorization: `Bearer ${token}` },
    tags: { name: `POST ${name}`, ...extra },
    timeout: '30s',
  });
  check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  think();
  return res;
}

const SEARCH_WORDS = ['Ficticia', 'Acosta', 'Rosario', 'Pasaje', 'Gómez', 'Córdoba', 'Torres', 'Boulevard'];
const nowD = new Date();
const CUR_Y = nowD.getUTCFullYear();
const CUR_M = nowD.getUTCMonth() + 1;
const monthStr = `${CUR_Y}-${String(CUR_M).padStart(2, '0')}`;

export default function (data) {
  if (myTenant === null) {
    myTenant = tenantOfVu(__VU);
    for (let v = 1; v < __VU; v++) if (tenantOfVu(v) === myTenant) myRank++;
  }
  const d = data.tenants[myTenant];
  const tag = stepTag(data);

  if (!token || Date.now() - tokenAt > 10 * 60 * 1000) {
    token = login(myTenant);
    tokenAt = Date.now();
    if (!token) {
      sleep(2);
      return;
    }
  }

  group('panel', () => {
    get('/dashboard/stats', '/dashboard/stats', tag);
    get('/dashboard/cash-flow', '/dashboard/cash-flow', tag);
    if (Math.random() < 0.5) get('/dashboard/delinquency-rate', '/dashboard/delinquency-rate', tag);
  });

  group('propiedades', () => {
    get('/properties?limit=20', '/properties', tag);
    get(`/properties?type=Departamento&state=Alquilado&city=${encodeURIComponent(pick(['Rosario', 'Córdoba', 'Mendoza']))}&limit=20`, '/properties?filtros', tag);
    get(`/properties?search=${encodeURIComponent(pick(SEARCH_WORDS))}&limit=20`, '/properties?search', tag);
    get(`/properties/${pick(d.props)}`, '/properties/:id', tag);
  });

  group('personas', () => {
    get(`/persons?search=${encodeURIComponent(pick(SEARCH_WORDS))}&limit=20`, '/persons?search', tag);
    get('/persons?role=Inquilino&limit=20&sortBy=lastName&sortOrder=asc', '/persons?role', tag);
    get(`/persons/${pick(d.people.concat(d.owners))}`, '/persons/:id', tag);
  });

  group('contratos', () => {
    get('/contracts?status=Activo&limit=20', '/contracts?status', tag);
    get(`/contracts?search=${encodeURIComponent(pick(SEARCH_WORDS))}&limit=20`, '/contracts?search', tag);
    get(`/contracts/${pick(d.contracts)}`, '/contracts/:id', tag);
  });

  group('liquidaciones', () => {
    get(`/liquidaciones?year=${CUR_Y}&month=${CUR_M}&limit=20`, '/liquidaciones?periodo', tag);
    get('/liquidaciones?status=Enviada,Vencida&limit=20', '/liquidaciones?status', tag);
    get(`/liquidaciones/${pick(d.recent)}`, '/liquidaciones/:id', tag);
    if (Math.random() < 0.2) post('/liquidaciones/generate', '/liquidaciones/generate', { year: CUR_Y, month: CUR_M }, tag);
    get(`/payments?month=${monthStr}&limit=20`, '/payments', tag);
    if (Math.random() < 0.3) get('/payments/debt', '/payments/debt', tag);
  });

  // Registrar un cobro (1 de cada 3 recorridos). Cada usuario virtual cobra siempre sobre la misma
  // liquidación sin cobrar (la que le toca por su posición dentro de la inmobiliaria) y lo hace en cuotas
  // chicas: el pool no se agota y el saldo nunca se completa, así que todos los pedidos recorren la misma
  // ruta (caja, recibo numerado, cuenta corriente del locador).
  if (Math.random() < 0.34 && d.pool.length > 0) {
    const item = d.pool[myRank % d.pool.length];
    const res = post(
      `/liquidaciones/${item.id}/payments`,
      '/liquidaciones/:id/payments',
      { amount: '1000.00', method: 'Transferencia', paidAt: `${monthStr}-0${1 + rand(9)}T00:00:00.000Z` },
      tag,
    );
    if (res.status === 200) paymentsMade.add(1);
  } else if (d.pool.length === 0) paymentPoolEmpty.add(1);

  group('reportes', () => {
    const range = `from=${CUR_Y - 1}-01-01&to=${CUR_Y}-12-31`;
    const r = Math.random();
    if (r < 0.35) get(`/reports/cashFlow?${range}`, '/reports/cashFlow', tag);
    else if (r < 0.6) get(`/reports/morosidad?${range}`, '/reports/morosidad', tag);
    else if (r < 0.75) get(`/reports/propertyProfitability?${range}`, '/reports/propertyProfitability', tag);
    else if (r < 0.9) get(`/reports/ownerStatement?ownerId=${pick(d.owners)}&${range}`, '/reports/ownerStatement', tag);
    else get(`/reports/commissionSummary?${range}`, '/reports/commissionSummary', tag);
  });
}
