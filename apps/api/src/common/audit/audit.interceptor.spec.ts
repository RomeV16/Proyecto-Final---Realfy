import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { AuditInterceptor } from './audit.interceptor';
import { AuditOperation, AuditedByService } from './audit-operation.decorator';

class Handlers {
  @AuditOperation('thing.restore', 'UPDATE')
  restore() {}

  @AuditOperation('thing-create')
  create() {}

  @AuditedByService()
  removeChild() {}

  plain() {}
}

function build() {
  const record = jest.fn().mockResolvedValue(undefined);
  const base = {};
  const interceptor = new AuditInterceptor(
    { baseClient: base } as any,
    { getTenantId: () => 't1', getUserId: () => 'u1', getIpAddress: () => '1.1.1.1' } as any,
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
  ) => {
    const context: any = {
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => ({ method, url, body, params, headers: {} }) }),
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

  it('CP-1614 — un endpoint marcado AuditedByService no deja la fila genérica', async () => {
    const { record, run } = build();
    await run(h.removeChild, 'DELETE', '/api/liquidaciones/l1/line-items/i1', undefined, { id: 'l1' }, { id: 'l1' });
    expect(record).not.toHaveBeenCalled();
  });
});
