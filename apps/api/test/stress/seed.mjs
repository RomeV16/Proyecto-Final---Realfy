#!/usr/bin/env node
/**
 * Siembra el escenario base de la prueba de estrés (docs/prueba-de-estres.md)
 * recorriendo la API como lo haría una inmobiliaria real, de modo que la base
 * queda con todas las tablas pobladas por la propia aplicación (cuenta
 * corriente de locadores, caja, recibos, auditoría, punitorios).
 *
 * Datos 100 % sintéticos: nombres, direcciones y CUIT inventados. No usa nada
 * del piloto ni de la demostración.
 *
 * Uso:
 *   STRESS_URL=https://<api> node apps/api/test/stress/seed.mjs
 *
 * Variables (todas opcionales salvo STRESS_URL):
 *   SEED_TENANTS      inmobiliarias (10)
 *   SEED_PROPERTIES   propiedades en total (500)
 *   SEED_PERSONS      personas en total (1000)
 *   SEED_CONTRACTS    contratos en total (600: los activos más borradores)
 *   SEED_MONTHS       meses de historia (24); el último mes con historia es el anterior al actual
 *   SEED_UNPAID_MONTHS últimos meses que quedan enviados y sin cobrar (3): son el pool de cobros de k6
 *   SEED_CONCURRENCY  pedidos en paralelo por inmobiliaria (4)
 *   SEED_PASSWORD     contraseña de los administradores sintéticos
 */
const BASE = (process.env.STRESS_URL || '').replace(/\/$/, '');
if (!BASE) {
  console.error('Falta STRESS_URL (por ejemplo https://api-xxxx.up.railway.app)');
  process.exit(1);
}
const API = `${BASE}/api`;
const N_TENANTS = Number(process.env.SEED_TENANTS || 10);
const N_PROPERTIES = Number(process.env.SEED_PROPERTIES || 500);
const N_PERSONS = Number(process.env.SEED_PERSONS || 1000);
const N_CONTRACTS = Number(process.env.SEED_CONTRACTS || 600);
const MONTHS = Number(process.env.SEED_MONTHS || 24);
const UNPAID_MONTHS = Number(process.env.SEED_UNPAID_MONTHS || 3);
const CONCURRENCY = Number(process.env.SEED_CONCURRENCY || 4);
const PASSWORD = process.env.SEED_PASSWORD || 'Estres-Prueba-2026!';

/** Reparto desigual de las inmobiliarias (la mayor tiene cerca de un cuarto del total). */
const WEIGHTS = [0.22, 0.17, 0.13, 0.11, 0.1, 0.08, 0.07, 0.05, 0.04, 0.03];

// Generador pseudoaleatorio con semilla: la siembra es reproducible.
let seedState = 20261201;
function rnd() {
  seedState = (seedState * 1664525 + 1013904223) % 4294967296;
  return seedState / 4294967296;
}
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const FIRST = ['Ana', 'Beto', 'Carla', 'Diego', 'Elena', 'Facundo', 'Gabriela', 'Hernán', 'Inés', 'Joaquín', 'Karina', 'Lucas', 'Marta', 'Nicolás', 'Olga', 'Pablo', 'Rocío', 'Sergio', 'Tamara', 'Ulises', 'Valeria', 'Walter', 'Ximena', 'Yamila', 'Zoe'];
const LAST = ['Acosta', 'Benítez', 'Cabrera', 'Domínguez', 'Escobar', 'Fernández', 'Gómez', 'Herrera', 'Ibarra', 'Juárez', 'Kessler', 'Luna', 'Medina', 'Navarro', 'Ortiz', 'Peralta', 'Quiroga', 'Rojas', 'Sosa', 'Torres', 'Urquiza', 'Vega', 'Wagner', 'Yáñez', 'Zárate'];
const STREETS = ['Calle Ficticia', 'Avenida Inventada', 'Pasaje Sintético', 'Calle de Prueba', 'Boulevard Ejemplo', 'Diagonal Modelo'];
const CITIES = [['Rosario', 'Santa Fe'], ['Córdoba', 'Córdoba'], ['Mendoza', 'Mendoza'], ['La Plata', 'Buenos Aires'], ['Salta', 'Salta'], ['Neuquén', 'Neuquén']];
const TYPES = ['Departamento', 'Departamento', 'Departamento', 'Casa', 'Local', 'Oficina', 'Cochera'];
const METHODS = ['Transferencia', 'Transferencia', 'Efectivo', 'MercadoPago'];

