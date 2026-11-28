/**
 * Extensión de eliminación lógica (ADR-0020).
 *
 * La lista real (`SOFT_DELETE_MODELS`) todavía está vacía y ningún modelo tiene
 * `deletedAt`, así que la regla se prueba con una lista de prueba sobre el
 * esquema real: la extensión solo transforma argumentos, y los argumentos se
 * capturan antes de llegar al motor de Prisma (no hace falta base de datos).
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  PhysicalDeleteForbiddenError,
  SOFT_DELETE_MODELS,
  SoftDeleteUpsertError,
  includeDeleted,
  onlyDeleted,
  restoreData,
  softDeleteData,
} from '../../src/common/prisma/soft-delete';
import {
  applySoftDelete,
  createSoftDeleteExtension,
  planSoftDelete,
  type DatamodelLike,
} from '../../src/common/prisma/soft-delete.extension';
import { PrismaService, createBaseClient, createTenantClient } from '../../src/common/prisma/prisma.service';
import { createTenantExtension } from '../../src/common/tenant/prisma-tenant.extension';
import { TenantIsolationError } from '../../src/common/tenant/tenant-isolation.error';
import type { TenantContextService } from '../../src/common/tenant/tenant-context.service';

// El cliente nunca se conecta: la extensión de captura responde antes del motor.
process.env.DATABASE_URL ??= 'postgresql://nadie:nada@127.0.0.1:1/sin_base';

const TEST_MODELS = new Set(['Person', 'PersonDocument', 'Lead', 'PipelineStage', 'PropertyMedia']);
const plan = planSoftDelete(TEST_MODELS);
const emptyPlan = planSoftDelete(new Set());
const apply = (model: string, operation: string, args?: any): any => applySoftDelete(plan, model, operation, args);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/** Consultas variadas: lecturas con relaciones anidadas, escrituras y borrados. */
const SAMPLE_QUERIES: Array<[string, string, any]> = [
  ['Person', 'findMany', { where: { firstName: 'Ana', documents: { some: { type: 'DNI' } } }, include: { documents: true, leads: { include: { currentStage: true } }, _count: true } }],
  ['Person', 'findUnique', { where: { id: 'p1' }, select: { id: true, documents: { select: { id: true } }, _count: { select: { documents: true } } } }],
  ['Contract', 'findMany', { where: { property: { media: { none: {} } }, OR: [{ persons: { every: { role: 'Locatario' } } }] }, include: { property: { include: { media: true } } } }],
  ['Lead', 'count', { where: { person: { is: { firstName: 'Ana' } } } }],
  ['Lead', 'groupBy', { by: ['pipelineId'], where: { currentStageId: 's1' }, _count: { _all: true } }],
  ['Person', 'update', { where: { id: 'p1' }, data: { firstName: 'Bea', documents: { create: { name: 'x' } } } }],
  ['Person', 'updateMany', { where: { tenantId: 't1' }, data: { notes: null } }],
  ['PersonDocument', 'delete', { where: { id: 'd1' } }],
  ['Lead', 'deleteMany', { where: { personId: 'p1' } }],
  ['PipelineStage', 'upsert', { where: { id: 's1' }, create: { name: 'x' }, update: { name: 'y' } }],
  ['IndexData', 'findMany', { where: { indexType: 'IPC' } }],
  ['Property', 'create', { data: { title: 'Depto', media: { create: [{ url: 'a' }] } }, include: { media: true } }],
];

