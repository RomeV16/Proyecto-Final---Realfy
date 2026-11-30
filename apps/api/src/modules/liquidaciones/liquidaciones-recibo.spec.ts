import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { PdfRendererService } from '../../common/pdf/pdf-renderer.service';
import { LiquidacionesService } from './liquidaciones.service';
import { PdfService } from './pdf.service';

const PdfPrinter = require('pdfmake/src/printer');

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function liquidacion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'liq-1',
    tenantId: 'tenant-1',
    contractId: 'c-1',
    status: 'Revision',
    period: d('2026-11-01'),
    dueDate: d('2026-11-10'),
    subtotal: '312000.00',
    total: '312000.00',
    currency: 'ARS',
    kind: 'Mensual',
    isProvisional: false,
    receiptSeq: null,
    lineItems: [
      { id: 'li-1', type: 'Alquiler', description: 'Alquiler 11/2026', amount: '300000.00', beneficiary: 'Locador', commissionable: true },
      { id: 'li-2', type: 'Servicio', description: 'Gas 10/2026', amount: '4200.00', beneficiary: 'Ente', commissionable: false },
      { id: 'li-3', type: 'Honorario', description: 'Gestión de reparación', amount: '7800.00', beneficiary: 'Inmobiliaria', commissionable: false },
    ],
    payments: [],
    contract: {
      property: { title: 'Depto Palermo' },
      persons: [],
      lessors: [
        { validFrom: d('2025-01-01'), validTo: null, person: { firstName: 'Ana', lastName: 'Pérez' } },
        { validFrom: d('2025-01-01'), validTo: null, person: { firstName: 'Luis', lastName: 'Gómez' } },
        { validFrom: d('2020-01-01'), validTo: d('2024-12-31'), person: { firstName: 'Vieja', lastName: 'Titular' } },
      ],
    },
    ...overrides,
  };
}

function build(liq: any, nextSeq = 6) {
  const outbox = { enqueue: jest.fn().mockResolvedValue({ id: 'msg-1', status: 'Pending', statusReason: null, created: true }) };
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([{ next: nextSeq + 1 }]),
    liquidacion: { update: jest.fn().mockResolvedValue({}), findFirst: jest.fn().mockResolvedValue(liq) },
  };
  const client: any = {
    liquidacion: {
      findFirst: jest.fn().mockResolvedValue(liq),
      update: jest.fn().mockResolvedValue({}),
    },
    liquidacionLineItem: {
      findFirst: jest.fn().mockResolvedValue({ id: 'li-1', liquidacionId: 'liq-1', type: 'Extra' }),
      create: jest.fn().mockResolvedValue({ id: 'li-new' }),
      update: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    tenant: { findFirst: jest.fn().mockResolvedValue({ name: 'Inmobiliaria Demo', cuit: '30-00000000-1' }) },
    adjustmentSchedule: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn().mockImplementation((fn: any) => fn(tx)),
  };
  // Los renglones se escriben en la transacción: la transacción ve los mismos renglones y la misma fila.
  tx.liquidacionLineItem = client.liquidacionLineItem;
  tx.liquidacion.findFirst = client.liquidacion.findFirst;
  const tenantContext = { getTenantId: jest.fn().mockReturnValue('tenant-1'), getUserId: jest.fn() };
  const service = new LiquidacionesService(
    { client } as unknown as PrismaService,
    tenantContext as unknown as TenantContextService,
    new PdfService(new PdfRendererService()),
    outbox as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { pendingLines: jest.fn().mockResolvedValue({ lines: [], rowIds: [] }), markSettled: jest.fn().mockResolvedValue(0), release: jest.fn().mockResolvedValue(0) } as any,
    { pendingLines: jest.fn().mockResolvedValue([]), markImputed: jest.fn().mockResolvedValue(0), releaseFromLiquidation: jest.fn() } as any,
    { record: jest.fn(async (_tx: any, ctx: any) => ctx.payment) } as any,
  );
  // Los renglones se cambian en la transacción; la comprobación del alquiler frente al contrato
  // tiene sus propias pruebas (liquidaciones-alquiler.spec.ts).
  tx.liquidacionLineItem = client.liquidacionLineItem;
  jest.spyOn(service as any, 'rentChecksFor').mockImplementation(async (rows: any) => rows.map(() => null));
  jest.spyOn(service as any, 'assertRentLinesForTransition').mockResolvedValue({});
  return { service, client, tx, outbox };
}

