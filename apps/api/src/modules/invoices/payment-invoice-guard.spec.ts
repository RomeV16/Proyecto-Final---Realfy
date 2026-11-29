import { Logger } from '@nestjs/common';
import {
  ARCA_TOTAL_TIMEOUT_MS,
  beginPaymentInvoicing,
  emissionMayBeAlive,
  endPaymentInvoicing,
  hasInvoicingInProgress,
  INVOICING_CLAIM_TTL_MS,
  markPaymentInvoicingAuthorized,
  runArcaWithinClaim,
  storePaymentComprobante,
} from './payment-invoice-guard';

/**
 * Marca de emisión de un comprobante sobre un cobro (DEF-274, DEF-435 a DEF-439; CP-1872, CP-1882,
 * CP-1899, CP-2500 a CP-2505).
 */
function db(voidedAt: Date | null | undefined, claims: any[] = []) {
  const client: any = {
    $queryRaw: jest.fn(async () => (voidedAt === undefined ? [] : [{ voidedAt }])),
    paymentInvoicingClaim: {
      create: jest.fn(async () => ({ id: 'claim-1' })),
      delete: jest.fn(async () => ({})),
      deleteMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
      findMany: jest.fn(async () => claims),
      findFirst: jest.fn(async () => ({ paymentId: 'pay-1', tenantId: 't-1', authorizedAt: null, outcome: null, startedAt: new Date() })),
    },
    comprobante: { count: jest.fn(async () => 0), create: jest.fn(async ({ data }: any) => ({ id: 'cmp-1', ...data })) },
    auditLog: { create: jest.fn(async () => ({})) },
    user: { findMany: jest.fn(async () => [{ id: 'u-admin' }, { id: 'u-gerente' }]) },
    notification: { createMany: jest.fn(async () => ({ count: 2 })) },
  };
  client.$transaction = jest.fn((fn: any) => fn(client));
  return client;
}
const now = new Date('2026-11-29T12:00:00Z');
const claim = (over: Record<string, unknown> = {}) => ({
  id: 'claim-1',
  startedAt: now,
  authorizedAt: null,
  finishedAt: null,
  outcome: null,
  cae: null,
  cbteTipo: null,
  puntoDeVenta: null,
  numero: null,
  ...over,
});

