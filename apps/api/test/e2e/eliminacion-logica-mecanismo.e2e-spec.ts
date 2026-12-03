import { Prisma, PrismaClient } from '@prisma/client';
import { createPiiReadExtension } from '../../src/common/pii/pii-read.extension';
import { PrismaService, createBaseClient, createTenantClient } from '../../src/common/prisma/prisma.service';
import { INCLUDE_DELETED, includeDeleted } from '../../src/common/prisma/soft-delete';
import { createTenantExtension } from '../../src/common/tenant/prisma-tenant.extension';
import type { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { seedPersonFile } from '../helpers/stored-file';

/**
 * Mecanismo de eliminación lógica contra el motor real (ADR-0020). Estas pruebas
 * fijan que montar la extensión no cambia ningún resultado mientras nada esté
 * eliminado, cómo viaja el centinela de `includeDeleted()` por el cliente real y
 * que el motor acepta las formas de escritura anidada que la extensión produce.
 * Lo que pasa con filas eliminadas de verdad lo prueba `eliminacion-logica.e2e-spec.ts`.
 */
describe('CP-1576: eliminación lógica, mecanismo sobre la base real', () => {
  const plain = rawPrisma();
  let tenantId: string | undefined;
  let service: PrismaService | undefined;
  let personId: string;
  let documentId: string;
  let context: TenantContextService;

  beforeAll(async () => {
    const tenant = await plain.tenant.create({
      data: { name: 'Inmobiliaria mecanismo', cuit: `30-${String(Date.now()).slice(-8)}-1`, province: 'Córdoba' },
    });
    tenantId = tenant.id;
    context = {
      getTenantId: () => tenantId,
      isTenantFilterBypassed: () => false,
    } as unknown as TenantContextService;
    service = new PrismaService(context);
    await service.onModuleInit();

    for (const [firstName, lastName] of [['Ana', 'Sosa'], ['Bruno', 'Paz']]) {
      const person = await plain.person.create({ data: { tenantId, firstName, lastName } });
      const doc = await plain.personDocument.create({
        data: { tenantId, personId: person.id, fileName: 'dni.pdf', fileId: await seedPersonFile(tenantId, person.id), mimeType: 'application/pdf' },
      });
      personId = person.id;
      documentId = doc.id;
    }
  });

  afterAll(async () => {
    // Si beforeAll falló antes de crear la inmobiliaria, no hay nada que limpiar.
    // Los documentos ya no se borran en cascada con la persona: salen primero, después las personas.
    if (tenantId) {
      await plain.personDocument.deleteMany({ where: { tenantId } });
      await plain.storedFile.deleteMany({ where: { tenantId } });
      await plain.person.deleteMany({ where: { tenantId } });
      await plain.tenant.delete({ where: { id: tenantId } });
    }
    if (service) await service.onModuleDestroy();
  });

  const query = (client: any) =>
    client.person.findMany({
      where: { tenantId, documents: { some: { mimeType: 'application/pdf' } } },
      include: { documents: { orderBy: { fileName: 'asc' } }, _count: true },
      orderBy: { firstName: 'asc' },
    });

  it('sin filas eliminadas, el cliente base y el de la aplicación devuelven lo mismo que un cliente sin extensiones', async () => {
    // Mismo `omit` que PrismaService: lo único distinto es la falta de extensiones.
    const bare: any = new PrismaClient({
      omit: {
        person: { searchText: true, cuitEnc: true, dniEnc: true, cuitBidx: true, dniBidx: true, cuilDniBidx: true, identityConflict: true, dniShared: true },
        personBankAccount: { cbuEnc: true, aliasEnc: true, holderEnc: true },
        tenant: { piiIndexKeyVersion: true },
        auditLog: { piiKeyVersion: true },
        property: { searchText: true },
      },
    }).$extends(createPiiReadExtension());
    const expected = await query(bare);
    await bare.$disconnect();
    expect(expected).toHaveLength(2);
    // Las filas con campos calculados (el documento descifrado) llevan una marca de inspección propia de Prisma: se compara el contenido.
    const plain = (rows: unknown) => JSON.parse(JSON.stringify(rows));
    expect(plain(await query(service!.baseClient))).toEqual(plain(expected));
    expect(plain(await query(service!.client))).toEqual(plain(expected));
  });

  it('las transacciones interactivas y en lote pasan por las dos extensiones', async () => {
    const count = await service!.client.$transaction(async (tx) => tx.personDocument.count());
    expect(count).toBe(2);
    const [people, documents] = await service!.baseClient.$transaction([
      service!.baseClient.person.count({ where: { tenantId } }),
      service!.baseClient.personDocument.count({ where: { tenantId } }),
    ]);
    expect({ people, documents }).toEqual({ people: 2, documents: 2 });
  });

  describe('el centinela de includeDeleted()', () => {
    /** Extensión que registra el valor de `where.deletedAt` al pasar por su capa y sigue. */
    const probe = (name: string, seen: Array<[string, unknown]>) =>
      Prisma.defineExtension({
        name,
        query: {
          $allModels: {
            async $allOperations({ args, query }: any) {
              seen.push([name, args.where?.deletedAt]);
              return query(args);
            },
          },
        },
      });

    it('sobrevive a la clonación de argumentos entre extensiones y a la copia del where de inmobiliaria', async () => {
      const seen: Array<[string, unknown]> = [];
      const client = new PrismaClient()
        .$extends(probe('antes', seen))
        .$extends(createTenantExtension(context))
        .$extends(probe('después', seen));
      // Sin la extensión de eliminación lógica nadie lo quita y llega al motor.
      const reached = client.person.findMany({ where: { ...includeDeleted() } as object });
      await expect(reached).rejects.toBeInstanceOf(Prisma.PrismaClientValidationError);
      await expect(reached).rejects.toThrow(/could not serialize \[object Symbol\]/);
      expect(seen).toEqual([
        ['antes', INCLUDE_DELETED],
        ['después', INCLUDE_DELETED],
      ]);
      await client.$disconnect();
    });

    it('la extensión lo quita antes del motor: la consulta corre aunque el modelo no tenga deletedAt', async () => {
      // PersonDocument no tiene columna: si el centinela o un deletedAt llegaran al motor, la consulta fallaría.
      const base = createBaseClient(new Set(['PersonDocument']));
      const client = createTenantClient(base, context);
      const rows = await client.personDocument.findMany({ where: { tenantId, ...includeDeleted() }, select: { id: true } });
      expect(rows).toHaveLength(2);
      await base.$disconnect();
    });

    it('si se pierde al serializar, la clave desaparece', () => {
      expect(JSON.parse(JSON.stringify({ where: { id: 'x', ...includeDeleted() } }))).toEqual({ where: { id: 'x' } });
    });
  });

  describe('el motor acepta las formas de escritura anidada que produce la extensión', () => {
    it('connect con una condición no única: enlaza solo si la fila la cumple', async () => {
      const data = async (email: string | null) => ({
        tenantId: tenantId!,
        fileName: 'contrato.pdf',
        mimeType: 'application/pdf',
        file: { connect: { id: await seedPersonFile(tenantId!, personId) } },
        person: { connect: { id: personId, email } },
      });
      await expect(plain.personDocument.create({ data: await data('nadie@example.test') })).rejects.toBeInstanceOf(
        Prisma.PrismaClientKnownRequestError,
      );
      const created = await plain.personDocument.create({ data: await data(null) });
      expect(created.personId).toBe(personId);
      await plain.personDocument.delete({ where: { id: created.id } });
    });

    it('update anidado a-muchos con una condición no única en su where', async () => {
      const update = (mimeType: string) =>
        plain.person.update({
          where: { id: personId },
          data: { documents: { update: { where: { id: documentId, mimeType }, data: { sizeBytes: 10 } } } },
        });
      await expect(update('image/png')).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      await update('application/pdf');
      expect((await plain.personDocument.findUnique({ where: { id: documentId } }))?.sizeBytes).toBe(10);
    });

    it('update anidado a-uno en la forma { where, data }', async () => {
      const update = (email: string | null) =>
        plain.personDocument.update({
          where: { id: documentId },
          data: { person: { update: { where: { email }, data: { notes: 'actualizada' } } } },
        });
      await expect(update('nadie@example.test')).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      await update(null);
      expect((await plain.person.findUnique({ where: { id: personId } }))?.notes).toBe('actualizada');
    });
  });
});