describe('recibo: numeración al aprobar', () => {
  it('asigna el número de la serie de la inmobiliaria al aprobar', async () => {
    const { service, tx, client } = build(liquidacion());
    await service.transition('liq-1', { status: 'Aprobada' });

    // La primera consulta bloquea la fila; la segunda pide el número de la serie.
    const numbering = tx.$queryRaw.mock.calls.filter(([sql]: any[]) => (sql.values ?? []).includes('RECIBO_LIQUIDACION'));
    expect(numbering).toHaveLength(1);
    expect(numbering[0][0].values).toEqual([expect.any(String), 'tenant-1', 'RECIBO_LIQUIDACION']);
    expect(tx.liquidacion.update).toHaveBeenCalledWith({
      where: { id: 'liq-1' },
      data: expect.objectContaining({ status: 'Aprobada', receiptSeq: 6 }),
    });
    expect(client.liquidacion.update).not.toHaveBeenCalled();
  });

  it('el número no se reasigna si ya lo tiene', async () => {
    const { service, tx } = build(liquidacion({ status: 'Aprobada', receiptSeq: 3 }));
    await service.transition('liq-1', { status: 'Anulada' }).catch(() => undefined);
    await service.transition('liq-1', { status: 'Enviada' });

    // Ninguna llamada pide un número nuevo de la serie (anular bloquea la fila, pero no numera).
    const numbering = tx.$queryRaw.mock.calls.filter(([sql]: any[]) => (sql.values ?? []).includes('RECIBO_LIQUIDACION'));
    expect(numbering).toHaveLength(0);
    expect(tx.liquidacion.update).toHaveBeenCalledWith({
      where: { id: 'liq-1' },
      data: expect.not.objectContaining({ receiptSeq: expect.anything() }),
    });
  });

  it('los pasos que no son aprobar ni enviar no numeran', async () => {
    const { service, tx } = build(liquidacion({ status: 'Borrador' }));
    await service.transition('liq-1', { status: 'Revision' });
    const numbering = tx.$queryRaw.mock.calls.filter(([sql]: any[]) => (sql.values ?? []).includes('RECIBO_LIQUIDACION'));
    expect(numbering).toHaveLength(0);
  });

  it('el detalle muestra el número con ceros', async () => {
    const { service } = build(liquidacion({ receiptSeq: 42 }));
    expect((await service.findOne('liq-1')).receiptNumber).toBe('00000042');
    const { service: sinNumero } = build(liquidacion());
    expect((await sinNumero.findOne('liq-1')).receiptNumber).toBeNull();
  });
});

