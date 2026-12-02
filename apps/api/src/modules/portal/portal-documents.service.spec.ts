import { ForbiddenException } from '@nestjs/common';
import { PortalDocumentsService } from './portal-documents.service';

function build(options: { personId?: string; access?: { inquilino: boolean; titular: boolean }; rows?: unknown[] } = {}) {
  const findMany = jest.fn().mockResolvedValue(options.rows ?? []);
  const service = new PortalDocumentsService(
    { client: { personDocument: { findMany } } } as never,
    { getPersonId: () => ('personId' in options ? options.personId : 'p1'), getTenantId: () => 't-1' } as never,
    { accessFor: jest.fn().mockResolvedValue(options.access ?? { inquilino: true, titular: false }) } as never,
  );
  return { service, findMany };
}

describe('PortalDocumentsService', () => {
  const row = (id: string, kind = 'DniFrente') => ({
    kind,
    uploadedAt: new Date('2026-11-01T00:00:00Z'),
    file: { id, mimeType: 'application/pdf', sizeBytes: 10 },
  });

  it('CP-4531 lista solo lo compartido con la audiencia, de la propia persona y vivo, sin nombre ni dirección', async () => {
    const { service, findMany } = build({ rows: [row('f1'), { kind: 'Otro', uploadedAt: new Date(), file: null }] });
    expect(await service.list()).toEqual([
      { id: 'f1', kind: 'DniFrente', mimeType: 'application/pdf', sizeBytes: 10, uploadedAt: new Date('2026-11-01T00:00:00Z') },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 't-1',
          personId: 'p1',
          person: { deletedAt: null },
          file: { is: { deletedAt: null, status: 'Listo', purpose: 'PersonDocument', ownerId: 'p1', sharedWith: { hasSome: ['Inquilino'] } } },
        },
      }),
    );
  });

  it('CP-4531 una persona con los dos portales ve lo compartido con cualquiera de sus audiencias', async () => {
    const { service, findMany } = build({ access: { inquilino: true, titular: true } });
    await service.list();
    expect(findMany.mock.calls[0][0].where.file.is.sharedWith).toEqual({ hasSome: ['Inquilino', 'Propietario'] });
  });

  it('CP-4532 sin ningún portal responde 403 PORTAL_ACCESS_DENIED sin consultar documentos', async () => {
    const { service, findMany } = build({ access: { inquilino: false, titular: false } });
    await expect(service.list()).rejects.toMatchObject({ response: { error: 'PORTAL_ACCESS_DENIED' } });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('CP-4532 sin persona en la sesión responde 403', async () => {
    await expect(build({ personId: undefined }).service.list()).rejects.toBeInstanceOf(ForbiddenException);
  });
});
