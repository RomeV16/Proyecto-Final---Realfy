import { beginPaymentInvoicing, endPaymentInvoicing } from './payment-invoice-guard';

/** DEF-274 (CP-1872): ningún comprobante sobre un cobro anulado; la emisión queda marcada en curso. */
function db(voidedAt: Date | null | undefined) {
  const client: any = {
    $queryRaw: jest.fn(async () => (voidedAt === undefined ? [] : [{ voidedAt }])),
    payment: { update: jest.fn(async () => ({})) },
  };
  client.$transaction = jest.fn((fn: any) => fn(client));
  return client;
}

describe('comprobante sobre un cobro (CP-1872)', () => {
  it('un cobro vigente queda con la emisión en curso y al terminar se limpia', async () => {
    const client = db(null);
    await beginPaymentInvoicing(client, 't-1', 'pay-1');
    expect(client.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(client.payment.update).toHaveBeenCalledWith({ where: { id: 'pay-1' }, data: { invoicingStartedAt: expect.any(Date) } });
    await endPaymentInvoicing(client, 'pay-1');
    expect(client.payment.update).toHaveBeenLastCalledWith({ where: { id: 'pay-1' }, data: { invoicingStartedAt: null } });
  });

  it('un cobro anulado responde 409 PAYMENT_VOIDED y uno inexistente 404', async () => {
    const voided = await beginPaymentInvoicing(db(new Date()), 't-1', 'pay-1').catch((e) => e);
    expect(voided.getResponse()).toMatchObject({ error: 'PAYMENT_VOIDED' });
    const missing = await beginPaymentInvoicing(db(undefined), 't-1', 'pay-1').catch((e) => e);
    expect(missing.getResponse()).toMatchObject({ error: 'PAYMENT_NOT_FOUND' });
  });

  it('limpiar la marca nunca hace fallar la emisión', async () => {
    const client = db(null);
    client.payment.update.mockRejectedValue(new Error('gone'));
    await expect(endPaymentInvoicing(client, 'pay-1')).resolves.toBeUndefined();
  });
});
