import { INestApplication } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PANEL_NOW, panelId, seedPanelScenario } from '../helpers/panel-seed';

/**
 * CP-4070 a CP-4089: caracterización del panel, la deuda y los reportes (DEF-723, DEF-724, DEF-729).
 *
 * Fija la salida exacta de `GET /dashboard/stats`, `GET /dashboard/delinquency-rate`, `GET /payments/debt` y de los
 * reportes de rentabilidad por propiedad, flujo de caja, morosidad y comisiones, sobre una inmobiliaria con varios
 * contratos, monedas y estados, cobros parciales y anulados, una propiedad eliminada y una segunda inmobiliaria que no
 * tiene que aparecer. El reloj se fija en el 15/06/2026: la salida es la misma cada día. Las agregaciones en la base
 * tienen que dar los mismos números que las lecturas completas que reemplazaron.
 *
 * `PANEL_GOLDEN=write` reescribe el archivo de referencia (solo se hace al cambiar a propósito el contrato de salida).
 */
const GOLDEN = path.join(__dirname, '..', 'fixtures', 'panel-deuda-y-reportes.golden.json');

/** Solo la fecha queda fija: los temporizadores y el motor de la base siguen funcionando. */
const DATE_ONLY = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
] as const;

const reads = (p: string): Array<[string, string]> => [
  ['stats', '/api/dashboard/stats'],
  ['delinquencyRate', '/api/dashboard/delinquency-rate'],
  ['debt', '/api/payments/debt'],
  ['profitability', '/api/reports/propertyProfitability'],
  ['profitabilityRange', '/api/reports/propertyProfitability?from=2026-04-01&to=2026-05-31'],
  ['profitabilityProperty', `/api/reports/propertyProfitability?propertyId=${panelId(p, 'p1')}`],
  ['cashFlow', '/api/reports/cashFlow'],
  ['cashFlowRange', '/api/reports/cashFlow?from=2026-03-01&to=2026-06-30'],
  ['morosidad', '/api/reports/morosidad'],
  ['morosidadRange', '/api/reports/morosidad?from=2026-03-01&to=2026-03-31'],
  ['morosidadProperty', `/api/reports/morosidad?propertyId=${panelId(p, 'p6')}`],
  ['morosidadContract', `/api/reports/morosidad?contractId=${panelId(p, 'c1')}`],
  ['commissions', '/api/reports/commissionSummary'],
  ['commissionsRange', '/api/reports/commissionSummary?from=2026-04-01&to=2026-04-30'],
  ['commissionsContract', `/api/reports/commissionSummary?contractId=${panelId(p, 'c2')}`],
];

