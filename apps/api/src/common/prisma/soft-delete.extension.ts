import { Prisma } from '@prisma/client';
import { PhysicalDeleteForbiddenError, SOFT_DELETE_MODELS, SoftDeleteUpsertError } from './soft-delete';

/**
 * Extensión de Prisma de la eliminación lógica (ADR-0020).
 *
 * Para los modelos de la lista:
 * - lecturas y actualizaciones reciben `deletedAt: null` si su `where` no nombra
 *   `deletedAt` (`includeDeleted()` y `onlyDeleted()` lo nombran);
 * - `delete` y `deleteMany`, y los borrados anidados en `data`, lanzan error;
 * - `upsert` exige que `update` nombre `deletedAt`.
 *
 * Desde cualquier modelo, a cualquier profundidad, las relaciones a-muchos
 * hacia un modelo de la lista se filtran en `include`, `select`, `_count` y en
 * los filtros `some`/`every`/`none` del `where`. Las relaciones a-uno no se
 * filtran: la ficha histórica sigue mostrando a la parte eliminada.
 *
 * Solo agrega condiciones y no toca `tenantId`, así que el resultado no depende
 * del orden respecto de la extensión de inmobiliaria. No modifica los
 * argumentos recibidos: copia solo lo que cambia.
 */

type Args = Record<string, unknown>;

interface RelationField {
  readonly target: string;
  readonly isList: boolean;
}

/** Forma mínima de `Prisma.dmmf.datamodel` que usa la extensión. */
export interface DatamodelLike {
  readonly models: ReadonlyArray<{
    readonly name: string;
    readonly fields: ReadonlyArray<{
      readonly name: string;
      readonly kind: string;
      readonly type: string;
      readonly isList: boolean;
    }>;
  }>;
}

/** Lo que la extensión precalcula una sola vez a partir de la lista y del esquema. */
export interface SoftDeletePlan {
  readonly models: ReadonlySet<string>;
  /** Relaciones de cada modelo, por nombre de campo. */
  readonly relations: ReadonlyMap<string, ReadonlyMap<string, RelationField>>;
  /** Modelos desde los que se llega, por alguna cadena de relaciones, a un modelo de la lista. */
  readonly reaches: ReadonlySet<string>;
}

/** Operaciones cuyo `where` recibe `deletedAt: null` en los modelos de la lista. */
const FILTERED_OPERATIONS = new Set([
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
]);

/** Operaciones cuyo `data` puede traer escrituras anidadas. */
const WRITE_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
]);

const NESTED_WRITE_KEYS = ['create', 'createMany', 'update', 'updateMany', 'upsert', 'connectOrCreate'];
const NESTED_DATA_KEYS = ['data', 'create', 'update'];

const relationCache = new WeakMap<object, ReadonlyMap<string, ReadonlyMap<string, RelationField>>>();

/** Mapa de relaciones del esquema. Se arma una vez por modelo de datos. */
function relationsOf(datamodel: DatamodelLike): ReadonlyMap<string, ReadonlyMap<string, RelationField>> {
  const cached = relationCache.get(datamodel);
  if (cached) return cached;
  const map = new Map<string, Map<string, RelationField>>();
  for (const model of datamodel.models) {
    const fields = new Map<string, RelationField>();
    for (const f of model.fields) {
      if (f.kind === 'object') fields.set(f.name, { target: f.type, isList: f.isList });
    }
    map.set(model.name, fields);
  }
  relationCache.set(datamodel, map);
  return map;
}

/** Precalcula la lista, el mapa de relaciones y desde qué modelos se llega a la lista. */
export function planSoftDelete(
  models: ReadonlySet<string> = SOFT_DELETE_MODELS,
  datamodel: DatamodelLike = Prisma.dmmf.datamodel,
): SoftDeletePlan {
  const relations = relationsOf(datamodel);
  const reaches = new Set<string>();
  if (models.size > 0) {
    // Recorrido hacia atrás: un modelo llega a la lista si tiene una relación
    // hacia un modelo de la lista o hacia otro que llega.
    const incoming = new Map<string, string[]>();
    for (const [source, fields] of relations) {
      for (const { target } of fields.values()) {
        const list = incoming.get(target) ?? [];
        list.push(source);
        incoming.set(target, list);
      }
    }
    const pending = [...models];
    const visited = new Set<string>(pending);
    while (pending.length > 0) {
      const target = pending.pop()!;
      for (const source of incoming.get(target) ?? []) {
        reaches.add(source);
        if (!visited.has(source)) {
          visited.add(source);
          pending.push(source);
        }
      }
    }
  }
  return { models, relations, reaches };
}

