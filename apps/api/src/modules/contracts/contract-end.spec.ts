import { ConflictException } from '@nestjs/common';
import { PENDING_HANDOVER_CONTRACT } from '../../common/errors/assert-person-removable';
import { PENDING_HANDOVER, assertEndAllowed, assessContractEnd, billingEndDate, closedBillingEnd, endProblem, occupancyAfterEnd } from './contract-end';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Un doble de la base con las liquidaciones del contrato: responde las dos lecturas que hace la evaluación. */
function dbWith(rows: Array<{ id: string; period: string; status: string; total?: number; manual?: boolean }>) {
  const all = rows.map((r) => ({ id: r.id, period: d(r.period), status: r.status, total: r.total ?? 90000, lineItems: r.manual ? [{ id: 'm' }] : [] }));
  return {
    liquidacion: {
      findFirst: jest.fn(async ({ where }: any) => {
        const issued = all.filter((r) => !where.status.notIn.includes(r.status));
        issued.sort((a, b) => b.period.getTime() - a.period.getTime());
        return issued[0] ? { id: issued[0].id, period: issued[0].period, status: issued[0].status } : null;
      }),
      findMany: jest.fn(async ({ where }: any) => all.filter((r) => r.status !== 'Anulada' && r.period.getTime() >= where.period.gte.getTime())),
    },
  };
}