describe('Panel, deuda y reportes: la salida no cambia (e2e)', () => {
  let app: INestApplication;
  let tokenA: string;
  let tokenB: string;
  const actual: Record<string, unknown> = {};
  // El escenario fija el ambiente de facturación (simulado): sin certificado ni simulador los reportes no filtran por
  // ambiente y los comprobantes de homologación entrarían en lo facturado.
  const previousArcaMock = process.env['ARCA_MOCK'];

  const get = async (token: string, url: string) => {
    const res = await request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${token}`).expect(200);
    return res.body;
  };

  beforeAll(async () => {
    process.env['ARCA_MOCK'] = '1';
    ({ app } = await setupTestApp());
    await cleanDatabase();
    jest.useFakeTimers({ now: PANEL_NOW, doNotFake: [...DATE_ONLY] });
    const a = await registerUser(app, { email: 'admin@panel-a.test', password: 'Password123!', firstName: 'Ada', lastName: 'Uno' });
    const b = await registerUser(app, { email: 'admin@panel-b.test', password: 'Password123!', firstName: 'Beto', lastName: 'Dos' });
    tokenA = a.accessToken;
    tokenB = b.accessToken;
    await seedPanelScenario(rawPrisma(), a.user.tenantId, 'A');
    // La otra inmobiliaria tiene el mismo escenario con otros ids: si algo se cruza, los números de A cambian.
    await seedPanelScenario(rawPrisma(), b.user.tenantId, 'B');
    for (const [key, url] of reads('A')) actual[`A.${key}`] = await get(tokenA, url);
    for (const [key, url] of reads('B')) actual[`B.${key}`] = await get(tokenB, url);
  });

  afterAll(async () => {
    jest.useRealTimers();
    if (previousArcaMock === undefined) delete process.env['ARCA_MOCK'];
    else process.env['ARCA_MOCK'] = previousArcaMock;
    await cleanDatabase();
    await teardownTestApp();
  });

  const golden: Record<string, unknown> = process.env['PANEL_GOLDEN'] === 'write' ? {} : JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));

  it('escribe la referencia cuando se pide', () => {
    if (process.env['PANEL_GOLDEN'] !== 'write') return;
    fs.writeFileSync(GOLDEN, `${JSON.stringify(actual, null, 2)}\n`);
  });

  /**
   * Las liquidaciones de un mismo período no tienen un orden definido en la deuda (antes salían en el orden físico de
   * la tabla): se comparan ordenadas por período e id. Lo que sí es contrato es qué filas hay y sus saldos.
   */
  const canon = (key: string, body: any) =>
    key === 'debt'
      ? { ...body, items: [...body.items].sort((x: any, y: any) => `${x.period}|${x.id}`.localeCompare(`${y.period}|${y.id}`)) }
      : body;

  // Una prueba por lectura: un cambio señala cuál de las salidas se movió.
  const cases: Array<[string, string]> = [
    ['CP-4070', 'stats'],
    ['CP-4071', 'delinquencyRate'],
    ['CP-4072', 'debt'],
    ['CP-4073', 'profitability'],
    ['CP-4074', 'profitabilityRange'],
    ['CP-4075', 'profitabilityProperty'],
    ['CP-4076', 'cashFlow'],
    ['CP-4077', 'cashFlowRange'],
    ['CP-4078', 'morosidad'],
    ['CP-4079', 'morosidadRange'],
    ['CP-4080', 'morosidadProperty'],
    ['CP-4081', 'morosidadContract'],
    ['CP-4082', 'commissions'],
    ['CP-4083', 'commissionsRange'],
    ['CP-4084', 'commissionsContract'],
  ];
  for (const [cp, key] of cases) {
    it(`${cp} — ${key} de la inmobiliaria A da la misma salida`, () => {
      if (process.env['PANEL_GOLDEN'] === 'write') return;
      expect(canon(key, actual[`A.${key}`])).toEqual(canon(key, golden[`A.${key}`]));
    });
  }

  it('CP-4085 — la otra inmobiliaria obtiene lo suyo y la salida de A no se mezcla con ella', () => {
    if (process.env['PANEL_GOLDEN'] === 'write') return;
    for (const [key] of reads('B')) expect(canon(key, actual[`B.${key}`])).toEqual(canon(key, golden[`B.${key}`]));
    // Los escenarios son iguales salvo los ids: los totales coinciden, ninguna fila se duplica.
    const stripA: any = actual['A.stats'];
    const stripB: any = actual['B.stats'];
    expect(stripA.collections).toEqual(stripB.collections);
    expect(stripA.agenda.totals).toEqual(stripB.agenda.totals);
  });

  it('CP-4086 — los números del escenario: cobrado del mes, pendiente, vencida, deuda por moneda y morosidad', () => {
    // Cifras calculadas a mano sobre el escenario sembrado (15/06/2026), independientes del archivo de referencia.
    const stats: any = actual['A.stats'];
    expect(stats.collections).toEqual({ total: 935002, pagada: 200001, pendiente: 290001, vencida: 445001, rate: 21, period: '2026-06', count: 5 });
    expect(stats.delinquency).toEqual({ overdueAmount: 445001, rate: 48, rentRollRate: 87 });
    expect(stats.pendingLiquidaciones).toBe(11);
    expect(stats.byCurrency.map((c: any) => c.currency)).toEqual(['EUR', 'USD']);
    expect((actual['A.debt'] as any).byCurrency).toEqual([
      { currency: 'ARS', vencida: { count: 5, monto: '445000.50' }, pendiente: { count: 4, monto: '380000.50' } },
      { currency: 'USD', vencida: { count: 2, monto: '1300.00' }, pendiente: { count: 0, monto: '0.00' } },
    ]);
    expect((actual['A.delinquencyRate'] as any).current).toBe(23.08);
    // Un solo cobro con comisión por porcentaje redondeada por cobro: 5 % de 100000,10 y de 64999,90 y de 150000.
    expect((actual['A.profitability'] as any).rows[0]).toMatchObject({ propiedad: 'Depto Palermo', cobrado: '315000.00', comisiones: '15750.01' });
  });
});