describe('extensión de eliminación lógica', () => {
  describe('CP-1570: con la lista vacía', () => {
    it('no llega a ningún modelo desde ningún otro', () => {
      expect(emptyPlan.reaches.size).toBe(0);
    });

    it.each(SAMPLE_QUERIES)('%s.%s pasa con los mismos argumentos, sin copiarlos ni tocarlos', (model, operation, args) => {
      const frozen = deepFreeze(structuredClone(args));
      expect(applySoftDelete(emptyPlan, model, operation, frozen)).toBe(frozen);
    });

    it('tampoco rechaza borrados ni upserts', () => {
      expect(() => applySoftDelete(emptyPlan, 'Person', 'deleteMany', {})).not.toThrow();
      expect(() => applySoftDelete(emptyPlan, 'Person', 'upsert', { where: {}, create: {}, update: {} })).not.toThrow();
    });
  });

  describe('CP-1571: reglas sobre el propio modelo', () => {
    it.each([
      'findFirst',
      'findFirstOrThrow',
      'findMany',
      'findUnique',
      'findUniqueOrThrow',
      'count',
      'aggregate',
      'groupBy',
      'update',
      'updateMany',
      'updateManyAndReturn',
    ])('%s agrega deletedAt: null al where', (operation) => {
      expect(apply('Lead', operation, { where: { id: 'l1' } })).toEqual({ where: { id: 'l1', deletedAt: null } });
    });

    it('agrega el where cuando la consulta no trae ninguno', () => {
      expect(apply('Lead', 'findMany', {})).toEqual({ where: { deletedAt: null } });
      expect(apply('Lead', 'count', undefined)).toEqual({ where: { deletedAt: null } });
    });

    it('respeta un deletedAt explícito: includeDeleted, onlyDeleted o una condición propia', () => {
      const since = new Date('2026-11-01T00:00:00Z');
      expect(apply('Lead', 'findMany', { where: { id: 'l1', ...includeDeleted() } })).toEqual({
        where: { id: 'l1', deletedAt: undefined },
      });
      expect(apply('Lead', 'findMany', { where: { ...onlyDeleted() } })).toEqual({ where: { deletedAt: { not: null } } });
      expect(apply('Lead', 'updateMany', { where: { deletedAt: { gte: since } }, data: {} })).toEqual({
        where: { deletedAt: { gte: since } },
        data: {},
      });
    });

    it('no toca el where de los modelos fuera de la lista', () => {
      const args = { where: { id: 'c1' } };
      expect(apply('Contract', 'findMany', args)).toBe(args);
    });

    it('no agrega nada a las altas', () => {
      const args = { data: { firstName: 'Ana' } };
      expect(apply('Person', 'create', args)).toBe(args);
      const many = { data: [{ firstName: 'Ana' }] };
      expect(apply('Person', 'createMany', many)).toBe(many);
    });

    it.each(['delete', 'deleteMany'])('%s lanza PhysicalDeleteForbiddenError', (operation) => {
      expect(() => apply('PersonDocument', operation, { where: { id: 'd1' } })).toThrow(PhysicalDeleteForbiddenError);
      try {
        apply('PersonDocument', operation, {});
      } catch (err) {
        expect(err).toMatchObject({ name: 'PhysicalDeleteForbiddenError', model: 'PersonDocument', operation });
      }
    });

    it('un upsert que no nombra deletedAt en update lanza error', () => {
      expect(() => apply('PipelineStage', 'upsert', { where: { id: 's1' }, create: {}, update: { name: 'x' } })).toThrow(
        SoftDeleteUpsertError,
      );
      expect(() => apply('PipelineStage', 'upsert', { where: { id: 's1' }, create: {} })).toThrow(SoftDeleteUpsertError);
    });

    it('un upsert que decide sobre deletedAt pasa, sin filtro en su where', () => {
      const args = { where: { id: 's1' }, create: { name: 'x' }, update: { name: 'x', deletedAt: null } };
      expect(apply('PipelineStage', 'upsert', args)).toBe(args);
    });
  });

  describe('CP-1572: relaciones a-muchos hacia modelos de la lista', () => {
    it('filtra un include: true', () => {
      expect(apply('Person', 'findUnique', { where: { id: 'p1' }, include: { documents: true } })).toEqual({
        where: { id: 'p1', deletedAt: null },
        include: { documents: { where: { deletedAt: null } } },
      });
    });

    it('suma la condición al where propio del include y respeta uno que nombra deletedAt', () => {
      const out = apply('Contract', 'findFirst', {
        include: { property: { include: { media: { where: { kind: 'foto' }, orderBy: { sortOrder: 'asc' } } } } },
      });
      expect(out.include.property.include.media).toEqual({ where: { kind: 'foto', deletedAt: null }, orderBy: { sortOrder: 'asc' } });

      const explicit = { include: { documents: { where: { ...onlyDeleted() } } } };
      expect(apply('Contract', 'findFirst', explicit)).toBe(explicit);
      const kept = apply('Person', 'findFirst', explicit);
      expect(kept.include).toBe(explicit.include);
    });

    it('deja como están las relaciones excluidas (false) y las que no van a la lista', () => {
      const args = { include: { documents: false, bankAccounts: true, roles: true } };
      expect(apply('Person', 'findMany', args).include).toBe(args.include);
    });

    it('filtra un select y conserva lo seleccionado', () => {
      expect(apply('Person', 'findMany', { select: { id: true, documents: { select: { id: true, name: true } } } }).select).toEqual({
        id: true,
        documents: { select: { id: true, name: true }, where: { deletedAt: null } },
      });
    });

    it('baja a cualquier profundidad, también a través de modelos fuera de la lista y de relaciones a-uno', () => {
      const out = apply('Contract', 'findUnique', {
        where: { id: 'c1' },
        include: { persons: { include: { person: { include: { documents: true, leads: { select: { id: true } } } } } } },
      });
      expect(out.where).toEqual({ id: 'c1' });
      const person = out.include.persons.include.person;
      expect(person.include.documents).toEqual({ where: { deletedAt: null } });
      expect(person.include.leads).toEqual({ select: { id: true }, where: { deletedAt: null } });
      // La relación a-uno (persons → person) no recibe filtro: Prisma no lo admite y la ficha histórica la muestra.
      expect(out.include.persons.where).toBeUndefined();
      expect(out.include.persons.include.person.where).toBeUndefined();
    });

    it('recorre el where del include anidado', () => {
      const out = apply('Pipeline', 'findMany', { include: { stages: { where: { leads: { some: { score: 5 } } } } } });
      expect(out.include.stages.where).toEqual({ leads: { some: { score: 5, deletedAt: null } }, deletedAt: null });
    });
  });

  describe('CP-1572: relaciones a-uno', () => {
    it('no filtran: el interesado sigue mostrando a su persona aunque esté eliminada', () => {
      const args = { include: { person: true, currentStage: { select: { name: true } } } };
      const out = apply('Lead', 'findMany', args);
      expect(out.include).toBe(args.include);
      expect(apply('PersonDocument', 'findMany', { include: { person: true } }).include).toEqual({ person: true });
    });

    it('un filtro sobre la relación a-uno queda igual', () => {
      const where = { person: { firstName: 'Ana' }, currentStage: { is: { name: 'Nuevo' } } };
      expect(apply('Lead', 'findMany', { where }).where).toEqual({ ...where, deletedAt: null });
      expect(apply('Lead', 'findMany', { where: { person: null } }).where).toEqual({ person: null, deletedAt: null });
    });
  });

  describe('CP-1572: _count', () => {
    it('_count: true cuenta solo las filas vivas de las relaciones de la lista y conserva las demás', () => {
      const out = apply('Pipeline', 'findMany', { include: { _count: true } });
      expect(out.include._count).toEqual({ select: { stages: { where: { deletedAt: null } }, leads: { where: { deletedAt: null } } } });
      const personCount = apply('Person', 'findMany', { select: { _count: true } }).select._count.select;
      expect(personCount.documents).toEqual({ where: { deletedAt: null } });
      expect(personCount.roles).toBe(true);
      const lists = Prisma.dmmf.datamodel.models.find((m) => m.name === 'Person')!.fields.filter((f) => f.kind === 'object' && f.isList);
      expect(Object.keys(personCount).sort()).toEqual(lists.map((f) => f.name).sort());
    });

    it('_count: true sin relaciones hacia la lista queda igual', () => {
      const args = { include: { _count: true } };
      expect(apply('Contract', 'findMany', args)).toBe(args);
    });

    it('_count.select filtra cada relación de la lista y suma al where que traiga', () => {
      const out = apply('PipelineStage', 'findMany', {
        include: { _count: { select: { leads: { where: { score: { gte: 3 } } } } } },
      });
      expect(out.include._count).toEqual({ select: { leads: { where: { score: { gte: 3 }, deletedAt: null } } } });
      const untouched = { include: { _count: { select: { leads: { where: { ...includeDeleted() } } } } } };
      expect(apply('Pipeline', 'findMany', untouched).include).toBe(untouched.include);
    });
  });

  describe('CP-1572: filtros de relación en el where', () => {
    it('some y none miran solo las filas vivas', () => {
      expect(apply('Contract', 'findMany', { where: { persons: { some: { person: { documents: { some: { type: 'DNI' } } } } } } }).where).toEqual({
        persons: { some: { person: { documents: { some: { type: 'DNI', deletedAt: null } } } } },
      });
      expect(apply('Property', 'findMany', { where: { media: { none: {} } } }).where).toEqual({ media: { none: { deletedAt: null } } });
      expect(apply('Property', 'findMany', { where: { media: { some: {} } } }).where).toEqual({ media: { some: { deletedAt: null } } });
    });

    it('every exige la condición solo a las filas vivas', () => {
      expect(apply('Property', 'findMany', { where: { media: { every: { kind: 'foto' } } } }).where).toEqual({
        media: { every: { OR: [{ deletedAt: { not: null } }, { kind: 'foto' }] } },
      });
      const empty = { where: { media: { every: {} } } };
      expect(apply('Property', 'findMany', empty)).toBe(empty);
    });

    it('recorre AND, OR y NOT, con listas y con objetos', () => {
      const out = apply('Property', 'findMany', {
        where: {
          AND: [{ media: { some: { kind: 'foto' } } }, { title: 'x' }],
          OR: [{ leads: { none: {} } }],
          NOT: { media: { some: {} } },
        },
      });
      expect(out.where).toEqual({
        AND: [{ media: { some: { kind: 'foto', deletedAt: null } } }, { title: 'x' }],
        OR: [{ leads: { none: { deletedAt: null } } }],
        NOT: { media: { some: { deletedAt: null } } },
      });
    });

    it('baja a través de un filtro a-uno con is, isNot o abreviado', () => {
      expect(apply('Contract', 'findMany', { where: { property: { is: { media: { some: {} } } } } }).where).toEqual({
        property: { is: { media: { some: { deletedAt: null } } } },
      });
      expect(apply('Contract', 'findMany', { where: { property: { isNot: { media: { some: {} } } } } }).where).toEqual({
        property: { isNot: { media: { some: { deletedAt: null } } } },
      });
      expect(apply('Contract', 'findMany', { where: { property: { media: { some: {} } } } }).where).toEqual({
        property: { media: { some: { deletedAt: null } } },
      });
    });

    it('no toca los filtros de relaciones que no van a la lista', () => {
      const args = { where: { persons: { some: { role: 'Locatario' } }, property: { title: 'x' } } };
      expect(apply('Contract', 'findMany', args)).toBe(args);
    });
  });

  describe('CP-1571: borrados anidados en data', () => {
    it.each([
      ['deleteMany', { documents: { deleteMany: { type: 'DNI' } } }],
      ['delete', { documents: { delete: { id: 'd1' } } }],
    ])('rechaza un %s anidado hacia un modelo de la lista', (_op, data) => {
      expect(() => apply('Person', 'update', { where: { id: 'p1' }, data })).toThrow(PhysicalDeleteForbiddenError);
    });

    it('lo rechaza a cualquier profundidad', () => {
      expect(() =>
        apply('Contract', 'update', {
          where: { id: 'c1' },
          data: { property: { update: { data: { media: { deleteMany: {} } } } } },
        }),
      ).toThrow(PhysicalDeleteForbiddenError);
      expect(() =>
        apply('Property', 'create', { data: { title: 'x', units: { create: [{ title: 'y', media: { delete: { id: 'm' } } }] } } }),
      ).toThrow(PhysicalDeleteForbiddenError);
      expect(() =>
        apply('PersonDocument', 'upsert', {
          where: { id: 'd' },
          create: {},
          update: { deletedAt: null, person: { update: { leads: { deleteMany: {} } } } },
        }),
      ).toThrow(PhysicalDeleteForbiddenError);
    });

    it('deja pasar los borrados anidados de modelos fuera de la lista', () => {
      const args = { where: { id: 'c1' }, data: { persons: { deleteMany: {} } } };
      expect(apply('Contract', 'update', args)).toBe(args);
      const flag = { where: { id: 'cp1' }, data: { person: { delete: false } } };
      expect(apply('ContractPerson', 'update', flag)).toBe(flag);
    });
  });

  describe('CP-1570: costo', () => {
    it('solo trabaja desde los modelos que tienen un camino hacia la lista', () => {
      const datamodel: DatamodelLike = {
        models: [
          { name: 'A', fields: [{ name: 'bs', kind: 'object', type: 'B', isList: true }] },
          { name: 'B', fields: [{ name: 'id', kind: 'scalar', type: 'String', isList: false }] },
          { name: 'C', fields: [{ name: 'a', kind: 'object', type: 'A', isList: false }] },
          { name: 'D', fields: [{ name: 'id', kind: 'scalar', type: 'String', isList: false }] },
        ],
      };
      const small = planSoftDelete(new Set(['B']), datamodel);
      expect([...small.reaches].sort()).toEqual(['A', 'C']);
      const args = deepFreeze({ where: { id: 'x' }, include: { whatever: true } });
      expect(applySoftDelete(small, 'D', 'findMany', args)).toBe(args);
      expect(applySoftDelete(small, 'C', 'findMany', { include: { a: { include: { bs: true } } } })).toEqual({
        include: { a: { include: { bs: { where: { deletedAt: null } } } } },
      });
    });

    it('arma el mapa de relaciones una sola vez por esquema', () => {
      expect(planSoftDelete(TEST_MODELS).relations).toBe(planSoftDelete(new Set()).relations);
    });

    it('un modelo sin relaciones (IndexData) pasa sin recorrer nada', () => {
      const args = deepFreeze({ where: { indexType: 'IPC' } });
      expect(apply('IndexData', 'findMany', args)).toBe(args);
    });
  });

  it('no modifica los argumentos recibidos: copia solo lo que cambia', () => {
    for (const [model, operation, args] of SAMPLE_QUERIES) {
      const frozen = deepFreeze(structuredClone(args));
      try {
        apply(model, operation, frozen);
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(['PhysicalDeleteForbiddenError', 'SoftDeleteUpsertError']).toContain((err as Error).name);
      }
    }
  });
});

