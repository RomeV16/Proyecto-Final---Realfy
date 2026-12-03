import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { AuditInterceptor } from './audit.interceptor';
import { AuditOperation } from './audit-operation.decorator';

class Handlers {
  @AuditOperation('thing.restore', 'UPDATE')
  restore() {}

  @AuditOperation('thing-create')
  create() {}

  plain() {}
}

function build(serviceAudits = 0, personId?: string) {
  const record = jest.fn().mockResolvedValue(undefined);
  const base = {};
  const interceptor = new AuditInterceptor(
    { baseClient: base } as any,
    {
      getTenantId: () => 't1',
      getUserId: () => 'u1',
      getIpAddress: () => '1.1.1.1',
      getServiceAuditCount: () => serviceAudits,
      getPersonId: () => personId,
    } as any,
    { record } as any,
    new Reflector(),
  );
  const run = async (
    handler: () => void,
    method: string,
    url: string,
    body: unknown,
    response: unknown,
    params: Record<string, string> = {},
    routePath?: string,
    responseHeaders: Record<string, string> = {},
  ) => {
    const context: any = {
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => ({ method, url, body, params, headers: {}, route: routePath ? { path: routePath } : undefined }),
        getResponse: () => ({ getHeader: (name: string) => responseHeaders[name] }),
      }),
    };
    await lastValueFrom(interceptor.intercept(context, { handle: () => of(response) }));
  };
  return { record, run, base };
}

describe('AuditInterceptor', () => {
  const h = new Handlers();

  it('CP-1612 — AuditOperation con acción registra un POST como UPDATE con el nombre de la operación', async () => {
    const { record, run, base } = build();
    await run(h.restore, 'POST', '/api/properties/p1/restore', {}, { id: 'p1' });
    expect(record).toHaveBeenCalledWith(
      base,
      expect.objectContaining({ action: 'UPDATE', entity: 'Property', entityId: 'p1', metadata: { operation: 'thing.restore' } }),
    );
  });

  it('CP-1613 — sin acción, un POST sigue siendo CREATE y el nombre sale del mapa', async () => {
    const { record, run, base } = build();
    await run(h.create, 'POST', '/api/properties', { title: 'x' }, { id: 'p2' });
    expect(record).toHaveBeenCalledWith(base, expect.objectContaining({ action: 'CREATE', entity: 'Property' }));
    await run(h.plain, 'DELETE', '/api/ticket-categories/c1', undefined, { deleted: true }, { id: 'c1' });
    expect(record).toHaveBeenLastCalledWith(
      base,
      expect.objectContaining({ action: 'DELETE', entity: 'TicketCategory', entityId: 'c1' }),
    );
  });

  it('CP-1614 — si un servicio ya dejó su fila durante el pedido, el interceptor no escribe la genérica', async () => {
    const { record, run } = build(1);
    await run(h.plain, 'DELETE', '/api/liquidaciones/l1/line-items/i1', undefined, { id: 'l1' }, { id: 'l1' });
    expect(record).not.toHaveBeenCalled();
  });

  it('CP-2894 — un reintento idempotente (`X-Idempotent-Replay: true`) no deja otra fila de alta', async () => {
    const { record, run } = build();
    await run(h.plain, 'POST', '/api/invoices/emit', { impTotal: '1' }, { id: 'c1' }, {}, undefined, { 'X-Idempotent-Replay': 'true' });
    expect(record).not.toHaveBeenCalled();
    await run(h.plain, 'POST', '/api/invoices/emit', { impTotal: '1' }, { id: 'c1' });
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('CP-1627 — en una colección anidada sin auditoría de servicio la fila es del hijo, con la ruta y el padre', async () => {
    const { record, run, base } = build();
    await run(
      h.plain,
      'DELETE',
      '/api/persons/p1/bank-accounts/b9',
      undefined,
      { deleted: true },
      { id: 'p1', accountId: 'b9' },
      '/api/persons/:id/bank-accounts/:accountId',
    );
    expect(record).toHaveBeenCalledWith(base, {
      tenantId: 't1',
      userId: 'u1',
      action: 'DELETE',
      entity: 'PersonBankAccount',
      entityId: 'b9',
      metadata: { route: '/api/persons/:id/bank-accounts/:accountId', parent: { entity: 'Person', id: 'p1' } },
      ipAddress: '1.1.1.1',
      userAgent: null,
    });
  });

  it('CP-4652 — la acción de una persona desde el portal queda atribuida a ella para poder redactarla si pide su supresión', async () => {
    const { record, run } = build(0, 'p-portal');
    await run(new Handlers().plain, 'POST', '/api/portal/tickets', { title: 'Gotera' }, { id: 't9' }, {}, '/api/portal/tickets');
    expect(record.mock.calls[0][1].metadata).toEqual({ title: 'Gotera', actorPersonId: 'p-portal' });
    const staff = build();
    await staff.run(new Handlers().plain, 'POST', '/api/portal/tickets', undefined, { id: 't9' }, {}, '/api/portal/tickets');
    expect(staff.record.mock.calls[0][1].metadata).toBeUndefined();
  });
});
