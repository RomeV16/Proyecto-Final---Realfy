import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { InvoicesService } from '../../src/modules/invoices/invoices.service';
import { ArcaService } from '../../src/modules/invoices/arca/arca.service';
import { PaymentVoidService } from '../../src/modules/liquidaciones/payment-void.service';
import { PersonRole, PropertyType, ContractType, ContractStatus, AdjustmentType, AdjustmentPeriod } from '@realfy/shared';

/**
 * Emisión de un comprobante sobre un cobro contra su anulación, en cada entrelazado (CP-1885):
 * la emisión se detiene con barreras en cada punto (en ARCA, con la respuesta de ARCA antes de
 * guardar, con el comprobante guardado antes de quitar la marca) y la anulación corre en ese punto,
 * libre o detenida justo después de leer el cobro. El invariante final se mira en la base: nunca un
 * cobro anulado con un comprobante vigente.
 */

interface Gate {
  reached: Promise<void>;
  wait: () => Promise<void>;
  open: () => void;
}
function gate(): Gate {
  let reach!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((r) => (reach = r));
  const opened = new Promise<void>((r) => (release = r));
  return {
    reached,
    wait: async () => {
      reach();
      await opened;
    },
    open: () => release(),
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Point = 'enArca' | 'antesDeGuardar' | 'despuesDeGuardar';
const gates: Partial<Record<Point | 'anulacion', Gate>> = {};
/** Espera en la barrera del punto si está puesta (una sola vez por barrera). */
async function at(point: Point | 'anulacion') {
  const g = gates[point];
  if (!g) return;
  delete gates[point];
  await g.wait();
}

describe('Anulación y emisión de un comprobante en carrera (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousArcaMock = process.env['ARCA_MOCK'];
  const spies: jest.SpyInstance[] = [];

  beforeAll(async () => {
    process.env['ARCA_MOCK'] = '1';
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    const emit = ArcaService.prototype.emit;
    spies.push(
      jest.spyOn(ArcaService.prototype, 'emit').mockImplementation(async function (this: ArcaService, ...args: any[]) {
        await at('enArca');
        return (emit as any).apply(this, args);
      }),
    );
    const persist = (InvoicesService.prototype as any).persistAuthorized;
    spies.push(
      jest.spyOn(InvoicesService.prototype as any, 'persistAuthorized').mockImplementation(async function (this: any, ...args: any[]) {
        await at('antesDeGuardar');
        const saved = await persist.apply(this, args);
        await at('despuesDeGuardar');
        return saved;
      }),
    );
    const check = (PaymentVoidService.prototype as any).assertNoInvoicingInProgress;
    spies.push(
      jest.spyOn(PaymentVoidService.prototype as any, 'assertNoInvoicingInProgress').mockImplementation(async function (this: any, ...args: any[]) {
        await at('anulacion');
        return check.apply(this, args);
      }),
    );
  });

  afterAll(async () => {
    for (const s of spies) s.mockRestore();
    await cleanDatabase(prisma);
    await teardownTestApp();
    if (previousArcaMock === undefined) delete process.env['ARCA_MOCK'];
    else process.env['ARCA_MOCK'] = previousArcaMock;
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);

  async function setupPayment(tag: string, opts: { otherInvoice?: boolean } = {}) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: 'Password123!', firstName: 'Admin', lastName: 'Prueba' });
    const token = admin.accessToken as string;
    const lessor = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Locadora' }).expect(201)).body.id;
    const tenant = (await post(token, '/persons', { firstName: 'Ines', lastName: 'Inquilina' }).expect(201)).body.id;
    await post(token, `/persons/${tenant}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', { title: 'Unidad', type: PropertyType.Departamento }).expect(201);
    const contract = (
      await post(token, '/contracts', {
        propertyId: property.body.id,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2028-12-31T00:00:00.000Z',
        rentAmount: '100000.00',
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Anual,
        guarantees: [],
        persons: [
          { personId: lessor, role: PersonRole.Propietario },
          { personId: tenant, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
    const sentLiquidacion = async (month: number) => {
      await post(token, '/liquidaciones/generate', { month, year: 2026 }).expect(201);
      const items = (await get(token, `/liquidaciones?contractId=${contract.id}&limit=10`).expect(200)).body.items as any[];
      const liq = items.find((l) => new Date(l.period).getUTCMonth() + 1 === month);
      for (const status of ['Revision', 'Aprobada', 'Enviada']) await post(token, `/liquidaciones/${liq.id}/transition`, { status }).expect(200);
      return liq;
    };
    const liq = await sentLiquidacion(1);
    const payment = (
      await post(token, `/liquidaciones/${liq.id}/payments`, { amount: '40000', method: 'Efectivo', paidAt: '2026-01-08' }).expect(200)
    ).body.registeredPayment;
    const issuer = (
      await post(token, '/invoices/issuers', { cuit: '20111111112', businessName: 'Inmobiliaria de prueba', fiscalCondition: 'Monotributista' }).expect(201)
    ).body;
    await post(token, `/invoices/issuers/${issuer.id}/pdv`, { number: 1 }).expect(201);
    const emitFor = (paymentId: string) =>
      post(token, '/invoices/emit', {
        issuerId: issuer.id,
        ptoVta: 1,
        cbteTipo: 11,
        concepto: 2,
        cbteFch: '2026-01-08',
        receptor: { docTipo: 99, docNro: '0', businessName: 'Ines Inquilina', fiscalCondition: 'ConsumidorFinal', condicionIVAReceptorId: 5 },
        impTotal: '40000.00',
        impNeto: '40000.00',
        fchServDesde: '2026-01-01',
        fchServHasta: '2026-01-31',
        fchVtoPago: '2026-01-10',
        paymentId,
        description: 'Alquiler 01/2026',
      }).then((r) => r);
    const emit = () => emitFor(payment.id);
    if (opts.otherInvoice) {
      // Otro cobro de la misma inmobiliaria ya facturado. El simulador de ARCA devuelve siempre el
      // mismo CAE: es el orden en que el CI encontró la falla (CP-1888).
      const feb = await sentLiquidacion(2);
      const other = (
        await post(token, `/liquidaciones/${feb.id}/payments`, { amount: '30000', method: 'Efectivo', paidAt: '2026-02-08' }).expect(200)
      ).body.registeredPayment;
      expect((await emitFor(other.id)).status).toBe(201);
    }
    const voidIt = () => post(token, `/liquidaciones/${liq.id}/payments/${payment.id}/void`, { reason: 'cheque rechazado' }).then((r) => r);
    return { payment, emit, voidIt };
  }

  /** Nunca un cobro anulado con un comprobante vigente (emitido y sin nota de crédito emitida). */
  async function invariant(paymentId: string) {
    const p = await prisma.baseClient.payment.findFirst({
      where: { id: paymentId },
      include: { comprobantes: { include: { creditNotes: true } } },
    });
    const active = (p?.comprobantes ?? []).filter(
      (c) => c.status === 'Emitido' && !c.originalComprobanteId && !c.creditNotes.some((n) => n.status === 'Emitido'),
    );
    return { voided: Boolean(p?.voidedAt), activeInvoices: active.length };
  }

  const cases: [Point, 'libre' | 'detenida', 'sola' | 'con otra factura del mismo CAE'][] = [];
  for (const point of ['enArca', 'antesDeGuardar', 'despuesDeGuardar'] as Point[]) {
    for (const mode of ['libre', 'detenida'] as const) {
      for (const other of ['sola', 'con otra factura del mismo CAE'] as const) cases.push([point, mode, other]);
    }
  }

  it.each(cases)('CP-1885 — emisión detenida %s, anulación %s, %s: nunca las dos', async (point, mode, other) => {
    const { payment, emit, voidIt } = await setupPayment(`${point}-${mode}-${other === 'sola' ? 's' : 'o'}`.toLowerCase(), {
      otherInvoice: other !== 'sola',
    });
    const emissionGate = gate();
    gates[point] = emissionGate;
    const emitting = emit();
    await emissionGate.reached;

    let voiding: Promise<request.Response>;
    if (mode === 'detenida') {
      // La anulación lee el cobro y se detiene; la emisión sigue hasta donde la dejen los bloqueos.
      const voidGate = gate();
      gates.anulacion = voidGate;
      voiding = voidIt();
      await voidGate.reached;
      emissionGate.open();
      await sleep(500);
      voidGate.open();
    } else {
      voiding = voidIt();
      await Promise.race([voiding, sleep(500)]);
      emissionGate.open();
    }
    const [emitted, voided] = await Promise.all([emitting, voiding]);
    delete gates.anulacion;

    const end = await invariant(payment.id);
    expect({ point, mode, other, broken: end.voided && end.activeInvoices > 0 }).toEqual({ point, mode, other, broken: false });
    // Una de las dos gana y la otra lo dice.
    if (voided.status === 200) expect(emitted.status).not.toBe(201);
    if (emitted.status === 201) {
      expect(voided.status).toBe(409);
      expect(['PAYMENT_INVOICE_IN_PROGRESS', 'PAYMENT_HAS_INVOICE']).toContain(voided.body.error);
    }
    expect(await prisma.baseClient.paymentInvoicingClaim.count({ where: { paymentId: payment.id } })).toBe(0);
  });
});
