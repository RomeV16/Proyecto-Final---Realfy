import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DEFAULT_READ_POLICY, UserRole } from '@realfy/shared';
import { PersonsService } from './persons.service';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const file = (buffer: Buffer) => ({ buffer, mimetype: 'image/jpeg', originalname: 'DNI de Titular.jpg' });

function build(options: { roles?: string[]; person?: Record<string, unknown> | null; doc?: Record<string, unknown> | null } = {}) {
  const roles = options.roles ?? [UserRole.Admin];
  const created: Array<Record<string, unknown>> = [];
  const client = {
    person: { findFirst: jest.fn().mockResolvedValue(options.person === undefined ? { id: 'p-1', deletedAt: null } : options.person) },
    storedFile: {
      findFirstOrThrow: jest.fn().mockResolvedValue({ mimeType: 'image/jpeg', sizeBytes: 1234 }),
      findMany: jest.fn().mockResolvedValue([{ id: 'f-1', sharedWith: ['Inquilino'] }]),
    },
    personDocument: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: 'd-1', uploadedAt: new Date('2026-12-01T10:00:00Z'), ...data };
      }),
      findFirst: jest.fn().mockResolvedValue(options.doc === undefined ? { id: 'd-1', personId: 'p-1', fileId: 'f-1', kind: 'Otro' } : options.doc),
      findFirstOrThrow: jest.fn().mockResolvedValue({ id: 'd-1', personId: 'p-1', fileId: 'f-1', kind: 'Garantia', url: null, fileName: '', mimeType: 'image/jpeg', sizeBytes: 5 }),
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(client)),
  } as any;
  const files = {
    store: jest.fn().mockResolvedValue({ id: 'f-1', thumbnailId: null }),
    remove: jest.fn().mockResolvedValue(undefined),
    setSharedWith: jest.fn().mockResolvedValue(undefined),
  };
  const readPolicy = { getPolicy: jest.fn().mockResolvedValue(DEFAULT_READ_POLICY) };
  const tenantContext = { getTenantId: () => 't-1', getUserId: () => 'u-1', getUserRoles: () => roles };
  const service = new PersonsService(
    { client } as any,
    tenantContext as any,
    {} as any,
    files as any,
    readPolicy as any,
  );
  return { service, client, files, created };
}

