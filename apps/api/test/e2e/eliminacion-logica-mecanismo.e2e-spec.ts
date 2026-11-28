import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted } from '../../src/common/prisma/soft-delete';
import type { TenantContextService } from '../../src/common/tenant/tenant-context.service';

/**
 * Mecanismo de eliminación lógica contra el motor real (ADR-0020). La lista de
 * modelos todavía está vacía: estas pruebas fijan que montar la extensión no
 * cambia ningún resultado y que el motor ignora una clave con `undefined`, que
 * es en lo que se apoya `includeDeleted()`.
 */
describe('CP-1576: eliminación lógica, mecanismo sobre la base real', () => {
  const plain = new PrismaClient({ omit: { person: { bankName: true, cbu: true, bankAlias: true } } });
  let tenantId: string;
  let service: PrismaService;

  beforeAll(async () => {
    const tenant = await plain.tenant.create({
      data: { name: 'Inmobiliaria mecanismo', cuit: `30-${String(Date.now()).slice(-8)}-1`, province: 'Córdoba' },
    });
    tenantId = tenant.id;
    const context = {
      getTenantId: () => tenantId,
      isTenantFilterBypassed: () => false,
    } as unknown as TenantContextService;
    service = new PrismaService(context);
    await service.onModuleInit();

    for (const [firstName, lastName] of [['Ana', 'Sosa'], ['Bruno', 'Paz']]) {
      const person = await plain.person.create({ data: { tenantId, firstName, lastName } });
      await plain.personDocument.create({
        data: { tenantId, personId: person.id, fileName: 'dni.pdf', url: `https://example.test/${randomUUID()}`, mimeType: 'application/pdf' },
      });
    }
  });

  afterAll(async () => {
    await plain.tenant.delete({ where: { id: tenantId } });
    await service.onModuleDestroy();
    await plain.$disconnect();
  });

  const query = (client: any) =>
    client.person.findMany({
      where: { tenantId, documents: { some: { mimeType: 'application/pdf' } } },
      include: { documents: { orderBy: { fileName: 'asc' } }, _count: true },
      orderBy: { firstName: 'asc' },
    });

  it('con la lista vacía, el cliente base y el de la aplicación devuelven lo mismo que un cliente sin extensiones', async () => {
    const expected = await query(plain);
    expect(expected).toHaveLength(2);
    expect(await query(service.baseClient)).toEqual(expected);
    expect(await query(service.client)).toEqual(expected);
  });

  it('el motor ignora una clave con undefined aunque el modelo no tenga esa columna', async () => {
    const rows = await service.client.person.findMany({ where: { tenantId, ...(includeDeleted() as object) }, select: { id: true } });
    expect(rows).toHaveLength(2);
  });

  it('las transacciones interactivas y en lote pasan por las dos extensiones', async () => {
    const count = await service.client.$transaction(async (tx) => tx.personDocument.count());
    expect(count).toBe(2);
    const [people, documents] = await service.baseClient.$transaction([
      service.baseClient.person.count({ where: { tenantId } }),
      service.baseClient.personDocument.count({ where: { tenantId } }),
    ]);
    expect({ people, documents }).toEqual({ people: 2, documents: 2 });
  });
});
