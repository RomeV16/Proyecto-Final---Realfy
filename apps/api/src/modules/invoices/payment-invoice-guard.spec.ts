import { ATTEMPT_INFLIGHT_MS } from './emission.service';
import {
  clearRequiresCreditNote,
  emissionMaxLifetimeMs,
  emissionMayBeAlive,
  hasInvoicingInProgress,
  INVOICING_CLAIM_TTL_MS,
  invoicingBlock,
  invoicingTimings,
  notifyUnresolvedClaimOnce,
} from './payment-invoice-guard';

/**
 * Lo que frena la anulación de un cobro, leído de los intentos de emisión (la única fuente de verdad de una emisión):
 * CP-1872, CP-2501, CP-2503 a CP-2505, CP-2516, CP-2631 y CP-2633. Las emisiones y sus carreras se prueban en
 * `emission.cobros.spec.ts` y en `anulacion-y-emision-en-carrera.e2e-spec.ts`.
 */
const now = new Date('2026-11-29T12:00:00Z');
const minutes = (n: number) => new Date(now.getTime() - n * 60_000);

function db(attempts: any[]) {
  return {
    emissionAttempt: { findMany: jest.fn(async () => attempts) },
    comprobante: { findMany: jest.fn(async () => [] as any[]), update: jest.fn(async () => ({})) },
    auditLog: { create: jest.fn(async () => ({})) },
    user: { findMany: jest.fn(async () => [{ id: 'u-admin' }, { id: 'u-gerente' }]) },
    notification: { createMany: jest.fn(async () => ({ count: 2 })), count: jest.fn(async () => 0) },
  } as any;
}
const attempt = (over: Record<string, unknown> = {}) => ({ id: 'a-1', status: 'EnCurso', reservedAt: now, sentAt: null, lastError: null, cae: null, ...over });

describe('lo que frena la anulación de un cobro: los intentos de emisión', () => {
  it('CP-2504 — un intento reservado que todavía no pidió el CAE frena mientras no pasó su vigencia; vencido, se da por abandonado', async () => {
    expect(await invoicingBlock(db([attempt()]), 'pay-1', now)).toEqual({ code: 'IN_PROGRESS' });
    expect(await invoicingBlock(db([attempt({ reservedAt: minutes(16) })]), 'pay-1', now)).toBeNull();
    expect(await invoicingBlock(db([]), 'pay-1', now)).toBeNull();
  });

  it('CP-2503 — uno «autorizado sin guardar» (el CAE existe y el comprobante no) frena sin vencer', async () => {
    expect(await invoicingBlock(db([attempt({ status: 'SinGuardar', cae: '70000000000001', reservedAt: minutes(600), sentAt: minutes(600) })]), 'pay-1', now)).toEqual({
      code: 'IN_PROGRESS',
    });
    expect(await hasInvoicingInProgress(db([attempt({ status: 'SinGuardar' })]), 'pay-1', now)).toBe(true);
  });

  it('CP-2631 — uno que ya pidió el CAE y no terminó nunca se da por abandonado: en curso mientras puede estar vivo, resultado desconocido y trabado después', async () => {
    const alive = attempt({ sentAt: minutes(1) });
    expect(await invoicingBlock(db([alive]), 'pay-1', now)).toEqual({ code: 'IN_PROGRESS' });
    const old = attempt({ sentAt: minutes(60), reservedAt: minutes(61) });
    expect(await invoicingBlock(db([old]), 'pay-1', now)).toEqual({ code: 'RESULT_UNKNOWN', claimId: 'a-1', stuck: true });
  });

  it('CP-2516 — un intento con el plazo vencido (resultado desconocido) tiene su propio código: se resuelve solo si la llamada sigue viva; trabado si no', async () => {
    const unknown = attempt({ sentAt: minutes(2), lastError: 'ARCA did not answer within 150000 ms' });
    expect(await invoicingBlock(db([unknown]), 'pay-1', now)).toEqual({ code: 'RESULT_UNKNOWN', claimId: 'a-1', stuck: false });
    const stuck = attempt({ sentAt: minutes(60), reservedAt: minutes(61), lastError: 'ARCA did not answer within 150000 ms' });
    expect(await invoicingBlock(db([stuck]), 'pay-1', now)).toEqual({ code: 'RESULT_UNKNOWN', claimId: 'a-1', stuck: true });
  });

  it('CP-2516 — el aviso de una emisión trabada sale una sola vez por intento', async () => {
    const client = db([]);
    await notifyUnresolvedClaimOnce(client, 't-1', 'a-1');
    expect(client.notification.createMany).toHaveBeenCalledTimes(1);
    expect(client.notification.createMany.mock.calls[0][0].data[0]).toMatchObject({ entityType: 'EmissionAttempt', entityId: 'a-1' });
    client.notification.count.mockResolvedValue(1);
    await notifyUnresolvedClaimOnce(client, 't-1', 'a-1');
    expect(client.notification.createMany).toHaveBeenCalledTimes(1);
  });

  it('CP-2501 y CP-2505 — un solo juego de plazos: el plazo total y la vida de una emisión caben en el plazo por intento y en la vigencia de la reserva', () => {
    expect(invoicingTimings.totalMs).toBeLessThan(emissionMaxLifetimeMs());
    expect(emissionMaxLifetimeMs()).toBeLessThan(ATTEMPT_INFLIGHT_MS);
    expect(emissionMaxLifetimeMs()).toBeLessThan(INVOICING_CLAIM_TTL_MS);
    const young = { reservedAt: new Date(now.getTime() - emissionMaxLifetimeMs() + 1000) };
    const old = { reservedAt: new Date(now.getTime() - emissionMaxLifetimeMs() - 1000) };
    expect(emissionMayBeAlive(young, now)).toBe(true);
    expect(emissionMayBeAlive(old, now)).toBe(false);
    expect(emissionMayBeAlive({ reservedAt: old.reservedAt, sentAt: young.reservedAt }, now)).toBe(true);
  });

  it('CP-2633 — «requiere nota de crédito» se apaga cuando las notas de crédito suman el total, con auditoría y usuario', async () => {
    const client = db([]);
    const original = { id: 'o-1', tenantId: 't-1', requiresCreditNote: true, impTotal: '1000.00' };
    client.comprobante.findMany.mockResolvedValue([{ impTotal: '400.00' }]);
    expect(await clearRequiresCreditNote(client, original, { id: 'n-1', impTotal: '400.00' }, { userId: 'u-1' })).toBe(false);
    client.comprobante.findMany.mockResolvedValue([{ impTotal: '400.00' }, { impTotal: '600.00' }]);
    expect(await clearRequiresCreditNote(client, original, { id: 'n-2', impTotal: '600.00' }, { userId: 'u-1' })).toBe(true);
    expect(client.comprobante.update).toHaveBeenCalledWith({ where: { id: 'o-1' }, data: { requiresCreditNote: false } });
    expect(client.auditLog.create.mock.calls[0][0].data).toMatchObject({ userId: 'u-1', entityId: 'o-1' });
    expect(await clearRequiresCreditNote(client, { ...original, requiresCreditNote: false }, { id: 'n-3', impTotal: '1' })).toBe(false);
  });
});
