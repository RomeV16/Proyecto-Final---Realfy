import { ForbiddenException } from '@nestjs/common';
import type { StoredFile } from '@prisma/client';
import type { FileAccessService, OpenRequest } from '../../common/files/file-access.service';
import type { PortalFacts } from '../../common/files/file-access.policy';
import { PortalFilesService } from './portal-files.service';

const REQUEST: OpenRequest = { fileId: 'f1', variant: 'original', disposition: 'inline' };
const photo = { id: 'f1', purpose: 'TicketPhoto', ownerId: 't1' } as StoredFile;

function build(options: { personId?: string; attachment?: unknown; visible?: boolean; access?: { inquilino: boolean; titular: boolean } } = {}) {
  const openForPortal = jest.fn(
    async (_req: OpenRequest, _principal: unknown, resolve: (file: StoredFile) => Promise<PortalFacts>) => resolve(photo),
  );
  const findFirst = jest.fn().mockResolvedValue(options.attachment ?? null);
  const service = new PortalFilesService(
    { openForPortal } as unknown as FileAccessService,
    { client: { ticketAttachment: { findFirst } } } as never,
    { getPersonId: () => ('personId' in options ? options.personId : 'p1'), getTenantId: () => 't-1' } as never,
    { isVisibleToCurrentPerson: jest.fn().mockResolvedValue(options.visible ?? true) } as never,
    { accessFor: jest.fn().mockResolvedValue(options.access ?? { inquilino: true, titular: false }) } as never,
  );
  return { service, openForPortal, findFirst };
}

describe('PortalFilesService', () => {
  it('CP-3915 abre como inquilino con la persona de la sesión y resuelve los hechos del reclamo', async () => {
    const { service, openForPortal } = build({ attachment: { comment: { internalNote: false } } });
    const facts = (await service.open(REQUEST)) as unknown as PortalFacts;
    expect(openForPortal).toHaveBeenCalledWith(REQUEST, { personId: 'p1', audiences: ['Inquilino'] }, expect.any(Function));
    expect(facts).toEqual({ ticket: { visible: true, internalNote: false } });
  });

  it('CP-3915 un adjunto de nota interna o de un reclamo que el inquilino no ve sale con esos hechos', async () => {
    const note = build({ attachment: { comment: { internalNote: true } } });
    expect(await note.service.open(REQUEST)).toEqual({ ticket: { visible: true, internalNote: true } });
    const hidden = build({ attachment: { comment: { internalNote: false } }, visible: false });
    expect(await hidden.service.open(REQUEST)).toEqual({ ticket: { visible: false, internalNote: false } });
  });

  it('CP-3915 un archivo que ningún adjunto de ese reclamo usa sale como no visible: la regla lo rechaza', async () => {
    const { service, findFirst } = build({ attachment: null });
    expect(await service.open(REQUEST)).toEqual({ ticket: { visible: false, internalNote: true } });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { fileId: 'f1', comment: { ticketId: 't1' } } }));
  });

  it('CP-4530 las audiencias salen de los portales a los que accede hoy: inquilino, titular, los dos o ninguno', async () => {
    for (const [access, audiences] of [
      [{ inquilino: false, titular: true }, ['Propietario']],
      [{ inquilino: true, titular: true }, ['Inquilino', 'Propietario']],
      [{ inquilino: false, titular: false }, []],
    ] as const) {
      const { service, openForPortal } = build({ access });
      await service.open(REQUEST);
      expect(openForPortal).toHaveBeenCalledWith(REQUEST, { personId: 'p1', audiences }, expect.any(Function));
    }
  });

  it('CP-3915 sin persona en la sesión responde 403 sin abrir nada', async () => {
    const { service, openForPortal } = build({ personId: undefined });
    await expect(service.open(REQUEST)).rejects.toBeInstanceOf(ForbiddenException);
    expect(openForPortal).not.toHaveBeenCalled();
  });
});