function isObject(value: unknown): value is Args {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function names(value: unknown, key: string): boolean {
  return isObject(value) && Object.prototype.hasOwnProperty.call(value, key);
}

/** `deletedAt: null` agregado a una condición que no nombra `deletedAt`. */
function live(where: unknown): unknown {
  if (where === undefined || where === null) return { deletedAt: null };
  if (!isObject(where) || names(where, 'deletedAt')) return where;
  return { ...where, deletedAt: null };
}

/**
 * `every` sobre filas vivas: toda fila está eliminada o cumple la condición. Agregar
 * `deletedAt: null` dentro de `every` exigiría lo contrario (que ninguna esté eliminada).
 */
function liveEvery(where: unknown): unknown {
  if (!isObject(where) || names(where, 'deletedAt') || Object.keys(where).length === 0) return where;
  return { OR: [{ deletedAt: { not: null } }, where] };
}

class Walker {
  constructor(private readonly plan: SoftDeletePlan) {}

  private isSoft(model: string): boolean {
    return this.plan.models.has(model);
  }

  /** Si algo debajo de este modelo puede cambiar. */
  private matters(model: string): boolean {
    return this.plan.models.has(model) || this.plan.reaches.has(model);
  }

  private relation(model: string, field: string): RelationField | undefined {
    return this.plan.relations.get(model)?.get(field);
  }

  apply(model: string, operation: string, args: Args | undefined): Args | undefined {
    const own = this.isSoft(model);
    if (own) {
      if (operation === 'delete' || operation === 'deleteMany') {
        throw new PhysicalDeleteForbiddenError(model, operation);
      }
      if (operation === 'upsert' && !names(args?.update, 'deletedAt')) {
        throw new SoftDeleteUpsertError(model);
      }
    }
    if (!own && !this.plan.reaches.has(model)) return args;

    if (WRITE_OPERATIONS.has(operation)) {
      this.checkWrites(model, args?.data);
      this.checkWrites(model, args?.create);
      this.checkWrites(model, args?.update);
    }

    const base = args ?? {};
    let next = base;
    const set = (key: string, value: unknown) => {
      if (value !== next[key]) next = { ...next, [key]: value };
    };
    if (next.where !== undefined) set('where', this.where(model, next.where));
    if (own && FILTERED_OPERATIONS.has(operation)) set('where', live(next.where));
    if (next.include !== undefined) set('include', this.selection(model, next.include));
    if (next.select !== undefined) set('select', this.selection(model, next.select));
    return next === base ? args : next;
  }

  /** Recorre un `where`: AND/OR/NOT y filtros de relación, a cualquier profundidad. */
  where(model: string, where: unknown): unknown {
    if (!isObject(where)) return where;
    let out: Args = where;
    const set = (key: string, value: unknown) => {
      if (value !== out[key]) out = out === where ? { ...where, [key]: value } : Object.assign(out, { [key]: value });
    };
    for (const key of Object.keys(where)) {
      const value = where[key];
      if (key === 'AND' || key === 'OR' || key === 'NOT') {
        if (Array.isArray(value)) {
          const mapped = value.map((w) => this.where(model, w));
          if (mapped.some((w, i) => w !== value[i])) set(key, mapped);
        } else {
          set(key, this.where(model, value));
        }
        continue;
      }
      const rel = this.relation(model, key);
      if (!rel || !this.matters(rel.target) || !isObject(value)) continue;
      set(key, rel.isList ? this.listFilter(rel.target, value) : this.oneFilter(rel.target, value));
    }
    return out;
  }

  /** `some`/`every`/`none` de una relación a-muchos. */
  private listFilter(target: string, filter: Args): Args {
    let out = filter;
    for (const op of ['some', 'every', 'none'] as const) {
      if (!names(filter, op)) continue;
      let inner = this.where(target, filter[op]);
      if (this.isSoft(target)) inner = op === 'every' ? liveEvery(inner) : live(inner);
      if (inner !== filter[op]) out = { ...out, [op]: inner };
    }
    return out;
  }

  /** Filtro de una relación a-uno: no se filtra, pero se recorre por si anida relaciones a-muchos. */
  private oneFilter(target: string, filter: Args): Args {
    if (!names(filter, 'is') && !names(filter, 'isNot')) return this.where(target, filter) as Args;
    let out = filter;
    for (const op of ['is', 'isNot'] as const) {
      if (!names(filter, op)) continue;
      const inner = this.where(target, filter[op]);
      if (inner !== filter[op]) out = { ...out, [op]: inner };
    }
    return out;
  }

  /** Recorre un `include` o un `select`. */
  selection(model: string, selection: unknown): unknown {
    if (!isObject(selection)) return selection;
    let out: Args = selection;
    for (const key of Object.keys(selection)) {
      const value = selection[key];
      let next: unknown = value;
      if (key === '_count') {
        next = this.count(model, value);
      } else {
        const rel = this.relation(model, key);
        if (rel && this.matters(rel.target) && value !== false && value != null) {
          next = rel.isList ? this.listSelection(rel.target, value) : this.oneSelection(rel.target, value);
        }
      }
      if (next !== value) out = out === selection ? { ...selection, [key]: next } : Object.assign(out, { [key]: next });
    }
    return out;
  }

  /** Argumentos de una relación a-muchos incluida: filtra si el destino está en la lista y sigue bajando. */
  private listSelection(target: string, value: unknown): unknown {
    const nested: Args = isObject(value) ? value : {};
    let out = this.nestedArgs(target, nested);
    if (this.isSoft(target)) {
      const where = live(out.where);
      if (where !== out.where) out = { ...out, where };
    }
    return out === nested ? value : out;
  }

  /** Argumentos de una relación a-uno incluida: no se filtra, solo se baja. */
  private oneSelection(target: string, value: unknown): unknown {
    return isObject(value) ? this.nestedArgs(target, value) : value;
  }

  private nestedArgs(target: string, nested: Args): Args {
    let out = nested;
    for (const key of ['where', 'include', 'select'] as const) {
      if (nested[key] === undefined) continue;
      const next = key === 'where' ? this.where(target, nested[key]) : this.selection(target, nested[key]);
      if (next !== nested[key]) out = { ...out, [key]: next };
    }
    return out;
  }

  /** `_count: true` o `_count: { select }` dentro de un `include`/`select`. */
  private count(model: string, value: unknown): unknown {
    const fields = this.plan.relations.get(model);
    if (!fields) return value;
    if (value === true) {
      const lists = [...fields].filter(([, r]) => r.isList);
      if (!lists.some(([, r]) => this.isSoft(r.target))) return value;
      return {
        select: Object.fromEntries(lists.map(([name, r]) => [name, this.isSoft(r.target) ? { where: { deletedAt: null } } : true])),
      };
    }
    if (!isObject(value) || !isObject(value.select)) return value;
    const select = value.select;
    let out: Args = select;
    for (const key of Object.keys(select)) {
      const rel = fields.get(key);
      const current = select[key];
      if (!rel || !rel.isList || !this.matters(rel.target) || current === false || current == null) continue;
      const nested: Args = isObject(current) ? current : {};
      let where = nested.where === undefined ? undefined : this.where(rel.target, nested.where);
      if (this.isSoft(rel.target)) where = live(where);
      if (where !== nested.where) {
        out = out === select ? { ...select } : out;
        out[key] = { ...nested, where };
      }
    }
    return out === select ? value : { ...value, select: out };
  }

  /** Rechaza los borrados anidados en `data` hacia modelos de la lista, a cualquier profundidad. */
  private checkWrites(model: string, data: unknown): void {
    if (Array.isArray(data)) {
      for (const item of data) this.checkWrites(model, item);
      return;
    }
    if (!isObject(data)) return;
    for (const key of Object.keys(data)) {
      const rel = this.relation(model, key);
      const ops = data[key];
      if (!rel || !this.matters(rel.target) || !isObject(ops)) continue;
      if (this.isSoft(rel.target)) {
        if (names(ops, 'deleteMany') || (names(ops, 'delete') && ops.delete !== false)) {
          throw new PhysicalDeleteForbiddenError(rel.target, `nested delete from ${model}.${key}`);
        }
      }
      for (const op of NESTED_WRITE_KEYS) {
        const items = ops[op];
        for (const item of Array.isArray(items) ? items : [items]) {
          if (!isObject(item)) continue;
          this.checkWrites(rel.target, item);
          for (const sub of NESTED_DATA_KEYS) this.checkWrites(rel.target, item[sub]);
        }
      }
    }
  }
}

/**
 * Transforma los argumentos de una consulta. Es la regla completa, sin Prisma
 * alrededor, para poder probarla con argumentos simulados.
 */
export function applySoftDelete(plan: SoftDeletePlan, model: string, operation: string, args: Args | undefined) {
  return new Walker(plan).apply(model, operation, args);
}

export interface SoftDeleteExtensionOptions {
  /** Modelos con eliminación lógica. Por defecto, `SOFT_DELETE_MODELS`. */
  models?: ReadonlySet<string>;
  /** Esquema del que sale el mapa de relaciones. Por defecto, `Prisma.dmmf.datamodel`. */
  datamodel?: DatamodelLike;
}

interface QueryParams {
  model: string;
  operation: string;
  args: Args | undefined;
  query: (args: Args | undefined) => Promise<unknown>;
}

export function createSoftDeleteExtension(options: SoftDeleteExtensionOptions = {}) {
  const plan = planSoftDelete(options.models, options.datamodel);
  const walker = new Walker(plan);
  return Prisma.defineExtension({
    name: 'soft-delete',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }: QueryParams) {
          // Con la lista vacía, o desde un modelo sin camino hacia la lista, la
          // consulta pasa tal cual: dos búsquedas en un conjunto y nada más.
          return query(walker.apply(model, operation, args));
        },
      },
    },
  });
}
