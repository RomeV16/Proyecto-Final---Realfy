import { beginPaymentInvoicing, endPaymentInvoicing, hasInvoicingInProgress, INVOICING_CLAIM_TTL_MS } from './payment-invoice-guard';

/** DEF-274 (CP-1872, CP-1882): ningún comprobante sobre un cobro anulado; una marca por emisión. */
function db(voidedAt: Date | null | undefined) {
  const client: any = {
    $queryRaw: jest.fn(async () => (voidedAt === undefined ? [] : [{ voidedAt }])),
    paymentInvoicingClaim: {
      create: jest.fn(async () => ({ id: 'claim-1' })),
      delete: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
      count: jest.fn(async () => 0),
    },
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
    await endPaymentInvoicing(client, 'claim-1');
    expect(client.paymentInvoicingClaim.delete).toHaveBeenCalledWith({ where: { id: 'claim-1' } });
  });

  it('con un CAE autorizado que no se guardó, la marca queda y no vence', async () => {
    const client = db(null);
    await endPaymentInvoicing(client, 'claim-1', { authorizedNotStored: true });
    expect(client.paymentInvoicingClaim.delete).not.toHaveBeenCalled();
    expect(client.paymentInvoicingClaim.update).toHaveBeenCalledWith({ where: { id: 'claim-1' }, data: { authorizedAt: expect.any(Date) } });
  });

  it('un cobro anulado responde 409 PAYMENT_VOIDED y uno inexistente 404', async () => {
    const voided = await beginPaymentInvoicing(db(new Date()), 't-1', 'pay-1').catch((e) => e);
    expect(voided.getResponse()).toMatchObject({ error: 'PAYMENT_VOIDED' });
    const missing = await beginPaymentInvoicing(db(undefined), 't-1', 'pay-1').catch((e) => e);
    expect(missing.getResponse()).toMatchObject({ error: 'PAYMENT_NOT_FOUND' });
  });

  it('en curso: una marca reciente o una autorizada sin guardar; quitar la marca nunca hace fallar la emisión', async () => {
    const client = db(null);
    const now = new Date('2026-11-29T12:00:00Z');
    client.paymentInvoicingClaim.count.mockResolvedValueOnce(1);
    expect(await hasInvoicingInProgress(client, 'pay-1', now)).toBe(true);
    expect(client.paymentInvoicingClaim.count).toHaveBeenCalledWith({
      where: {
        paymentId: 'pay-1',
        OR: [{ startedAt: { gt: new Date(now.getTime() - INVOICING_CLAIM_TTL_MS) } }, { authorizedAt: { not: null } }],
      },
    });
    expect(await hasInvoicingInProgress(client, 'pay-1', now)).toBe(false);
    client.paymentInvoicingClaim.delete.mockRejectedValue(new Error('gone'));
    await expect(endPaymentInvoicing(client, 'claim-1')).resolves.toBeUndefined();
  });
});
