import { Prisma } from '@prisma/client';
import {
  INCLUDE_DELETED,
  PhysicalDeleteForbiddenError,
  SOFT_DELETE_MODELS,
  SoftDeleteQueryError,
  SoftDeleteUpsertError,
} from './soft-delete';

/**
 * Extensión de Prisma de la eliminación lógica (ADR-0020).
 *
 * Para los modelos de la lista:
 * - lecturas y actualizaciones reciben `deletedAt: null` salvo que su `where`
 *   decida sobre `deletedAt` (ver «Cuándo un where decide» más abajo);
 * - `delete` y `deleteMany`, y los borrados anidados en `data`, lanzan error;
 * - `upsert`, también anidado, exige un valor definido para `deletedAt` en `update`;
 * - en `data`, `update`, `updateMany` y `connect` anidados se filtran, y
 *   `connectOrCreate`, `set` y `disconnect` anidados se rechazan.
 *
 * Desde cualquier modelo, a cualquier profundidad, las relaciones a-muchos
 * hacia un modelo de la lista se filtran en `include`, `select`, `_count` y en
 * los filtros `some`/`every`/`none` del `where`. Las relaciones a-uno no se
 * filtran: la ficha histórica sigue mostrando a la parte eliminada.
 *
 * Cuándo un `where` decide sobre `deletedAt`: si lo nombra con un valor
 * definido en la raíz o dentro de un `AND` de la raíz (a cualquier profundidad
 * de `AND`). Si lo nombra solo dentro de un `OR` o un `NOT`, la intención no se
 * puede deducir y la consulta se rechaza. El centinela de `includeDeleted()`
 * cuenta como decisión y se quita antes de llegar al motor.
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

/** Escrituras anidadas que podrían enlazar o soltar filas eliminadas sin un filtro posible. */
const UNSAFE_NESTED = ['connectOrCreate', 'set', 'disconnect'] as const;
const LOGICAL = ['AND', 'OR', 'NOT'] as const;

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

function has(value: unknown, key: string): boolean {
  return isObject(value) && Object.prototype.hasOwnProperty.call(value, key);
}

/** La clave existe y su valor no es `undefined`. */
function hasValue(value: unknown, key: string): boolean {
  return has(value, key) && (value as Args)[key] !== undefined;
}

const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]);

/** El `where` decide sobre `deletedAt`: en la raíz o por una cadena de `AND`. */
function decides(where: unknown): boolean {
  if (!isObject(where)) return false;
  return hasValue(where, 'deletedAt') || asList(where.AND).some(decides);
}

/** El `where` nombra `deletedAt` en algún lugar de sus operadores lógicos. */
function mentions(where: unknown): boolean {
  if (!isObject(where)) return false;
  return hasValue(where, 'deletedAt') || LOGICAL.some((k) => asList(where[k]).some(mentions));
}

/** Quita el centinela de `includeDeleted()` de la raíz y de la cadena de `AND`. */
function stripSentinel(where: Args): Args {
  let out = where;
  if (where.deletedAt === INCLUDE_DELETED) {
    const { deletedAt: _sentinel, ...rest } = where;
    void _sentinel;
    out = rest;
  }
  if (out.AND !== undefined) {
    const and = out.AND;
    const next = Array.isArray(and)
      ? and.map((w) => (isObject(w) ? stripSentinel(w) : w))
      : isObject(and)
        ? stripSentinel(and)
        : and;
    const changed = Array.isArray(and) ? (next as unknown[]).some((w, i) => w !== and[i]) : next !== and;
    if (changed) out = { ...out, AND: next };
  }
  return out;
}

/** Lanza si `deletedAt` aparece solo dentro de un `OR` o un `NOT`. */
function assertUnambiguous(model: string, where: unknown, place: string): void {
  if (!decides(where) && mentions(where)) {
    throw new SoftDeleteQueryError(
      model,
      `deletedAt aparece solo dentro de OR o NOT en ${place}; nombralo en la raíz del where o dentro de un AND`,
    );
  }
}

/** Condición sobre filas vivas: `deletedAt: null`, salvo que el `where` ya decida. */
function live(model: string, where: unknown, place: string): unknown {
  if (where === undefined || where === null) return { deletedAt: null };
  if (!isObject(where)) return where;
  if (decides(where)) return stripSentinel(where);
  assertUnambiguous(model, where, place);
  return { ...where, deletedAt: null };
}