describe('auxiliares de eliminación lógica', () => {
  it('softDeleteData registra cuándo, quién y, si se pasa, la fila que la arrastró', () => {
    const data = softDeleteData('user-1');
    expect(data).toEqual({ deletedAt: expect.any(Date), deletedById: 'user-1' });
    expect(softDeleteData(undefined, 'person-1')).toEqual({ deletedAt: expect.any(Date), deletedById: null, deletedVia: 'person-1' });
  });

  it('restoreData limpia deletedVia solo si se pide', () => {
    expect(restoreData()).toEqual({ deletedAt: null, deletedById: null });
    expect(restoreData({ clearVia: true })).toEqual({ deletedAt: null, deletedById: null, deletedVia: null });
  });

  it('includeDeleted nombra deletedAt con undefined, que Prisma ignora con la configuración actual del generador', () => {
    expect(Object.keys(includeDeleted())).toEqual(['deletedAt']);
    expect(includeDeleted().deletedAt).toBeUndefined();
    // Si alguna vez se activa strictUndefinedChecks, includeDeleted() deja de funcionar: hay que reescribirlo.
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    const generator = /generator client \{([\s\S]*?)\}/.exec(schema)![1];
    expect(generator).not.toMatch(/strictUndefinedChecks/);
  });

  it('los errores nombran el modelo y la operación', () => {
    expect(new PhysicalDeleteForbiddenError('Lead', 'deleteMany')).toMatchObject({ name: 'PhysicalDeleteForbiddenError', model: 'Lead', operation: 'deleteMany' });
    expect(new SoftDeleteUpsertError('Lead')).toMatchObject({ name: 'SoftDeleteUpsertError', model: 'Lead' });
  });
});