describe('contract-end — el fin real que comparten la entrega y la rescisión (CP-2983)', () => {
  it('el borrador del mes se prorratea, el de un mes posterior bloquea y el emitido de un mes posterior fija el mínimo', async () => {
    const end = await assessContractEnd(
      dbWith([
        { id: 'oct', period: '2026-10-01', status: 'Pagada' },
        { id: 'nov', period: '2026-11-01', status: 'Borrador' },
        { id: 'dic', period: '2026-12-01', status: 'Borrador' },
        { id: 'anulada', period: '2026-12-01', status: 'Anulada' },
      ]),
      'c1',
      d('2026-11-15'),
    );
    expect(end.settlements.map((s) => [s.id, s.outcome])).toEqual([
      ['nov', 'prorated'],
      ['dic', 'blocking'],
    ]);
    expect(end.later.map((l) => l.id)).toEqual(['dic']);
    expect(end.tooEarly).toBeNull();
    expect(endProblem(end, 'TERMINATION_TOO_EARLY', 'termination')).toMatchObject({ error: 'CONTRACT_HAS_DRAFT_SETTLEMENTS', settlements: [{ id: 'dic' }] });
    expect(() => assertEndAllowed(end, 'TERMINATION_TOO_EARLY', 'termination')).toThrow(ConflictException);
  });

  it('una fecha anterior al último período emitido devuelve el mínimo y la liquidación que lo fija', async () => {
    const end = await assessContractEnd(dbWith([{ id: 'nov', period: '2026-11-01', status: 'Enviada' }]), 'c1', d('2026-10-20'));
    expect(end.tooEarly).toMatchObject({ minimum: '2026-11-01', settlement: { id: 'nov' } });
    expect(end.settlements.map((s) => s.outcome)).toEqual(['beforeMinimum']);
    expect(endProblem(end, 'HANDOVER_TOO_EARLY', 'handover')).toMatchObject({ error: 'HANDOVER_TOO_EARLY', minimum: '2026-11-01', settlement: { id: 'nov', status: 'Enviada' } });
  });

  it('el mes emitido no se toca, el alquiler manual no se pisa y el último día del mes deja todo igual', async () => {
    const issued = await assessContractEnd(dbWith([{ id: 'nov', period: '2026-11-01', status: 'Enviada' }]), 'c1', d('2026-11-10'));
    expect(issued.settlements[0].outcome).toBe('issued');
    expect(issued.issuedThatMonth).toMatchObject({ id: 'nov' });
    expect(endProblem(issued, 'X', 'termination')).toBeNull();
    expect(() => assertEndAllowed(issued, 'X', 'termination')).not.toThrow();

    const manual = await assessContractEnd(dbWith([{ id: 'nov', period: '2026-11-01', status: 'Revision', manual: true }]), 'c1', d('2026-11-10'));
    expect(manual.settlements[0].outcome).toBe('manual');

    const lastDay = await assessContractEnd(dbWith([{ id: 'nov', period: '2026-11-01', status: 'Enviada' }]), 'c1', d('2026-11-30'));
    expect(lastDay.settlements[0].outcome).toBe('unchanged');
    expect(lastDay.issuedThatMonth).toBeNull();
  });

  it('el fin que se factura de un contrato cerrado: el fin real; uno rescindido sin fecha, el día de su cierre en Buenos Aires; uno abierto, ninguno', () => {
    expect(closedBillingEnd({ status: 'Activo', isActive: true, closedAt: null, actualEndDate: d('2026-11-15') })).toBeNull();
    expect(closedBillingEnd({ status: 'Vencido', isActive: false, closedAt: new Date(), actualEndDate: d('2026-11-15') })).toEqual(d('2026-11-15'));
    // 27/11 a las 01:00 UTC es todavía el 26/11 en Buenos Aires.
    expect(closedBillingEnd({ status: 'Rescindido', isActive: false, closedAt: new Date('2026-11-27T01:00:00Z'), actualEndDate: null })).toEqual(d('2026-11-26'));
    expect(closedBillingEnd({ status: 'Archivado', isActive: false, closedAt: new Date(), actualEndDate: null })).toBeNull();
  });
  it('R1: un rescindido de antes con prórroga de palabra factura hasta el día de su cierre, no hasta la prórroga; uno con la rescisión nueva, hasta su fecha', () => {
    const legacy = { status: 'Rescindido', isActive: false, closedAt: new Date('2026-10-15T15:00:00Z'), actualEndDate: d('2027-06-30'), terminationDate: null };
    expect(billingEndDate(legacy)).toEqual(d('2026-10-15'));
    expect(closedBillingEnd(legacy)).toEqual(d('2026-10-15'));
    // Si su fin real ya era anterior al cierre, manda el fin real.
    expect(billingEndDate({ ...legacy, actualEndDate: d('2026-09-30') })).toEqual(d('2026-09-30'));
    // Con la rescisión nueva el fin real es la fecha de la rescisión.
    expect(billingEndDate({ ...legacy, actualEndDate: d('2026-10-10'), terminationDate: d('2026-10-10') })).toEqual(d('2026-10-10'));
    // Los demás estados: su fin real tal cual.
    expect(billingEndDate({ status: 'Activo', closedAt: null, actualEndDate: d('2027-06-30') })).toEqual(d('2027-06-30'));
  });

  it('ocupación posterior al fin: días reales de cada mes y el alquiler vigente prorrateado; sin días, nada', () => {
    expect(occupancyAfterEnd(d('2026-11-10'), d('2026-11-25'), '90000')).toEqual({ from: '2026-11-11', to: '2026-11-25', days: 15, suggestedAmount: '45000.00' });
    // Cruza de mes: 20 días de noviembre (de 30) y 5 de diciembre (de 31).
    expect(occupancyAfterEnd(d('2026-11-10'), d('2026-12-05'), '90000')).toEqual({ from: '2026-11-11', to: '2026-12-05', days: 25, suggestedAmount: '74516.13' });
    expect(occupancyAfterEnd(d('2026-11-10'), d('2026-11-10'), '90000')).toBeNull();
    expect(occupancyAfterEnd(d('2026-11-10'), d('2026-11-05'), '90000')).toBeNull();
  });

  it('el rescindido pendiente de entrega se reconoce igual en los contratos y en la baja de personas', () => {
    expect(PENDING_HANDOVER_CONTRACT).toEqual(PENDING_HANDOVER);
  });
});
