import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { LiquidacionesService } from './liquidaciones.service';

jest.mock('./pdf.service', () => ({ PdfService: jest.fn() }));

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function contract(adjustments: any[] = []) {
  return {
    id: 'c-1',
    rentAmount: '105060',
    rentCurrency: 'ARS',
    status: 'Activo',
    startDate: d('2026-09-01'),
    endDate: d('2028-08-31'),
    actualEndDate: null,
    termsVersions: [{ validFrom: d('2026-09-01'), discountPct: '10.00', discountAmount: null }],
    lessors: [],
    adjustments,
  };
}

const decAdjustment = {
  adjustmentDate: d('2026-12-01'),
  previousAmount: '100000',
  newAmount: '105060',
  isProvisional: false,
};

function build(rawDrafts: any[]) {
  const client: any = {
    liquidacion: { findMany: jest.fn().mockResolvedValue(rawDrafts.map((d: any) => ({ id: d.id }))) },
    $transaction: jest.fn(),
  };
  const adjustments = { onApplied: jest.fn(), useRentDifferences: jest.fn(), useLegacyReview: jest.fn(), useLegacyPending: jest.fn(), legacyLeftToReview: jest.fn(async () => ({ count: 0, contracts: [] })) };
  const service = new LiquidacionesService(
    { client } as unknown as PrismaService,
    { getTenantId: () => 'tenant-1', getUserId: jest.fn() } as unknown as TenantContextService,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    adjustments as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { service, client, adjustments };
}

const event = {
  tenantId: 'tenant-1',
  contractId: 'c-1',
  adjustmentId: 'adj-1',
  adjustmentDate: d('2026-12-01'),
};

describe('LiquidacionesService: recálculo de borradores tras un ajuste (DEF-133)', () => {
  it('se registra para escuchar los ajustes aplicados', () => {
    const { service, adjustments } = build([]);
    service.onModuleInit();
    expect(adjustments.onApplied).toHaveBeenCalledWith(expect.any(Function));
  });

  it('sin borradores desde el mes del ajuste no abre ninguna transacción', async () => {
    const { service, client } = build([]);
    expect(await service.refreshDraftsAfterAdjustment(event)).toBe(0);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('el aviso de un ajuste recalcula los borradores y después cobra la diferencia de los meses emitidos', async () => {
    const { service, adjustments } = build([]);
    const refresh = jest.spyOn(service, 'refreshDraftsAfterAdjustment').mockResolvedValue(0);
    const late = jest.spyOn(service, 'chargeLateAdjustment').mockResolvedValue(0);
    service.onModuleInit();
    await adjustments.onApplied.mock.calls[0][0](event);
    expect(refresh).toHaveBeenCalledWith(event);
    expect(late).toHaveBeenCalledWith(event);
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(late.mock.invocationCallOrder[0]);
    expect(adjustments.useRentDifferences).toHaveBeenCalledWith(expect.any(Function));
  });

  it('CP-2404 — el cobro de la diferencia de lo emitido corre aunque falle el recálculo', async () => {
    const { service, adjustments } = build([]);
    jest.spyOn(service, 'refreshDraftsAfterAdjustment').mockRejectedValue(new Error('roto'));
    const late = jest.spyOn(service, 'chargeLateAdjustment').mockResolvedValue(0);
    service.onModuleInit();
    await expect(adjustments.onApplied.mock.calls[0][0](event)).rejects.toThrow('roto');
    expect(late).toHaveBeenCalledWith(event);
  });
});

describe('LiquidacionesService: diferencia de un ajuste aplicado después de emitir el mes (DEF-134)', () => {
  const applied = { id: 'adj-1', ...decAdjustment };

  /** Lo que tiene la liquidación emitida: por defecto, el alquiler de antes del ajuste. */
  const emittedLines = (rent = '100000', discount = '10000') => [
    { id: 'r', type: 'Alquiler', amount: rent, currency: 'ARS', sourceType: null, rentOrigin: 'Rent' },
    { id: 'b', type: 'Descuento', amount: discount, currency: 'ARS', sourceType: 'ContractTermsVersion', rentOrigin: 'ContractDiscount' },
  ];

  function buildLate(opts: { emitted?: any[]; found?: any; mode?: string; lines?: any[] } = {}) {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      liquidacion: {
        findFirst: jest.fn(async ({ where }: any) => ({
          id: where.id,
          period: d('2026-12-01'),
          currency: 'ARS',
          contractId: 'c-1',
          expectedRentHash: null,
          lineItems: opts.lines ?? emittedLines(),
        })),
      },
    };
    const client: any = {
      $transaction: jest.fn((fn: any) => fn(tx)),
      liquidacion: { findMany: jest.fn().mockResolvedValue(opts.emitted ?? [{ id: 'liq-dec', period: d('2026-12-01') }]) },
      contract: {
        findFirst: jest.fn().mockResolvedValue(
          'found' in opts ? opts.found : { ...contract([applied]), propertyId: 'p-1' },
        ),
      },
    };
    const charges = { recordAdjustmentDifference: jest.fn().mockResolvedValue('charge-1') };
    const defaults = {
      get: jest.fn().mockResolvedValue({
        dueDay: 10,
        prorationMode: 'DiasReales',
        midMonthAdjustmentMode: 'DesdePeriodoSiguiente',
        firstDueMode: 'DiaDeInicio',
        fixedDiscountProration: 'Proporcional',
        lateAdjustmentBilling: opts.mode ?? 'Retroactivo',
      }),
    };
    const service = new LiquidacionesService(
      { client } as unknown as PrismaService,
      { getTenantId: () => 'tenant-1', getUserId: jest.fn() } as unknown as TenantContextService,
      {} as any,
      {} as any,
      defaults as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      charges as any,
      {} as any,
    );
    return { service, client, charges };
  }

  it('CP-1269 — cobra en un cargo la diferencia neta de bonificaciones de cada mes emitido desde el ajuste', async () => {
    const { service, client, charges } = buildLate();
    expect(await service.chargeLateAdjustment(event)).toBe(1);
    expect(client.liquidacion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          contractId: 'c-1',
          period: { gte: d('2026-12-01') },
          status: { notIn: ['Borrador', 'Revision', 'Anulada'] },
          // Un mes aprobado antes del cambio no recibe cargos solo (DEF-515).
          approvedRentNet: { not: null },
        },
      }),
    );
    // 105.060 − 10 % = 94.554 contra 100.000 − 10 % = 90.000.
    expect(charges.recordAdjustmentDifference).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      contract: expect.objectContaining({ id: 'c-1', propertyId: 'p-1' }),
      adjustmentId: 'adj-1',
      description: 'diferencia del ajuste del 01/12/2026 no incluida en la liquidación de 2026-12',
      amount: '4554.00',
      forPeriod: d('2026-12-01'),
    });
  });

  it('CP-1795 — una emitida que ya salió con el alquiler ajustado no lleva la diferencia', async () => {
    const { service, charges } = buildLate({ lines: emittedLines('105060', '10506') });
    expect(await service.chargeLateAdjustment(event)).toBe(0);
    expect(charges.recordAdjustmentDifference).not.toHaveBeenCalled();
  });

  it('CP-1270 — con SinRetroactivo no deja cargos', async () => {
    const { service, charges } = buildLate({ mode: 'SinRetroactivo' });
    expect(await service.chargeLateAdjustment(event)).toBe(0);
    expect(charges.recordAdjustmentDifference).not.toHaveBeenCalled();
  });

  it('sin meses emitidos, sin contrato o sin el ajuste no hace nada; un mes sin diferencia o ya cargado no suma', async () => {
    const none = buildLate({ emitted: [] });
    expect(await none.service.chargeLateAdjustment(event)).toBe(0);
    expect(none.client.contract.findFirst).not.toHaveBeenCalled();

    const gone = buildLate({ found: null });
    expect(await gone.service.chargeLateAdjustment(event)).toBe(0);

    const other = buildLate({ found: { ...contract([{ id: 'otro', ...decAdjustment }]), propertyId: 'p-1' } });
    expect(await other.service.chargeLateAdjustment(event)).toBe(0);
    expect(other.charges.recordAdjustmentDifference).not.toHaveBeenCalled();

    // Noviembre (antes del ajuste) no cambia; diciembre ya tenía su cargo.
    const repeated = buildLate({
      emitted: [
        { id: 'liq-nov', period: d('2026-11-01') },
        { id: 'liq-dec', period: d('2026-12-01') },
      ],
    });
    repeated.charges.recordAdjustmentDifference.mockResolvedValue(null);
    expect(await repeated.service.chargeLateAdjustment(event)).toBe(0);
    expect(repeated.charges.recordAdjustmentDifference).toHaveBeenCalledTimes(1);
  });
});
