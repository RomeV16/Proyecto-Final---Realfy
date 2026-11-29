import { PaymentInvoicingClaimsService } from './payment-invoicing-claims.service';

/** R3 (CP-1897): un Admin libera, con motivo y auditoría, la marca de un CAE autorizado que no se guardó. */
function build(claims: { id: string; startedAt: Date; authorizedAt: Date | null }[], found = true) {
  const client: any = {
    $queryRaw: jest.fn(async () => (found ? [{ id: 'pay-1' }] : [])),
    paymentInvoicingClaim: {
      findMany: jest.fn(async () => claims),
      deleteMany: jest.fn(async () => ({ count: claims.length })),
    },
  };
  client.$transaction = jest.fn((fn: any) => fn(client));
  const audit = { record: jest.fn(async () => undefined) };
  const service = new PaymentInvoicingClaimsService({ client } as any, { getTenantId: () => 't-1' } as any, audit as any);
  return { service, client, audit };
}

describe('liberar la marca de una emisión (CP-1897)', () => {
  const old = new Date(Date.now() - 60 * 60_000);

  it('libera la marca autorizada, con el motivo en la auditoría', async () => {
    const { service, client, audit } = build([{ id: 'c-1', startedAt: old, authorizedAt: old, cae: 'CAE-F2', cbteTipo: 11, puntoDeVenta: 3, numero: 2 } as any]);
    expect(await service.release('pay-1', { reason: 'verificado en ARCA: sin comprobante' })).toEqual({ released: 1 });
    expect(client.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(client.paymentInvoicingClaim.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['c-1'] } } });
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        entity: 'Payment',
        entityId: 'pay-1',
        metadata: {
          operation: 'payment.invoicing-claim.release',
          reason: 'verificado en ARCA: sin comprobante',
          emissions: [{ cae: 'CAE-F2', cbteTipo: 11, puntoDeVenta: 3, numero: 2 }],
        },
      }),
    );
  });

  it('sin motivo 400, sin marca 404, con una emisión corriendo 409 y un cobro de otra inmobiliaria 404', async () => {
    await expect(build([]).service.release('pay-1', {})).rejects.toMatchObject({ response: { error: 'VALIDATION_ERROR' } });
    await expect(build([]).service.release('pay-1', { reason: 'motivo' })).rejects.toMatchObject({ response: { error: 'NO_INVOICING_CLAIM' } });
    const running = build([{ id: 'c-1', startedAt: new Date(), authorizedAt: null }]);
    await expect(running.service.release('pay-1', { reason: 'motivo' })).rejects.toMatchObject({ response: { error: 'PAYMENT_INVOICE_IN_PROGRESS' } });
    expect(running.client.paymentInvoicingClaim.deleteMany).not.toHaveBeenCalled();
    await expect(build([], false).service.release('pay-1', { reason: 'motivo' })).rejects.toMatchObject({ response: { error: 'PAYMENT_NOT_FOUND' } });
  });

  it('CP-2505 (DEF-437) — una marca autorizada cuya emisión no terminó (sin fin y más joven que el plazo total) no se libera', async () => {
    const young = build([{ id: 'c-1', startedAt: new Date(), authorizedAt: new Date(), finishedAt: null } as any]);
    await expect(young.service.release('pay-1', { reason: 'motivo' })).rejects.toMatchObject({ response: { error: 'PAYMENT_INVOICE_IN_PROGRESS' } });
    expect(young.client.paymentInvoicingClaim.deleteMany).not.toHaveBeenCalled();
    const finished = build([{ id: 'c-1', startedAt: new Date(), authorizedAt: new Date(), finishedAt: new Date(), outcome: 'AutorizadoSinGuardar' } as any]);
    expect(await finished.service.release('pay-1', { reason: 'verificado en ARCA' })).toEqual({ released: 1 });
  });
});
