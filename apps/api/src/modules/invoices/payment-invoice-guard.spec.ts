import { Logger } from '@nestjs/common';
import {
  beginPaymentInvoicing,
  endPaymentInvoicing,
  hasInvoicingInProgress,
  INVOICING_CLAIM_TTL_MS,
  markPaymentInvoicingAuthorized,
} from './payment-invoice-guard';

/** DEF-274 (CP-1872, CP-1882): ningún comprobante sobre un cobro anulado; una marca por emisión. */
function db(voidedAt: Date | null | undefined) {
  const client: any = {
    $queryRaw: jest.fn(async () => (voidedAt === undefined ? [] : [{ voidedAt }])),
    paymentInvoicingClaim: {
      create: jest.fn(async () => ({ id: 'claim-1' })),
      delete: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
      count: jest.fn(async () => 0),
      findMany: jest.fn(async () => [] as any[]),
      findFirst: jest.fn(async () => ({ paymentId: 'pay-1', tenantId: 't-1' })),
    },
    comprobante: { count: jest.fn(async () => 0) },
  };
  client.$transaction = jest.fn((fn: any) => fn(client));
  return client;
}

describe('comprobante sobre un cobro (CP-1872, CP-1882)', () => {
  it('un cobro vigente se bloquea, se relee y deja su propia marca; al terminar se quita', async () => {
    const client = db(null);
    expect(await beginPaymentInvoicing(client, 't-1', 'pay-1')).toBe('claim-1');
    expect(client.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(client.paymentInvoicingClaim.create).toHaveBeenCalledWith({ data: { tenantId: 't-1', paymentId: 'pay-1' }, select: { id: true } });
    client.$queryRaw.mockClear();
    await endPaymentInvoicing(client, 'claim-1');
    // Se quita con la fila del cobro bloqueada, la misma que bloquea la anulación (CP-1885).
    expect(client.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(client.$queryRaw.mock.calls[0][0].values).toEqual(['pay-1', 't-1']);
    expect(client.paymentInvoicingClaim.delete).toHaveBeenCalledWith({ where: { id: 'claim-1' } });
  });

  it('con un CAE autorizado que no se guardó, la marca queda y no vence', async () => {
    const client = db(null);
    await endPaymentInvoicing(client, 'claim-1', { authorizedNotStored: true });
    expect(client.paymentInvoicingClaim.delete).not.toHaveBeenCalled();
    expect(client.paymentInvoicingClaim.update).toHaveBeenCalledWith({ where: { id: 'claim-1' }, data: { authorizedAt: expect.any(Date) } });
  });

  it('al autorizar, la marca guarda el CAE, el tipo, el punto de venta y el número de esa emisión', async () => {
    const client = db(null);
    await markPaymentInvoicingAuthorized(client, 'claim-1', { cae: '7412', cbteTipo: 11, puntoDeVenta: 3, numero: 42 });
    expect(client.paymentInvoicingClaim.update).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: { authorizedAt: expect.any(Date), cae: '7412', cbteTipo: 11, puntoDeVenta: 3, numero: 42 },
    });
  });

  it('un cobro anulado responde 409 PAYMENT_VOIDED y uno inexistente 404', async () => {
    const voided = await beginPaymentInvoicing(db(new Date()), 't-1', 'pay-1').catch((e) => e);
    expect(voided.getResponse()).toMatchObject({ error: 'PAYMENT_VOIDED' });
    const missing = await beginPaymentInvoicing(db(undefined), 't-1', 'pay-1').catch((e) => e);
    expect(missing.getResponse()).toMatchObject({ error: 'PAYMENT_NOT_FOUND' });
  });

  it('en curso: una marca reciente sin autorizar bloquea', async () => {
    const client = db(null);
    const now = new Date('2026-11-29T12:00:00Z');
    client.paymentInvoicingClaim.count.mockResolvedValueOnce(1);
    expect(await hasInvoicingInProgress(client, 'pay-1', now)).toBe(true);
    expect(client.paymentInvoicingClaim.count).toHaveBeenCalledWith({
      where: { paymentId: 'pay-1', authorizedAt: null, startedAt: { gt: new Date(now.getTime() - INVOICING_CLAIM_TTL_MS) } },
    });
    expect(await hasInvoicingInProgress(client, 'pay-1', now)).toBe(false);
  });

  it('una marca autorizada solo deja de bloquear con el comprobante de ESA emisión, no con otro del cobro (CP-1899)', async () => {
    const client = db(null);
    const f2 = { id: 'claim-2', cae: 'CAE-F2', cbteTipo: 11, puntoDeVenta: 3, numero: 2 };
    client.paymentInvoicingClaim.findMany.mockResolvedValue([f2]);
    // F1 (y su nota de crédito) existen, F2 no: el conteo por el CAE o la serie de F2 da cero.
    client.comprobante.count.mockResolvedValueOnce(0);
    expect(await hasInvoicingInProgress(client, 'pay-1')).toBe(true);
    // Siempre el comprobante de ESTE cobro: un CAE igual en otro cobro no cuenta (CP-1885).
    expect(client.comprobante.count).toHaveBeenLastCalledWith({
      where: { paymentId: 'pay-1', OR: [{ cae: 'CAE-F2' }, { cbteTipo: 11, puntoDeVenta: 3, numero: 2 }] },
    });
    // F2 guardada (o recuperada): deja de bloquear.
    client.comprobante.count.mockResolvedValueOnce(1);
    expect(await hasInvoicingInProgress(client, 'pay-1')).toBe(false);
    // Una marca autorizada sin los datos de su emisión sigue bloqueando (la libera un Admin).
    client.paymentInvoicingClaim.findMany.mockResolvedValue([{ id: 'claim-3', cae: null, cbteTipo: null, puntoDeVenta: null, numero: null }]);
    expect(await hasInvoicingInProgress(client, 'pay-1')).toBe(true);
  });

  it('los errores al marcar o quitar la marca se registran, no se tragan en silencio, y no hacen fallar la emisión', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const client = db(null);
    client.paymentInvoicingClaim.delete.mockRejectedValue(new Error('gone'));
    await expect(endPaymentInvoicing(client, 'claim-1')).resolves.toBeUndefined();
    client.paymentInvoicingClaim.update.mockRejectedValue(new Error('db down'));
    await expect(markPaymentInvoicingAuthorized(client, 'claim-1', { cae: '123' }, { paymentId: 'pay-1' })).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged.mock.calls[1][1]).toMatchObject({ claimId: 'claim-1', cae: '123', paymentId: 'pay-1', error: 'db down' });
    logged.mockRestore();
  });
});