describe('PersonsService: documentos de persona sobre el almacén cifrado', () => {
  const previous = process.env.FILES_PDF_UPLOADS;
  afterEach(() => {
    if (previous === undefined) delete process.env.FILES_PDF_UPLOADS;
    else process.env.FILES_PDF_UPLOADS = previous;
  });

  it('CP-4353 — sube con el almacén y guarda solo tipo y vínculo: sin nombre ni dirección en la fila ni en la respuesta', async () => {
    const { service, files, created } = build();
    const res = await service.uploadDocument('p-1', file(JPEG), { kind: 'DniFrente', sharedWith: 'Inquilino' });
    expect(files.store).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'PersonDocument', ownerId: 'p-1', originalName: 'DNI de Titular.jpg', sharedWith: ['Inquilino'] }),
    );
    expect(created[0]).toMatchObject({ personId: 'p-1', tenantId: 't-1', fileId: 'f-1', kind: 'DniFrente', fileName: '', mimeType: 'image/jpeg', sizeBytes: 1234 });
    expect(created[0]).not.toHaveProperty('url');
    expect(res).toMatchObject({ fileId: 'f-1', fileName: null, url: null, sharedWith: ['Inquilino'], canOpen: true });
  });

  it('CP-4354 — el PDF entra por defecto; con FILES_PDF_UPLOADS=off no llega al almacén', async () => {
    process.env.FILES_PDF_UPLOADS = 'off';
    const off = build();
    await expect(off.service.uploadDocument('p-1', file(PDF), { kind: 'Otro' })).rejects.toMatchObject({ response: { error: 'PDF_UPLOADS_DISABLED' } });
    expect(off.files.store).not.toHaveBeenCalled();
    delete process.env.FILES_PDF_UPLOADS;
    const on = build();
    await on.service.uploadDocument('p-1', file(PDF), { kind: 'Otro' });
    expect(on.files.store).toHaveBeenCalled();
  });

  it('CP-4355 — sin tipo, con un tipo inventado o a una persona inexistente no se guarda nada', async () => {
    const { service, files } = build();
    await expect(service.uploadDocument('p-1', file(JPEG), {})).rejects.toMatchObject({ response: { error: 'VALIDATION_ERROR' } });
    await expect(service.uploadDocument('p-1', file(JPEG), { kind: 'Dni' })).rejects.toMatchObject({ response: { error: 'VALIDATION_ERROR' } });
    const missing = build({ person: null });
    await expect(missing.service.uploadDocument('p-x', file(JPEG), { kind: 'Otro' })).rejects.toBeInstanceOf(NotFoundException);
    expect(files.store).not.toHaveBeenCalled();
    expect(missing.files.store).not.toHaveBeenCalled();
  });

  it('CP-4356 — si la fila no se puede crear, el archivo recién guardado se retira (DEF-768)', async () => {
    const { service, client, files } = build();
    client.personDocument.create.mockRejectedValueOnce(new Error('base caída'));
    await expect(service.uploadDocument('p-1', file(JPEG), { kind: 'Otro' })).rejects.toThrow('base caída');
    expect(files.remove).toHaveBeenCalledWith('f-1');
  });

  it('CP-4357 — quien no puede abrir los archivos (Ventas) sube y cambia el tipo, pero no comparte: 403 READ_FORBIDDEN y no guarda nada', async () => {
    const { service, files, client } = build({ roles: [UserRole.Ventas] });
    const res = await service.uploadDocument('p-1', file(JPEG), { kind: 'Otro' });
    expect(res.canOpen).toBe(false);
    files.store.mockClear();
    await expect(service.uploadDocument('p-1', file(JPEG), { kind: 'Otro', sharedWith: 'Inquilino' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(files.store).not.toHaveBeenCalled();
    await service.updateDocument('p-1', 'd-1', { kind: 'Garantia' });
    expect(client.personDocument.update).toHaveBeenCalledWith({ where: { id: 'd-1' }, data: { kind: 'Garantia' } });
    await expect(service.updateDocument('p-1', 'd-1', { sharedWith: ['Inquilino'] })).rejects.toMatchObject({
      response: { error: 'READ_FORBIDDEN', params: { resource: 'persons.files' } },
    });
    expect(files.setSharedWith).not.toHaveBeenCalled();
  });

  it('CP-4358 — el PATCH cambia el tipo y con quién se comparte, no repite una escritura igual y rechaza lo que no existe o no está en el almacén', async () => {
    const { service, client, files } = build();
    const view = await service.updateDocument('p-1', 'd-1', { kind: 'Garantia', sharedWith: ['Inquilino', 'Propietario'] });
    expect(files.setSharedWith).toHaveBeenCalledWith('f-1', ['Inquilino', 'Propietario']);
    expect(client.personDocument.update).toHaveBeenCalledWith({ where: { id: 'd-1' }, data: { kind: 'Garantia' } });
    expect(view).toMatchObject({ id: 'd-1', kind: 'Garantia', url: null, fileName: null, canOpen: true, sharedWith: ['Inquilino'] });
    client.personDocument.update.mockClear();
    await service.updateDocument('p-1', 'd-1', { kind: 'Otro' });
    expect(client.personDocument.update).not.toHaveBeenCalled();

    const gone = build({ doc: null });
    await expect(gone.service.updateDocument('p-1', 'd-9', { kind: 'Otro' })).rejects.toMatchObject({ response: { error: 'DOCUMENT_NOT_FOUND' } });
    const legacy = build({ doc: { id: 'd-1', personId: 'p-1', fileId: null, kind: 'Otro' } });
    await expect(legacy.service.updateDocument('p-1', 'd-1', { sharedWith: ['Inquilino'] })).rejects.toBeInstanceOf(ConflictException);
    const deleted = build({ person: { id: 'p-1', deletedAt: new Date() } });
    await expect(deleted.service.updateDocument('p-1', 'd-1', { kind: 'Otro' })).rejects.toBeDefined();
    const nothing = build();
    await expect(nothing.service.updateDocument('p-1', 'd-1', {})).rejects.toMatchObject({ response: { error: 'VALIDATION_ERROR' } });
  });

  it('CP-4359 — eliminar un documento del almacén marca la fila eliminada y da de baja su archivo, sin borrar nada', async () => {
    const { service, client, files } = build();
    await service.deleteDocument('p-1', 'd-1');
    expect(client.personDocument.update).toHaveBeenCalledWith({
      where: { id: 'd-1' },
      data: expect.objectContaining({ deletedAt: expect.any(Date), deletedById: 'u-1' }),
    });
    expect(client.personDocument.delete).not.toHaveBeenCalled();
    expect(files.remove).toHaveBeenCalledWith('f-1', client);
  });

  it('CP-4359 — eliminar es una sola transacción (si la marca falla, la fila no se pierde) y no se elimina en una persona eliminada', async () => {
    const { service, client, files } = build();
    files.remove.mockRejectedValueOnce(new Error('base caída'));
    client.$transaction.mockImplementationOnce(async (fn: (tx: unknown) => unknown) => fn(client));
    await expect(service.deleteDocument('p-1', 'd-1')).rejects.toThrow('base caída');
    expect(client.$transaction).toHaveBeenCalledTimes(1);

    const deleted = build({ person: { id: 'p-1', deletedAt: new Date() } });
    await expect(deleted.service.deleteDocument('p-1', 'd-1')).rejects.toMatchObject({ status: 409 });
    expect(deleted.client.personDocument.update).not.toHaveBeenCalled();
    const missing = build({ person: null });
    await expect(missing.service.deleteDocument('p-x', 'd-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('CP-4350 — el nombre de una fila anterior al almacén lo ve quien abre archivos; los demás roles ven null (el tipo)', async () => {
    const legacyDoc = { id: 'd-9', personId: 'p-1', fileId: null, kind: 'Otro', fileName: 'DNI de Fulano.jpg', url: 'http://x/y.jpg' };
    const person = { id: 'p-1', deletedAt: null, documents: [legacyDoc] };
    const admin = build();
    expect((await (admin.service as any).withDocumentViews(person)).documents[0]).toMatchObject({ fileName: 'DNI de Fulano.jpg', url: 'http://x/y.jpg' });
    const lectura = build({ roles: [UserRole.Lectura] });
    expect((await (lectura.service as any).withDocumentViews(person)).documents[0]).toMatchObject({ fileName: null, url: null });
  });
});
