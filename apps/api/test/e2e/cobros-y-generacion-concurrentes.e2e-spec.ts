import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, listeningUrl } from '../helpers/test-utils';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import {
  PersonRole,
  PropertyType,
  ContractType,
  ContractStatus,
  AdjustmentType,
  AdjustmentPeriod,
} from '@realfy/shared';

const PASSWORD = 'Password123!';
// PERF_N sube el volumen para medir tiempos; por defecto la prueba es chica.
const SIZE = Number(process.env.PERF_N ?? 8);
const RENTS = ['100000.00', '85000.50', '120000.00', '99999.99', '150000.00', '75000.00', '64000.25', '210000.00'];

/**
 * Generación de un mes con varios contratos y cobros concurrentes de una misma inmobiliaria: los
 * importes, los recibos y la caja no dependen de cuántos pedidos corren a la vez (DEF-725, DEF-726).
 */
jest.setTimeout(180000);

describe('Cobros y generación concurrentes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let url: string;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    url = await listeningUrl(app);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  const http = () => request(url);
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string) {
    const admin = await registerUser(app, {
      email: `admin@${tag}.test`,
      password: PASSWORD,
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    return { token: admin.accessToken as string, tenantId: admin.user.tenantId as string };
  }

  async function contract(token: string, i: number, rent: string) {
    const owner = (await post(token, '/persons', { firstName: `Ana${i}`, lastName: 'Locadora' }).expect(201)).body.id;
    const tenantPerson = (await post(token, '/persons', { firstName: `Ines${i}`, lastName: 'Inquilina' }).expect(201)).body.id;
    await post(token, `/persons/${tenantPerson}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', { title: `Unidad ${i}`, type: PropertyType.Departamento }).expect(201);
    return (
      await post(token, '/contracts', {
        propertyId: property.body.id,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2028-12-31T00:00:00.000Z',
        rentAmount: rent,
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Anual,
        guarantees: [],
        persons: [
          { personId: owner, role: PersonRole.Propietario },
          { personId: tenantPerson, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
  }

  async function month(token: string, n: number, month: number) {
    const contracts = [];
    for (let i = 0; i < n; i++) contracts.push(await contract(token, i, RENTS[i % RENTS.length]));
    const started = Date.now();
    const generated = (await post(token, '/liquidaciones/generate', { month, year: 2026 }).expect(201)).body;
    const elapsed = Date.now() - started;
    return { contracts, generated, elapsed };
  }

  async function send(token: string, liquidacionId: string) {
    for (const status of ['Revision', 'Aprobada', 'Enviada']) {
      await post(token, `/liquidaciones/${liquidacionId}/transition`, { status }).expect(200);
    }
  }

  const liquidaciones = async (token: string, month: number) =>
    (await get(token, `/liquidaciones?month=${month}&year=2026&limit=100`).expect(200)).body.items as any[];

  const pay = (token: string, id: string, body: Record<string, unknown>) =>
    post(token, `/liquidaciones/${id}/payments`, { method: 'Efectivo', paidAt: '2026-01-08T12:00:00.000Z', ...body });

  it('CP-4090 — generar un mes con varios contratos crea una liquidación por contrato con su alquiler exacto', async () => {
    const { token } = await agency('gen-1');
    const { contracts, generated, elapsed } = await month(token, SIZE, 2);
    console.log(`[medición] generar ${SIZE} contratos: ${elapsed} ms`);
    expect(generated).toMatchObject({ created: SIZE, skipped: 0, failed: 0, total: SIZE });
    // El resultado conserva el orden de los contratos (el de alta), no el orden en que terminó cada uno.
    expect(generated.results.map((r: any) => r.contractId)).toEqual(contracts.map((c: any) => c.id));
    const items = await liquidaciones(token, 2);
    expect(items).toHaveLength(SIZE);
    for (const [i, c] of contracts.entries()) {
      const liq = items.find((l) => l.contractId === c.id);
      expect(Number(liq.total)).toBe(Number(RENTS[i % RENTS.length]));
      expect(liq.status).toBe('Borrador');
      expect(liq.lineItems.reduce((acc: number, li: any) => acc + Number(li.amount), 0)).toBeCloseTo(Number(liq.total), 2);
    }
  });

  it('CP-4091 — generar otra vez el mes no duplica nada; dos generaciones a la vez dejan una sola liquidación por contrato', async () => {
    const { token } = await agency('gen-2');
    const { contracts } = await month(token, 6, 3);
    const again = (await post(token, '/liquidaciones/generate', { month: 3, year: 2026 }).expect(201)).body;
    expect(again).toMatchObject({ created: 0, skipped: 6, failed: 0 });
    // Un mes nuevo, dos pedidos a la vez.
    const both = await Promise.allSettled([
      post(token, '/liquidaciones/generate', { month: 4, year: 2026 }),
      post(token, '/liquidaciones/generate', { month: 4, year: 2026 }),
    ]);
    const bodies = both.map((r) => (r as PromiseFulfilledResult<any>).value.body);
    expect(both.every((r) => r.status === 'fulfilled' && (r as any).value.status === 201)).toBe(true);
    expect(bodies.reduce((acc, b) => acc + b.created, 0)).toBe(6);
    expect(bodies.reduce((acc, b) => acc + b.failed, 0)).toBe(0);
    const items = await liquidaciones(token, 4);
    expect(items).toHaveLength(6);
    expect(new Set(items.map((l) => l.contractId)).size).toBe(6);
    expect(contracts).toHaveLength(6);
  });

  const ledgerBySource = async (tenantId: string) => {
    const rows = await prisma.client.$queryRaw<{ sourceId: string; entries: number; amount: string }[]>(
      Prisma.sql`SELECT "sourceId", COUNT(*)::int AS entries, SUM("amount")::text AS amount
        FROM owner_ledger_entries WHERE "tenantId" = ${tenantId} AND "sourceType" = 'Payment' GROUP BY "sourceId"`,
    );
    return new Map(rows.map((r) => [r.sourceId, r]));
  };

  it('CP-4092 — un cobro cortado por la fila del contador responde 503, no deja nada a medias y el reintento con la misma clave lo registra una vez', async () => {
    const { token, tenantId } = await agency('cob-0');
    await month(token, 3, 1);
    const items = await liquidaciones(token, 1);
    for (const l of items) await send(token, l.id);
    const [first, second, third] = items;

    // El primer cobro crea la fila del contador de la serie y asienta la cuenta corriente de los locadores.
    const done = (await pay(token, first.id, { amount: String(first.total) }).expect(200)).body;
    expect(done.registeredPayment.receipt.number).toBe(1);
    const ledgerOne = await ledgerBySource(tenantId);
    expect(ledgerOne.size).toBe(1);
    const perPayment = [...ledgerOne.values()][0];
    expect(perPayment.entries).toBeGreaterThan(0);

    // Otra conexión retiene la fila del contador más que los 5 s que dura la transacción de un cobro.
    let release!: () => void;
    let held!: () => void;
    const acquired = new Promise<void>((resolve) => (held = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const holder = prisma.client.$transaction(
      async (tx: any) => {
        await tx.$executeRaw(
          Prisma.sql`UPDATE document_sequences SET "next" = "next" WHERE "tenantId" = ${tenantId}`,
        );
        held();
        await gate;
      },
      { timeout: 60000, maxWait: 20000 },
    );
    await acquired;
    // La transacción del cobro vence a los 5 s, pero el motor solo la da por vencida cuando la sentencia
    // bloqueada termina: se suelta la fila a los 6,5 s, con los dos cobros en espera.
    setTimeout(release, 6500);

    const keys = [randomUUID(), randomUUID()];
    const blocked = [second, third].map((l, i) => ({ l, key: keys[i] }));
    const started = Date.now();
    const rejected = await Promise.all(
      blocked.map(({ l, key }) => pay(token, l.id, { amount: String(l.total), clientRequestId: key })),
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(5000);
    for (const res of rejected) {
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ error: 'PAYMENT_BUSY', retryAfterSeconds: 2 });
      expect(res.headers['retry-after']).toBe('2');
    }
    // Nada quedó a medias: ni cobro, ni recibo, ni asientos de los locadores, ni caja de más.
    const afterFail = await liquidaciones(token, 1);
    expect(afterFail.filter((l) => l.status === 'Pagada')).toHaveLength(1);
    expect((await get(token, '/receipts?limit=100').expect(200)).body.total).toBe(1);
    expect((await ledgerBySource(tenantId)).size).toBe(1);

    await holder;

    // El reintento con la misma clave entra una sola vez; repetirlo devuelve el mismo cobro y el mismo número.
    const retried = await Promise.all(
      blocked.map(({ l, key }) => pay(token, l.id, { amount: String(l.total), clientRequestId: key }).expect(200)),
    );
    const numbers = retried.map((r) => r.body.registeredPayment.receipt.number as number).sort((a, b) => a - b);
    expect(numbers).toEqual([2, 3]);
    for (const [i, { l, key }] of blocked.entries()) {
      const again = (await pay(token, l.id, { amount: String(l.total), clientRequestId: key }).expect(200)).body;
      expect(again.idempotentReplay).toBe(true);
      expect(again.registeredPayment.receipt.number).toBe(retried[i].body.registeredPayment.receipt.number);
    }
    expect((await get(token, '/receipts?limit=100').expect(200)).body.total).toBe(3);
    // Cuenta corriente de los locadores: los mismos asientos por cobro y ninguno repetido por el reintento.
    const ledger = await ledgerBySource(tenantId);
    expect(ledger.size).toBe(3);
    for (const row of ledger.values()) expect(row.entries).toBe(perPayment.entries);
    const movements = (await get(token, '/cash-movements?limit=100').expect(200)).body.items as any[];
    expect(movements).toHaveLength(3);
  });

  it('CP-4102 — cobros concurrentes de una misma inmobiliaria: recibos únicos y consecutivos, caja y saldos exactos', async () => {
    const { token, tenantId } = await agency('cob-1');
    const N = SIZE;
    const { contracts } = await month(token, N, 1);
    const items = await liquidaciones(token, 1);
    for (const l of items) await send(token, l.id);

    const started = Date.now();
    const keys = new Map<string, string>(items.map((l) => [l.id, randomUUID()]));
    const attempt = (l: any) => pay(token, l.id, { amount: String(l.total), clientRequestId: keys.get(l.id) });
    let results = await Promise.allSettled(items.map(attempt));
    const first = results.map((r) => (r as PromiseFulfilledResult<any>).value.status as number);
    console.log(`[medición] ${N} cobros concurrentes: ${Date.now() - started} ms; estados ${JSON.stringify(first.reduce((acc: Record<number, number>, c) => ({ ...acc, [c]: (acc[c] ?? 0) + 1 }), {}))}`);
    // Nunca un 500: con el pool saturado la respuesta es 503 PAYMENT_BUSY y el reintento (misma clave) es seguro.
    expect(first.every((c) => c === 200 || c === 503)).toBe(true);
    for (let round = 0; round < 20 && results.some((r) => (r as any).value.status !== 200); round++) {
      const retried = await Promise.allSettled(
        items.map((l, i) => ((results[i] as any).value.status === 200 ? (results[i] as any).value : attempt(l))),
      );
      results = retried as typeof results;
    }
    for (const r of results) {
      expect(r.status).toBe('fulfilled');
      expect((r as PromiseFulfilledResult<any>).value.status).toBe(200);
    }
    const numbers = results
      .map((r) => (r as PromiseFulfilledResult<any>).value.body.registeredPayment.receipt.number as number)
      .sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: N }, (_, i) => i + 1));

    const after = await liquidaciones(token, 1);
    expect(after.every((l) => l.status === 'Pagada')).toBe(true);
    const total = items.reduce((acc, l) => acc + Number(l.total), 0);
    const accounts = (await get(token, '/financial-accounts').expect(200)).body.items as any[];
    const cajas = accounts.filter((a) => a.kind === 'Caja');
    expect(cajas).toHaveLength(1);
    expect(Number(cajas[0].balance)).toBeCloseTo(total, 2);
    const movements = (await get(token, '/cash-movements?limit=100').expect(200)).body.items as any[];
    expect(movements).toHaveLength(N);
    expect(movements.reduce((acc, m) => acc + Number(m.amount), 0)).toBeCloseTo(total, 2);
    const receipts = (await get(token, '/receipts?limit=100').expect(200)).body;
    expect(receipts.total).toBe(N);
    // Cuenta corriente de los locadores: los asientos de cada cobro, una vez, y la suma es lo cobrado.
    const ledger = await ledgerBySource(tenantId);
    expect(ledger.size).toBe(N);
    expect(new Set([...ledger.values()].map((r) => r.entries)).size).toBe(1);
    expect(contracts).toHaveLength(N);
  });

  it('CP-4093 — cobros parciales concurrentes de una misma liquidación: la suma no pasa el total y el excedente se rechaza', async () => {
    const { token } = await agency('cob-2');
    await month(token, 1, 1);
    const [liq] = await liquidaciones(token, 1);
    await send(token, liq.id);
    const total = Number(liq.total);
    const part = total / 4;
    const bodies = [part, part, part, part, part].map((a) => ({ amount: a.toFixed(2) }));
    const results = await Promise.allSettled(bodies.map((b) => pay(token, liq.id, b)));
    const statuses = results.map((r) => (r as PromiseFulfilledResult<any>).value.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 400]);
    const detail = (await get(token, `/liquidaciones/${liq.id}`).expect(200)).body;
    expect(detail.status).toBe('Pagada');
    const paid = (await get(token, `/liquidaciones/${liq.id}/payments`).expect(200)).body as any[];
    expect(paid.reduce((acc, p) => acc + Number(p.amount), 0)).toBeCloseTo(total, 2);
    const numbers = paid.map((p) => p.receipt?.number).filter(Boolean).sort((a: number, b: number) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4]);
  });

  it('CP-4094 — cobros concurrentes de dos inmobiliarias numeran cada una desde 1', async () => {
    const one = await agency('cob-3a');
    const two = await agency('cob-3b');
    for (const a of [one, two]) await month(a.token, 3, 1);
    const sets = [one, two];
    const all: { t: string; id: string; total: string }[] = [];
    for (const a of sets) {
      for (const l of await liquidaciones(a.token, 1)) {
        await send(a.token, l.id);
        all.push({ t: a.token, id: l.id, total: String(l.total) });
      }
    }
    const results = await Promise.allSettled(all.map((x) => pay(x.t, x.id, { amount: x.total })));
    expect(results.every((r) => (r as any).value?.status === 200)).toBe(true);
    for (const a of sets) {
      const receipts = (await get(a.token, '/receipts?limit=100').expect(200)).body.items as any[];
      expect(receipts.map((r) => r.number).sort()).toEqual(['00000001', '00000002', '00000003']);
    }
  });
});