/**
 * `every` sobre filas vivas: toda fila está eliminada o cumple la condición. Agregar
 * `deletedAt: null` dentro de `every` exigiría lo contrario (que ninguna esté eliminada).
 */
function liveEvery(model: string, where: unknown, place: string): unknown {
  if (!isObject(where) || Object.keys(where).length === 0) return where;
  if (decides(where)) return stripSentinel(where);
  assertUnambiguous(model, where, place);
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
      if (operation === 'upsert') this.assertUpsert(model, args?.update);
    } else if (isObject(args?.where) && args.where.deletedAt === INCLUDE_DELETED) {
      throw new SoftDeleteQueryError(model, 'includeDeleted() en un modelo sin eliminación lógica');
    }
    if (!own && !this.plan.reaches.has(model)) return args;

    const base = args ?? {};
    let next = base;
    const set = (key: string, value: unknown) => {
      if (value !== next[key]) next = { ...next, [key]: value };
    };
    if (WRITE_OPERATIONS.has(operation)) {
      for (const key of ['data', 'create', 'update'] as const) {
        if (next[key] !== undefined) set(key, this.writes(model, next[key]));
      }
    }
    if (next.where !== undefined) set('where', this.where(model, next.where));
    if (own && FILTERED_OPERATIONS.has(operation)) set('where', live(model, next.where, `${model}.${operation}`));
    if (next.include !== undefined) set('include', this.selection(model, next.include));
    if (next.select !== undefined) set('select', this.selection(model, next.select));
    return next === base ? args : next;
  }

  private assertUpsert(model: string, update: unknown): void {
    if (!hasValue(update, 'deletedAt') || (update as Args).deletedAt === INCLUDE_DELETED) {
      throw new SoftDeleteUpsertError(model);
    }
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
      if ((LOGICAL as readonly string[]).includes(key)) {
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
      set(key, rel.isList ? this.listFilter(model, key, rel.target, value) : this.oneFilter(rel.target, value));
    }
    return out;
  }

  /** `some`/`every`/`none` de una relación a-muchos. Un operador `undefined` no se toca. */
  private listFilter(model: string, field: string, target: string, filter: Args): Args {
    let out = filter;
    for (const op of ['some', 'every', 'none'] as const) {
      if (filter[op] === undefined) continue;
      let inner = this.where(target, filter[op]);
      if (this.isSoft(target)) {
        const place = `${model}.${field}.${op}`;
        inner = op === 'every' ? liveEvery(target, inner, place) : live(target, inner, place);
      }
      if (inner !== filter[op]) out = { ...out, [op]: inner };
    }
    return out;
  }

  /** Filtro de una relación a-uno: no se filtra, pero se recorre por si anida relaciones a-muchos. */
  private oneFilter(target: string, filter: Args): Args {
    if (!has(filter, 'is') && !has(filter, 'isNot')) return this.where(target, filter) as Args;
    let out = filter;
    for (const op of ['is', 'isNot'] as const) {
      if (filter[op] === undefined) continue;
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
          next = rel.isList ? this.listSelection(model, key, rel.target, value) : this.oneSelection(rel.target, value);
        }
      }
      if (next !== value) out = out === selection ? { ...selection, [key]: next } : Object.assign(out, { [key]: next });
    }
    return out;
  }

  /** Argumentos de una relación a-muchos incluida: filtra si el destino está en la lista y sigue bajando. */
  private listSelection(model: string, field: string, target: string, value: unknown): unknown {
    const nested: Args = isObject(value) ? value : {};
    let out = this.nestedArgs(target, nested);
    if (this.isSoft(target)) {
      const where = live(target, out.where, `${model}.${field}`);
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
      if (this.isSoft(rel.target)) where = live(rel.target, where, `${model}._count.${key}`);
      if (where !== nested.where) {
        out = out === select ? { ...select } : out;
        out[key] = { ...nested, where };
      }
    }
    return out === select ? value : { ...value, select: out };
  }

  /**
   * Escrituras anidadas en `data` (o en `create`/`update` de un upsert), a
   * cualquier profundidad. Hacia un modelo de la lista: los borrados se rechazan,
   * `update`/`updateMany`/`connect` se filtran, `upsert` exige decidir
   * `deletedAt` y `connectOrCreate`/`set`/`disconnect` se rechazan.
   */
  private writes(model: string, data: unknown): unknown {
    if (Array.isArray(data)) {
      const mapped = data.map((item) => this.writes(model, item));
      return mapped.some((item, i) => item !== data[i]) ? mapped : data;
    }
    if (!isObject(data)) return data;
    let out: Args = data;
    for (const key of Object.keys(data)) {
      const rel = this.relation(model, key);
      const ops = data[key];
      if (!rel || !this.matters(rel.target) || !isObject(ops)) continue;
      const next = this.nestedWrite(model, key, rel, ops);
      if (next !== ops) out = out === data ? { ...data, [key]: next } : Object.assign(out, { [key]: next });
    }
    return out;
  }

  private nestedWrite(model: string, field: string, rel: RelationField, ops: Args): Args {
    const { target, isList } = rel;
    const soft = this.isSoft(target);
    const place = `${model}.${field}`;
    if (soft) {
      if (has(ops, 'deleteMany') || (has(ops, 'delete') && ops.delete !== false && ops.delete !== undefined)) {
        throw new PhysicalDeleteForbiddenError(target, `nested delete from ${place}`);
      }
      for (const op of UNSAFE_NESTED) {
        if (ops[op] !== undefined && ops[op] !== false) {
          throw new SoftDeleteQueryError(target, `${op} anidado desde ${place} puede enlazar o soltar filas eliminadas`);
        }
      }
    }
    let out = ops;
    const set = (key: string, value: unknown) => {
      if (value !== out[key]) out = { ...out, [key]: value };
    };
    const each = (value: unknown, fn: (item: Args) => Args) => {
      if (Array.isArray(value)) {
        const mapped = value.map((item) => (isObject(item) ? fn(item) : item));
        return mapped.some((item, i) => item !== value[i]) ? mapped : value;
      }
      return isObject(value) ? fn(value) : value;
    };

    if (ops.create !== undefined) set('create', this.writes(target, ops.create));
    if (ops.connectOrCreate !== undefined) {
      set('connectOrCreate', each(ops.connectOrCreate, (item) => this.withKey(item, 'create', this.writes(target, item.create))));
    }
    if (ops.upsert !== undefined) {
      set(
        'upsert',
        each(ops.upsert, (item) => {
          if (soft) this.assertUpsert(target, item.update);
          const created = this.withKey(item, 'create', this.writes(target, item.create));
          return this.withKey(created, 'update', this.writes(target, item.update));
        }),
      );
    }
    if (ops.update !== undefined) {
      set(
        'update',
        each(ops.update, (item) => {
          // A-muchos: { where, data }. A-uno: los datos directos o { where?, data }.
          const wrapped = isList || (isObject(item.data) && Object.keys(item).every((k) => k === 'where' || k === 'data'));
          if (!wrapped) {
            const data = this.writes(target, item);
            return soft ? { where: { deletedAt: null }, data } : (data as Args);
          }
          let next = this.withKey(item, 'data', this.writes(target, item.data));
          if (soft) next = this.withKey(next, 'where', live(target, this.where(target, item.where), `${place}.update`));
          return next;
        }),
      );
    }
    if (soft && ops.updateMany !== undefined) {
      set('updateMany', each(ops.updateMany, (item) => this.withKey(item, 'where', live(target, this.where(target, item.where), `${place}.updateMany`))));
    }
    if (soft && ops.connect !== undefined) {
      set('connect', each(ops.connect, (item) => live(target, item, `${place}.connect`) as Args));
    }
    return out;
  }

  private withKey(item: Args, key: string, value: unknown): Args {
    return value === item[key] || (value === undefined && !has(item, key)) ? item : { ...item, [key]: value };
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

/**
 * Definición de la extensión, antes de pasarla por `Prisma.defineExtension`. Solo
 * tiene `name` y `query`: los ganchos `query` no cambian los tipos del cliente, y
 * eso es lo que permite exponer `baseClient` con el tipo del cliente sin extender
 * (una prueba falla si la definición gana `result`, `model` o `client`).
 */
export function softDeleteExtensionDefinition(options: SoftDeleteExtensionOptions = {}) {
  const walker = new Walker(planSoftDelete(options.models, options.datamodel));
  return {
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
  };
}

export function createSoftDeleteExtension(options: SoftDeleteExtensionOptions = {}) {
  return Prisma.defineExtension(softDeleteExtensionDefinition(options));
}