describe('CP-1573: montaje sobre un cliente de Prisma real', () => {
  function context(overrides: Partial<Record<string, jest.Mock>> = {}): TenantContextService {
    return {
      getTenantId: jest.fn().mockReturnValue('tenant-1'),
      isTenantFilterBypassed: jest.fn().mockReturnValue(false),
      ...overrides,
    } as unknown as TenantContextService;
  }

  /** Extensión agregada al final: corre última, ve los argumentos finales y responde sin ir a la base. */
  function capture() {
    const calls: Array<{ model: string; operation: string; args: any }> = [];
    const extension = Prisma.defineExtension({
      name: 'capture',
      query: {
        $allModels: {
          async $allOperations({ model, operation, args }: any) {
            calls.push({ model, operation, args: structuredClone(args) });
            return null;
          },
        },
      },
    });
    return { calls, extension };
  }

  type Query = (client: any) => Promise<unknown>;
  const QUERIES: Query[] = [
    (c) => c.person.findMany({ where: { firstName: 'Ana', documents: { some: {} } }, include: { documents: true, _count: true } }),
    (c) => c.lead.findUnique({ where: { id: 'l1' }, include: { person: true } }),
    (c) => c.contract.findFirst({ include: { property: { include: { media: true } } } }),
    (c) => c.pipelineStage.updateMany({ where: { pipelineId: 'p' }, data: { sortOrder: 1 } }),
    (c) => c.lead.count({ where: { tenantId: 'tenant-1' } }),
  ];

  async function run(client: any) {
    const { calls, extension } = capture();
    const captured = client.$extends(extension);
    for (const q of QUERIES) await q(captured);
    return calls;
  }

  it('el resultado no depende del orden respecto de la extensión de inmobiliaria', async () => {
    const ctx = context();
    const softFirst = createTenantClient(createBaseClient(TEST_MODELS), ctx);
    const tenantFirst = new PrismaClient()
      .$extends(createTenantExtension(ctx))
      .$extends(createSoftDeleteExtension({ models: TEST_MODELS }));

    const a = await run(softFirst);
    const b = await run(tenantFirst);
    expect(a).toEqual(b);
    expect(a[0].args.where).toEqual({ firstName: 'Ana', documents: { some: { deletedAt: null } }, deletedAt: null, tenantId: 'tenant-1' });
    expect(a[1].args).toEqual({ where: { id: 'l1', deletedAt: null, tenantId: 'tenant-1' }, include: { person: true } });
  });

  it('con el filtro de inmobiliaria salteado sigue ocultando lo eliminado', async () => {
    const ctx = context({ isTenantFilterBypassed: jest.fn().mockReturnValue(true) });
    const [first] = await run(createTenantClient(createBaseClient(TEST_MODELS), ctx));
    expect(first.args.where).toEqual({ firstName: 'Ana', documents: { some: { deletedAt: null } }, deletedAt: null });
    expect(first.args.include.documents).toEqual({ where: { deletedAt: null } });
  });

  it('baseClient filtra y rechaza borrados físicos sin pasar por el filtro de inmobiliaria', async () => {
    const base = createBaseClient(TEST_MODELS);
    const [first] = await run(base);
    expect(first.args.where).toEqual({ firstName: 'Ana', documents: { some: { deletedAt: null } }, deletedAt: null });
    await expect(base.personDocument.delete({ where: { id: 'd1' } })).rejects.toThrow(PhysicalDeleteForbiddenError);
    await expect(base.lead.deleteMany({})).rejects.toThrow(PhysicalDeleteForbiddenError);
  });

  it('el cliente de la aplicación rechaza borrados físicos también con el filtro salteado', async () => {
    const bypassed = context({ isTenantFilterBypassed: jest.fn().mockReturnValue(true) });
    const client = createTenantClient(createBaseClient(TEST_MODELS), bypassed);
    await expect(client.lead.delete({ where: { id: 'l1' } })).rejects.toThrow(PhysicalDeleteForbiddenError);
  });

  it('sin inmobiliaria en contexto la consulta sigue fallando cerrada', async () => {
    const ctx = context({ getTenantId: jest.fn().mockReturnValue(undefined) });
    const client = createTenantClient(createBaseClient(TEST_MODELS), ctx).$extends(capture().extension);
    await expect(client.lead.findMany({})).rejects.toThrow(TenantIsolationError);
  });

  it('PrismaService monta la extensión con la lista real en los dos clientes', async () => {
    const service = new PrismaService(context());
    const viaBase = await run(service.baseClient);
    const viaClient = await run(service.client);
    const realPlan = planSoftDelete(SOFT_DELETE_MODELS);
    const plain = (await run(new PrismaClient())).map((c) => ({
      ...c,
      args: applySoftDelete(realPlan, c.model, c.operation, c.args) as any,
    }));
    // Con la lista vacía de hoy, `plain` queda igual que sin extensión (CP-1570).
    expect(viaBase).toEqual(plain);
    // El cliente de la aplicación solo agrega la inmobiliaria.
    expect(viaClient.map((c) => ({ ...c, args: { ...c.args, where: { ...c.args.where, tenantId: undefined } } }))).toEqual(
      plain.map((c) => ({ ...c, args: { ...c.args, where: { ...c.args.where, tenantId: undefined } } })),
    );
    expect(viaClient.filter((c) => c.model !== 'PipelineStage').every((c) => c.args.where.tenantId === 'tenant-1')).toBe(true);
  });
});