describe('envío de la liquidación al inquilino (bandeja de salida)', () => {
  const conInquilino = (email: string | null) =>
    liquidacion({
      status: 'Aprobada',
      receiptSeq: 3,
      contract: {
        property: { title: 'Depto Palermo' },
        persons: [{ role: 'Inquilino', personId: 'p-inq', person: { id: 'p-inq', firstName: 'Iris', lastName: 'Inquilina', email } }],
        lessors: [],
      },
    });

  it('al pasar a Enviada encola el mail con una clave por liquidación, sin mandarlo', async () => {
    const { service, outbox } = build(conInquilino('iris@example.com'));
    await service.transition('liq-1', { status: 'Enviada' });
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue.mock.calls[0][1]).toEqual({
      channel: 'Email',
      templateKey: 'liquidacion',
      vars: { period: 'noviembre de 2026', periodShort: '11/2026', total: '312.000,00', agency: 'Inmobiliaria Demo' },
      personId: 'p-inq',
      to: 'iris@example.com',
      relatedType: 'Liquidacion',
      relatedId: 'liq-1',
      idempotencyKey: 'Liquidacion:liq-1:Email',
      createdByUserId: null,
    });
  });

  it('sin mail del inquilino no encola nada y la transición sigue', async () => {
    const { service, outbox } = build(conInquilino(null));
    await expect(service.transition('liq-1', { status: 'Enviada' })).resolves.toBeDefined();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('un error al encolar no hace fallar la transición', async () => {
    const { service, outbox } = build(conInquilino('no-es-un-mail'));
    outbox.enqueue.mockRejectedValue(new Error('NO_CONTACT_ADDRESS'));
    await expect(service.transition('liq-1', { status: 'Enviada' })).resolves.toBeDefined();
  });
});

describe('renglones manuales: destino y comisión por defecto', () => {
  it('un renglón nuevo toma el destino y la comisión del tipo', async () => {
    const { service, client } = build(liquidacion());
    await service.addLineItem('liq-1', { type: 'Honorario', description: 'Gestión', amount: '1000' });
    expect(client.liquidacionLineItem.create.mock.calls[0][0].data).toMatchObject({
      commissionable: false,
      beneficiary: 'Inmobiliaria',
    });

    await service.addLineItem('liq-1', { type: 'Multa', description: 'Punitorio', amount: '500' });
    expect(client.liquidacionLineItem.create.mock.calls[1][0].data).toMatchObject({
      commissionable: true,
      beneficiary: 'Locador',
    });
  });

  it('se puede indicar el destino y la comisión', async () => {
    const { service, client } = build(liquidacion());
    await service.addLineItem('liq-1', {
      type: 'Extra',
      description: 'Reparación',
      amount: '1000',
      commissionable: false,
      beneficiary: 'Ente',
    });
    expect(client.liquidacionLineItem.create.mock.calls[0][0].data).toMatchObject({
      commissionable: false,
      beneficiary: 'Ente',
    });
  });

  it('al cambiar el tipo sin indicar destino rigen los del tipo nuevo', async () => {
    const { service, client } = build(liquidacion());
    await service.updateLineItem('li-1', { type: 'Servicio' });
    expect(client.liquidacionLineItem.update.mock.calls[0][0].data).toMatchObject({
      type: 'Servicio',
      commissionable: false,
      beneficiary: 'Ente',
    });
  });
});

describe('liquidación: PDF', () => {
  let docs: any[];

  beforeEach(() => {
    docs = [];
    const original = PdfPrinter.prototype.createPdfKitDocument;
    jest.spyOn(PdfPrinter.prototype, 'createPdfKitDocument').mockImplementation(function (this: any, def: any) {
      docs.push(def);
      return original.call(this, def);
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const texts = (def: any): string[] =>
    def.content.flatMap((c: any) => (typeof c.text === 'string' ? [c.text] : []));
  /** Todo lo que imprime el documento, tablas y columnas incluidas. */
  const everything = (def: any): string => JSON.stringify(def.content);

  const cobro = (id: string, amount: string, over: Record<string, unknown> = {}) => ({
    id,
    method: 'Efectivo',
    amount,
    paidAt: d('2026-11-05'),
    reference: null,
    voidedAt: null,
    receipt: { id: `rec-${id}`, series: 'RECIBO_COBRO', number: Number(id.replace(/\D/g, '')) },
    account: null,
    ...over,
  });

  it('CP-2837 (DEF-523) — el documento se titula siempre liquidación, con su número rotulado «Liquidación Nº» y su estado; nunca «Recibo»', async () => {
    for (const [status, payments] of [
      ['Enviada', []],
      ['Vencida', []],
      ['Aprobada', []],
      ['Pagada', [cobro('p1', '312000.00')]],
    ] as const) {
      docs = [];
      // Con el vencimiento por venir: una Enviada vencida se imprime «Vencida» (CP-2913).
      const { service } = build(liquidacion({ status, receiptSeq: 42, payments, dueDate: d('2099-01-10') }));
      await service.generatePdf('liq-1');
      const all = texts(docs[0]);
      expect(all).toContain('LIQUIDACIÓN');
      expect(all).toContain('Liquidación Nº 00000042');
      expect(all).toContain(`Estado: ${status}`);
      expect(everything(docs[0])).not.toMatch(/RECIBO/);
      expect(everything(docs[0])).not.toContain('Recibo Nº 00000042');
    }
  });

  it('CP-2913 — una Enviada con el vencimiento pasado imprime «Estado: Vencida», como la pantalla; con el vencimiento por venir, «Enviada»', async () => {
    for (const [dueDate, shown] of [
      [d('2020-01-10'), 'Vencida'],
      [d('2099-01-10'), 'Enviada'],
    ] as const) {
      docs = [];
      const { service } = build(liquidacion({ status: 'Enviada', receiptSeq: 7, dueDate }));
      await service.generatePdf('liq-1');
      const all = texts(docs[0]);
      expect(all).toContain(`Estado: ${shown}`);
      expect(all.filter((t) => t.startsWith('Estado:'))).toHaveLength(1);
    }
  });

  it('CP-2853 (DEF-523) — sin cobros dice «Total» y «A cobrar por cuenta y orden», sin «Son» ni «Cobrado» ni lista de cobros', async () => {
    const { service } = build(liquidacion({ status: 'Enviada', receiptSeq: 1 }));
    await service.generatePdf('liq-1');
    const all = texts(docs[0]);
    expect(all).toContain('Total: Trescientos doce mil pesos.');
    expect(all).toContain('A cobrar por cuenta y orden de Ana Pérez y Luis Gómez.');
    expect(all.some((t) => t.startsWith('Son:') || t.includes('Cobrado'))).toBe(false);
    expect(everything(docs[0])).not.toContain('Cobros registrados');
    expect(everything(docs[0])).not.toContain('Saldo pendiente');
    const columns = docs[0].content.find((c: any) => Array.isArray(c.columns));
    expect(columns.columns.map((c: any) => c.text)).toEqual(['Período: noviembre de 2026', 'Vencimiento: 10/11/2026']);
  });

  it('CP-2854 (DEF-523) — un cobro parcial lista el cobro con su recibo y el saldo pendiente, y todavía dice «A cobrar»', async () => {
    const { service } = build(liquidacion({ status: 'Enviada', receiptSeq: 1, payments: [cobro('p7', '100000.00')] }));
    await service.generatePdf('liq-1');
    const all = texts(docs[0]);
    expect(all).toContain('Cobros registrados');
    expect(all).toContain('A cobrar por cuenta y orden de Ana Pérez y Luis Gómez.');
    expect(all.some((t) => t.includes('Cobrado'))).toBe(false);
    const flat = everything(docs[0]);
    expect(flat).toContain('$ 100.000,00');
    expect(flat).toContain('"00000007"');
    expect(flat).toContain('Saldo pendiente:');
    expect(flat).toContain('$ 212.000,00');
  });

  it('CP-2855 (DEF-523) — dos cobros parciales se listan los dos, cada uno con su recibo, y el saldo es lo que falta', async () => {
    const payments = [cobro('p7', '100000.00'), cobro('p8', '150000.00', { paidAt: d('2026-11-06'), method: 'Transferencia' })];
    const { service } = build(liquidacion({ status: 'Enviada', receiptSeq: 1, payments }));
    await service.generatePdf('liq-1');
    const flat = everything(docs[0]);
    expect(flat).toContain('"00000007"');
    expect(flat).toContain('"00000008"');
    expect(flat).toContain('Transferencia bancaria');
    expect(flat).toContain('$ 62.000,00');
    expect(texts(docs[0]).some((t) => t.includes('Cobrado'))).toBe(false);
  });

  it('CP-2856 (DEF-523) — saldada por cobros: saldo cero y «Cobrado por cuenta y orden de»', async () => {
    const payments = [cobro('p7', '100000.00'), cobro('p8', '212000.00')];
    const { service } = build(liquidacion({ status: 'Pagada', receiptSeq: 1, payments }));
    await service.generatePdf('liq-1');
    const all = texts(docs[0]);
    expect(all).toContain('Cobrado por cuenta y orden de Ana Pérez y Luis Gómez.');
    expect(all.some((t) => t.startsWith('A cobrar'))).toBe(false);
    expect(everything(docs[0])).toContain('$ 0,00');
  });

  it('CP-2838 (DEF-523) — un cobro anulado no cuenta: el documento queda como sin cobros', async () => {
    const payments = [cobro('p7', '312000.00', { voidedAt: d('2026-11-06') })];
    const { service } = build(liquidacion({ status: 'Vencida', receiptSeq: 1, payments }));
    await service.generatePdf('liq-1');
    const all = texts(docs[0]);
    expect(all).toContain('A cobrar por cuenta y orden de Ana Pérez y Luis Gómez.');
    expect(everything(docs[0])).not.toContain('Cobros registrados');
    expect(everything(docs[0])).not.toContain('"00000007"');
  });

  it('CP-2839 (DEF-523) — cerrada sin cobro lo dice y no afirma ningún cobro', async () => {
    const { service } = build(
      liquidacion({ status: 'Pagada', receiptSeq: 3, total: '0.00', subtotal: '0.00', lineItems: [], closedWithoutPaymentAt: d('2026-11-08') }),
    );
    await service.generatePdf('liq-1');
    const all = texts(docs[0]);
    expect(all).toContain('Cerrada sin cobro');
    expect(all).toContain('Estado: Pagada');
    expect(all.some((t) => t.includes('Cobrado') || t.includes('A cobrar'))).toBe(false);
    expect(everything(docs[0])).not.toContain('Cobros registrados');
    expect(everything(docs[0])).not.toMatch(/RECIBO/);
  });

  it('CP-2857 (DEF-523) — la aplicación del depósito se llama «Aplicación del depósito» y no lleva recibo propio', async () => {
    const payments = [cobro('p9', '312000.00', { method: 'AplicacionDeposito', receipt: null })];
    const { service } = build(liquidacion({ status: 'Pagada', receiptSeq: 1, payments }));
    await service.generatePdf('liq-1');
    const flat = everything(docs[0]);
    expect(flat).toContain('Aplicación del depósito');
    expect(flat).not.toContain('AplicacionDeposito');
    expect(texts(docs[0])).toContain('Cobrado por cuenta y orden de Ana Pérez y Luis Gómez.');
  });

  it('agrupa los renglones por destino con su título', async () => {
    const { service } = build(liquidacion({ receiptSeq: 42 }));
    await service.generatePdf('liq-1');
    const table = docs[0].content.find((c: any) => c.table?.widths?.length === 3);
    const rows: any[][] = table.table.body;
    const titles = rows.filter((r) => r[0]?.colSpan === 3).map((r) => r[0].text);
    expect(titles).toEqual(['A favor del locador', 'A favor de entes y proveedores', 'A favor de la inmobiliaria']);
    expect(rows[1][0].text).toBe('A favor del locador');
    expect(rows[2][1].text).toBe('Alquiler 11/2026');
  });

  it('sin número todavía no imprime el rótulo del número y no agrupa si todo va al locador', async () => {
    const simple = liquidacion({
      lineItems: [{ type: 'Alquiler', description: 'Alquiler 11/2026', amount: '300000.00', beneficiary: 'Locador' }],
      total: '300000.00',
    });
    const { service } = build(simple);
    await service.generatePdf('liq-1');
    expect(texts(docs[0])).toContain('LIQUIDACIÓN');
    expect(texts(docs[0]).some((t) => t.startsWith('Liquidación Nº'))).toBe(false);
    const table = docs[0].content.find((c: any) => c.table?.widths?.length === 3);
    expect(table.table.body.some((r: any[]) => r[0]?.colSpan === 3)).toBe(false);
  });

  it('un pago a cuenta lo dice en la liquidación', async () => {
    const { service } = build(liquidacion({ isProvisional: true, kind: 'PagoACuenta', receiptSeq: 7 }));
    await service.generatePdf('liq-1');
    expect(texts(docs[0]).some((t) => t.startsWith('PAGO A CUENTA'))).toBe(true);
  });

  it('con centavos escribe pesos con centavos', async () => {
    const { service } = build(liquidacion({ total: '1234.50', subtotal: '1234.50', receiptSeq: 1 }));
    await service.generatePdf('liq-1');
    expect(texts(docs[0])).toContain('Total: Mil doscientos treinta y cuatro pesos con cincuenta centavos.');
  });

  it('CP-1877 (DEF-277) — el comprobante lista solo los cobros vigentes', async () => {
    const payments = [
      cobro('p1', '100000.00', { reference: 'vigente' }),
      cobro('p2', '212000.00', { method: 'Transferencia', paidAt: d('2026-11-06'), reference: 'rechazado', voidedAt: d('2026-11-07') }),
    ];
    const { service } = build(liquidacion({ receiptSeq: 9, payments }));
    await service.generatePdf('liq-1');
    const flat = JSON.stringify(docs[0].content);
    expect(flat).toContain('vigente');
    expect(flat).not.toContain('rechazado');
  });
});