async function call(method, path, token, body, { retries = 4 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(API + path, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* cuerpo no JSON */
      }
      if (res.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }
      if (res.status >= 400) {
        const err = new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
        err.status = res.status;
        throw err;
      }
      return json;
    } catch (e) {
      if (e.status || attempt >= retries) throw e;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
}

/**
 * Semáforo por inmobiliaria. Los cobros de una misma inmobiliaria se serializan en el servidor
 * (cerrojo de numeración de recibos), así que más pedidos de los que absorbe no aceleran nada
 * y ocupan lugares que otras inmobiliarias podrían usar.
 */
function makeLimiter(max) {
  let inflight = 0;
  const waiters = [];
  return async (fn) => {
    while (inflight >= max) await new Promise((r) => waiters.push(r));
    inflight++;
    try {
      return await fn();
    } finally {
      inflight--;
      waiters.shift()?.();
    }
  };
}

async function all(items, fn) {
  return Promise.all(items.map((it, i) => fn(it, i)));
}

const monthKey = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
const iso = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString();

function split(total, count) {
  const raw = WEIGHTS.slice(0, count);
  const sum = raw.reduce((a, b) => a + b, 0);
  const out = raw.map((w) => Math.floor((total * w) / sum));
  out[0] += total - out.reduce((a, b) => a + b, 0);
  return out;
}

async function seedTenant(t, plan) {
  const log = (m) => console.log(`[inmobiliaria ${t}] ${m}`);
  const limit = makeLimiter(CONCURRENCY);
  const api = (method, path, _token, body) =>
    limit(async () => {
      try {
        return await call(method, path, token, body);
      } catch (e) {
        if (e.status !== 401) throw e;
        await relogin();
        return call(method, path, token, body);
      }
    });
  const email = `admin-${t}@estres.test`;
  const reg = await call('POST', '/auth/register', null, { email, password: PASSWORD, firstName: 'Admin', lastName: `Estres${t}` });
  if (!reg.tokens) throw new Error('El registro dejó la cuenta sin verificar (NODE_ENV=production o con servicio de correo): corré la siembra contra un API en desarrollo o staging sin correo.');
  // El token de acceso dura 15 minutos: se renueva con un inicio de sesión cuando un pedido responde 401.
  let token = reg.tokens.accessToken;
  const relogin = async () => {
    const r = await call('POST', '/auth/login', null, { email, password: PASSWORD });
    token = r.tokens.accessToken;
  };

  // Personas: propietarios, inquilinos (uno por contrato activo) y el resto garantes y proveedores.
  const active = plan.contracts - plan.drafts;
  const nOwners = Math.max(1, Math.round(plan.persons * 0.4));
  const nTenants = Math.max(1, Math.min(active, plan.persons - nOwners));
  const nOthers = Math.max(0, plan.persons - nOwners - nTenants);
  const mk = (i, role) => ({
    firstName: pick(FIRST),
    lastName: `${pick(LAST)}`,
    email: `p${t}-${role.toLowerCase()}-${i}@estres.test`,
    phone: `+54 9 11 ${int(4000, 5999)}-${int(1000, 9999)}`,
    dni: String(int(20000000, 45000000)),
    roles: [role],
  });
  const people = [
    ...Array.from({ length: nOwners }, (_, i) => mk(i, 'Propietario')),
    ...Array.from({ length: nTenants }, (_, i) => mk(i, 'Inquilino')),
    ...Array.from({ length: nOthers }, (_, i) => mk(i, 'Garante')),
  ];
  const created = await all(people, (p) => api('POST', '/persons', token, p));
  const owners = created.slice(0, nOwners).map((p) => p.id);
  const tenants = created.slice(nOwners, nOwners + nTenants).map((p) => p.id);
  log(`${created.length} personas`);

  const props = await all(Array.from({ length: plan.properties }, (_, i) => i), async (i) => {
    const [city, province] = pick(CITIES);
    const p = await api('POST', '/properties', token, {
      title: `${pick(TYPES)} ${pick(STREETS)} ${100 + i}`,
      type: pick(TYPES),
      street: pick(STREETS),
      number: String(int(100, 4999)),
      city,
      province,
      area: int(25, 220),
      rooms: int(1, 5),
      bedrooms: int(0, 4),
      bathrooms: int(1, 3),
      price: int(150, 900) * 1000,
      currency: 'ARS',
    });
    await api('POST', `/properties/${p.id}/operations`, token, { operationType: 'Alquiler', state: 'Disponible' });
    return p.id;
  });
  log(`${props.length} propiedades`);

  // Contratos: los activos arrancan escalonados (el 80 % hace 24 meses o más, el resto en los 6 meses siguientes);
  // los borradores son ofertas de renovación sobre propiedades que ya tienen contrato.
  const now = new Date();
  const firstY = now.getUTCFullYear() + Math.floor((now.getUTCMonth() - MONTHS) / 12);
  const firstM = ((now.getUTCMonth() - MONTHS) % 12 + 12) % 12 + 1;
  const contractIds = [];
  await all(Array.from({ length: plan.contracts }, (_, i) => i), async (i) => {
    const isDraft = i >= active;
    const propertyId = props[i % props.length];
    const offset = rnd() < 0.8 ? 0 : int(1, 6);
    const sy = firstY + Math.floor((firstM - 1 + offset) / 12);
    const sm = ((firstM - 1 + offset) % 12) + 1;
    const c = await api('POST', '/contracts', token, {
      propertyId,
      contractType: 'Alquiler',
      startDate: isDraft ? iso(now.getUTCFullYear(), now.getUTCMonth() + 2, 1) : iso(sy, sm, 1),
      endDate: isDraft ? iso(now.getUTCFullYear() + 3, now.getUTCMonth() + 2, 1) : iso(sy + 3, sm, 1),
      rentAmount: `${int(250, 900) * 1000}.00`,
      rentCurrency: 'ARS',
      adjustmentType: 'FixedPercent',
      customAdjustmentPct: String(int(8, 25)),
      adjustmentPeriod: pick(['Trimestral', 'Semestral', 'Anual']),
      persons: [
        { personId: owners[i % owners.length], role: 'Propietario' },
        { personId: tenants[i % tenants.length], role: 'Inquilino' },
      ],
      guarantees: [],
    });
    if (!isDraft) {
      await api('POST', `/contracts/${c.id}/activate`, token);
      contractIds.push(c.id);
    }
  });
  log(`${plan.contracts} contratos (${active} activos)`);

  // Historia mensual: generar, aprobar, enviar y cobrar, mes a mes (los punitorios y ajustes dependen del orden).
  let created_n = 0;
  let paid_n = 0;
  for (let k = 0; k < MONTHS; k++) {
    const y = firstY + Math.floor((firstM - 1 + k) / 12);
    const m = ((firstM - 1 + k) % 12) + 1;
    const gen = await api('POST', '/liquidaciones/generate', token, { year: y, month: m });
    const ids = gen.results.filter((r) => r.status === 'created').map((r) => r.liquidacionId);
    created_n += ids.length;
    if (ids.length === 0) continue;
    for (let i = 0; i < ids.length; i += 100) await api('POST', '/liquidaciones/bulk-approve', token, { ids: ids.slice(i, i + 100) });
    for (let i = 0; i < ids.length; i += 100) await api('POST', '/liquidaciones/bulk-send', token, { ids: ids.slice(i, i + 100) });
    if (k >= MONTHS - UNPAID_MONTHS) continue; // pool de cobros para k6
    const list = [];
    for (let page = 1; ; page++) {
      const r = await api('GET', `/liquidaciones?year=${y}&month=${m}&limit=100&page=${page}`, token);
      list.push(...r.items);
      if (page >= r.totalPages) break;
    }
    await all(list, async (l) => {
      const r = rnd();
      if (r < 0.03) return; // moroso: queda sin cobrar
      const late = r < 0.1;
      const day = late ? int(20, 28) : int(3, 10);
      const paidAt = late
        ? new Date(Date.UTC(y, m - 1 + 1, day)).toISOString() // en el mes siguiente
        : iso(y, m, day);
      await api('POST', `/liquidaciones/${l.id}/payments`, token, { amount: String(l.total), method: pick(METHODS), paidAt });
      paid_n++;
    });
    log(`mes ${monthKey(y, m)}: ${ids.length} liquidaciones, acumulado cobradas ${paid_n}`);
  }
  log(`listo: ${created_n} liquidaciones, ${paid_n} cobros`);
  return { email, contracts: contractIds.length, liquidaciones: created_n, payments: paid_n };
}

const t0 = Date.now();
const props = split(N_PROPERTIES, N_TENANTS);
const persons = split(N_PERSONS, N_TENANTS);
const contracts = split(N_CONTRACTS, N_TENANTS);
const plans = props.map((p, t) => ({
  properties: p,
  persons: persons[t],
  contracts: contracts[t],
  // 1 de cada 6 contratos es un borrador (500 activos + 100 borradores en el escenario base).
  drafts: Math.round(contracts[t] / 6),
}));
console.log(`Sembrando ${N_TENANTS} inmobiliarias en ${API}`);
const result = await Promise.all(plans.map((plan, t) => seedTenant(t, plan)));
const sum = (k) => result.reduce((a, r) => a + r[k], 0);
console.log(JSON.stringify({ tenants: result.length, contracts: sum('contracts'), liquidaciones: sum('liquidaciones'), payments: sum('payments'), seconds: Math.round((Date.now() - t0) / 1000) }));