describe('marca de emisión sobre un cobro', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  it('CP-1872 — un cobro vigente se bloquea, se relee y deja su propia marca; anulado 409; inexistente 404', async () => {
    const client = db(null);
    expect(await beginPaymentInvoicing(client, 't-1', 'pay-1')).toBe('claim-1');
    expect(client.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(client.paymentInvoicingClaim.create).toHaveBeenCalledWith({ data: { tenantId: 't-1', paymentId: 'pay-1' }, select: { id: true } });
    expect((await beginPaymentInvoicing(db(new Date()), 't-1', 'pay-1').catch((e) => e)).getResponse()).toMatchObject({ error: 'PAYMENT_VOIDED' });
    expect((await beginPaymentInvoicing(db(undefined), 't-1', 'pay-1').catch((e) => e)).getResponse()).toMatchObject({ error: 'PAYMENT_NOT_FOUND' });
  });

  it('CP-2504 (DEF-438) — con otra marca vigente sobre el cobro, una segunda emisión responde 409; una abandonada no frena', async () => {
    const running = db(null, [claim({ startedAt: new Date() })]);
    const second = await beginPaymentInvoicing(running, 't-1', 'pay-1').catch((e) => e);
    expect(second.getResponse()).toMatchObject({ error: 'PAYMENT_INVOICE_IN_PROGRESS' });
    expect(running.paymentInvoicingClaim.create).not.toHaveBeenCalled();
    const stuck = db(null, [claim({ startedAt: new Date(Date.now() - 60 * 60_000), authorizedAt: new Date() })]);
    expect((await beginPaymentInvoicing(stuck, 't-1', 'pay-1').catch((e) => e)).getResponse()).toMatchObject({ error: 'PAYMENT_INVOICE_IN_PROGRESS' });
    const abandoned = db(null, [claim({ startedAt: new Date(Date.now() - 60 * 60_000) })]);
    expect(await beginPaymentInvoicing(abandoned, 't-1', 'pay-1')).toBe('claim-1');
  });

  it('CP-2500 (DEF-435) — al guardar con el cobro vigente, comprobante y quita de la marca van en la misma transacción con la fila bloqueada', async () => {
    const client = db(null);
    const saved = await storePaymentComprobante(client, 'claim-1', { tenantId: 't-1', paymentId: 'pay-1', cae: 'C', numero: 2 });
    expect(client.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(saved.requiresCreditNote).toBeUndefined();
    expect(client.paymentInvoicingClaim.deleteMany).toHaveBeenCalledWith({ where: { id: 'claim-1' } });
    expect(client.auditLog.create).not.toHaveBeenCalled();
  });

  it('CP-2500 (DEF-435) — con el cobro anulado mientras tanto, el comprobante se guarda marcado «requiere nota de crédito», con auditoría y aviso', async () => {
    const client = db(new Date());
    const saved = await storePaymentComprobante(client, 'claim-1', { tenantId: 't-1', paymentId: 'pay-1', cae: 'C', cbteTipo: 11, puntoDeVenta: 1, numero: 2 });
    expect(saved).toMatchObject({ requiresCreditNote: true, requiresCreditNoteReason: expect.stringContaining('nota de crédito') });
    expect(client.paymentInvoicingClaim.deleteMany).not.toHaveBeenCalled();
    expect(client.paymentInvoicingClaim.updateMany).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: { outcome: 'CobroAnulado', finishedAt: expect.any(Date), authorizedAt: expect.any(Date) },
    });
    expect(client.auditLog.create.mock.calls[0][0].data).toMatchObject({
      entity: 'Comprobante',
      changes: { operation: 'comprobante.requires-credit-note', paymentId: 'pay-1', cae: 'C', numero: 2 },
    });
    expect(client.notification.createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(client.notification.createMany.mock.calls[0][0].data[0]).toMatchObject({ type: 'SystemAlert', entityType: 'Comprobante', entityId: 'cmp-1' });
  });

  it('CP-2502 (DEF-437) — marcar la autorización guarda la emisión; si falla, reintenta, lo registra con el CAE y devuelve false', async () => {
    const client = db(null);
    expect(await markPaymentInvoicingAuthorized(client, 'claim-1', { cae: '7412', cbteTipo: 11, puntoDeVenta: 3, numero: 42 })).toBe(true);
    expect(client.paymentInvoicingClaim.update).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: { authorizedAt: expect.any(Date), cae: '7412', cbteTipo: 11, puntoDeVenta: 3, numero: 42 },
    });
    client.paymentInvoicingClaim.update.mockClear();
    client.paymentInvoicingClaim.update.mockRejectedValue(new Error('db down'));
    expect(await markPaymentInvoicingAuthorized(client, 'claim-1', { cae: '123' }, { paymentId: 'pay-1' })).toBe(false);
    expect(client.paymentInvoicingClaim.update).toHaveBeenCalledTimes(3);
    expect(logged.mock.calls.at(-1)?.[1]).toMatchObject({ claimId: 'claim-1', cae: '123', paymentId: 'pay-1', error: 'db down' });
  });

  it('al terminar sin CAE la marca se quita con la fila del cobro bloqueada; autorizada o desconocida queda, con su fin; los errores se registran', async () => {
    const plain = db(null);
    await endPaymentInvoicing(plain, 'claim-1');
    expect(plain.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(plain.$queryRaw.mock.calls[0][0].values).toEqual(['pay-1', 't-1']);
    expect(plain.paymentInvoicingClaim.delete).toHaveBeenCalledWith({ where: { id: 'claim-1' } });

    const notStored = db(null);
    await endPaymentInvoicing(notStored, 'claim-1', { authorizedNotStored: true });
    expect(notStored.paymentInvoicingClaim.delete).not.toHaveBeenCalled();
    expect(notStored.paymentInvoicingClaim.update).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: { finishedAt: expect.any(Date), outcome: 'AutorizadoSinGuardar', authorizedAt: expect.any(Date) },
    });

    const unknown = db(null);
    unknown.paymentInvoicingClaim.findFirst.mockResolvedValue({ paymentId: 'pay-1', tenantId: 't-1', authorizedAt: null, outcome: 'Desconocido' });
    await endPaymentInvoicing(unknown, 'claim-1');
    expect(unknown.paymentInvoicingClaim.delete).not.toHaveBeenCalled();
    expect(unknown.paymentInvoicingClaim.update).toHaveBeenCalledWith({ where: { id: 'claim-1' }, data: { finishedAt: expect.any(Date), authorizedAt: expect.any(Date) } });

    const failing = db(null);
    failing.paymentInvoicingClaim.delete.mockRejectedValue(new Error('gone'));
    await expect(endPaymentInvoicing(failing, 'claim-1')).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalled();
  });

  it('CP-2503 (DEF-439) — una marca autorizada solo se resuelve con un comprobante de ESE cobro que coincida en CAE, tipo, punto de venta y número', async () => {
    const f2 = claim({ authorizedAt: now, cae: 'CAE', cbteTipo: 11, puntoDeVenta: 3, numero: 2 });
    const client = db(null, [f2]);
    expect(await hasInvoicingInProgress(client, 'pay-1', now)).toBe(true);
    expect(client.comprobante.count).toHaveBeenCalledWith({ where: { paymentId: 'pay-1', cae: 'CAE', cbteTipo: 11, puntoDeVenta: 3, numero: 2 } });
    client.comprobante.count.mockResolvedValueOnce(1);
    expect(await hasInvoicingInProgress(client, 'pay-1', now)).toBe(false);
    // Sin los datos de su emisión, sigue bloqueando (la libera un Admin).
    expect(await hasInvoicingInProgress(db(null, [claim({ authorizedAt: now })]), 'pay-1', now)).toBe(true);
  });

  it('en curso: reciente sin terminar o con resultado desconocido; una abandonada o ya terminada sin CAE no cuenta', async () => {
    expect(await hasInvoicingInProgress(db(null, [claim()]), 'pay-1', now)).toBe(true);
    expect(await hasInvoicingInProgress(db(null, [claim({ outcome: 'Desconocido', finishedAt: now })]), 'pay-1', now)).toBe(true);
    const old = new Date(now.getTime() - INVOICING_CLAIM_TTL_MS - 1);
    expect(await hasInvoicingInProgress(db(null, [claim({ startedAt: old })]), 'pay-1', now)).toBe(false);
    expect(await hasInvoicingInProgress(db(null, [claim({ finishedAt: now })]), 'pay-1', now)).toBe(false);
    expect(await hasInvoicingInProgress(db(null, []), 'pay-1', now)).toBe(false);
  });

  it('CP-2501 (DEF-436) — sin margen para el plazo total no se pide el CAE; si ARCA no responde en el plazo total la marca queda «desconocido»', async () => {
    expect(ARCA_TOTAL_TIMEOUT_MS).toBeLessThan(INVOICING_CLAIM_TTL_MS / 3);
    const late = db(null);
    late.paymentInvoicingClaim.findFirst.mockResolvedValue({ startedAt: new Date(Date.now() - INVOICING_CLAIM_TTL_MS + 30_000) });
    const call = jest.fn(async () => 'cae');
    await expect(runArcaWithinClaim(late, 'claim-1', call)).rejects.toMatchObject({ code: 'INVOICING_CLAIM_EXPIRING' });
    expect(call).not.toHaveBeenCalled();

    jest.useFakeTimers();
    try {
      const slow = db(null);
      slow.paymentInvoicingClaim.findFirst.mockResolvedValue({ startedAt: new Date() });
      const pending = runArcaWithinClaim(slow, 'claim-1', () => new Promise(() => undefined));
      const outcome = pending.catch((e) => e);
      await jest.advanceTimersByTimeAsync(ARCA_TOTAL_TIMEOUT_MS + 1);
      expect(await outcome).toMatchObject({ code: 'ARCA_TIMEOUT' });
      expect(slow.paymentInvoicingClaim.update).toHaveBeenCalledWith({ where: { id: 'claim-1' }, data: { outcome: 'Desconocido', finishedAt: expect.any(Date) } });
    } finally {
      jest.useRealTimers();
    }

    const fine = db(null);
    fine.paymentInvoicingClaim.findFirst.mockResolvedValue({ startedAt: new Date() });
    expect(await runArcaWithinClaim(fine, 'claim-1', async () => 'ok')).toBe('ok');
  });

  it('CP-2505 (DEF-437) — una emisión sin su fin registrado y más joven que el plazo total puede seguir viva', () => {
    expect(emissionMayBeAlive({ startedAt: new Date(), finishedAt: null })).toBe(true);
    expect(emissionMayBeAlive({ startedAt: new Date(), finishedAt: new Date() })).toBe(false);
    expect(emissionMayBeAlive({ startedAt: new Date(Date.now() - 60 * 60_000), finishedAt: null })).toBe(false);
  });
});
