import { PersonsService } from './persons.service';

describe('PersonsService.deleteDocument: borra el objeto exacto de la URL guardada', () => {
  const PREFIX = 'http://storage.test/realfy-media/';
  function build(doc: any) {
    const deleted: string[] = [];
    const s3 = {
      delete: jest.fn(async (key: string) => void deleted.push(key)),
      keyFromObjectUrl: (url: string) => (url.startsWith(PREFIX) ? url.slice(PREFIX.length) : null),
    };
    const client = {
      person: { findFirst: jest.fn().mockResolvedValue({ id: 'p-1', deletedAt: null }) },
      personDocument: {
        findFirst: jest.fn().mockResolvedValue(doc),
        delete: jest.fn().mockResolvedValue({}),
      },
    };
    const media = { deleteMedia: jest.fn() };
    const service = new PersonsService(
      { client } as any,
      { getTenantId: () => 't-1' } as any,
      media as any,
      s3 as any,
      {} as any,
      {} as any,
    );
    return { service, deleted, client };
  }

  it('CP-1631 — un documento antiguo con la clave `<id>./properties/x` pierde también el objeto', async () => {
    const doc = {
      id: 'd-1',
      mimeType: 'application/pdf',
      fileName: 'a./properties/x',
      url: `${PREFIX}t-1/persons/p-1/d-1./properties/x`,
    };
    const { service, deleted, client } = build(doc);
    await service.deleteDocument('p-1', 'd-1');
    expect(deleted).toContain('t-1/persons/p-1/d-1./properties/x');
    expect(client.personDocument.delete).toHaveBeenCalled();
  });

  it('CP-1631 — extensión de más de 5 letras o terminada en punto: se borra la clave guardada', async () => {
    for (const tail of ['.documento', '.']) {
      const doc = { id: 'd-1', mimeType: 'application/pdf', fileName: 'x', url: `${PREFIX}t-1/persons/p-1/d-1${tail}` };
      const { service, deleted } = build(doc);
      await service.deleteDocument('p-1', 'd-1');
      expect(deleted).toContain(`t-1/persons/p-1/d-1${tail}`);
    }
  });

  it('CP-1631 — una imagen borra el original y la miniatura de la URL', async () => {
    const doc = {
      id: 'd-1',
      mimeType: 'image/jpeg',
      fileName: 'x.jpg',
      url: `${PREFIX}t-1/persons/p-1/d-1/original.jpg`,
    };
    const { service, deleted } = build(doc);
    await service.deleteDocument('p-1', 'd-1');
    expect(deleted).toEqual(expect.arrayContaining(['t-1/persons/p-1/d-1/original.jpg', 't-1/persons/p-1/d-1/thumb.jpg']));
  });

  it('CP-1631 — una URL de otra persona, de otro bucket o con `..` no se usa para borrar', async () => {
    for (const url of [
      `${PREFIX}t-1/persons/p-9/d-1.pdf`,
      `${PREFIX}t-2/persons/p-1/d-1.pdf`,
      `${PREFIX}t-1/persons/p-1/d-1./../../p-9/x.pdf`,
      'https://otro.test/t-1/persons/p-1/d-1.pdf',
    ]) {
      const { service, deleted } = build({ id: 'd-1', mimeType: 'application/pdf', fileName: 'x', url });
      await service.deleteDocument('p-1', 'd-1');
      expect(deleted.filter((k) => k !== 't-1/persons/p-1/d-1.pdf')).toEqual([]);
    }
  });
});
