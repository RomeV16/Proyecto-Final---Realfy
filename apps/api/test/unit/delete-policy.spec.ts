import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import { Prisma } from '@prisma/client';
import {
  DELETE_ENDPOINTS,
  HARD_DELETE_EXCEPTIONS,
  type DeleteEndpointPolicy,
  type HardDeleteException,
} from '../../src/common/prisma/delete-policy';
import { SOFT_DELETE_MODELS } from '../../src/common/prisma/soft-delete';
import { MERGE_MODELS, MERGE_RULES } from '../../src/modules/data-quality/person-merge.config';

/**
 * Política de borrado (ADR-0020) contra el código: ninguna eliminación es
 * física salvo las partes internas auditadas y las filas derivadas.
 *
 * Cada comprobación es una función que recibe la lista de modelos y devuelve
 * lo que no cumple. Con la lista real vacía varias dan vacío por definición,
 * así que cada una se prueba también con una lista de prueba que tiene que
 * hacerla fallar.
 */

interface Source {
  path: string;
  text: string;
}
type Endpoints = Readonly<Record<string, DeleteEndpointPolicy>>;
type Exceptions = Readonly<Partial<Record<string, HardDeleteException>>>;

const SRC = join(__dirname, '..', '..', 'src');

function readSources(dir: string): Source[] {
  const out: Source[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...readSources(full));
    else if (/\.ts$/.test(entry.name) && !/\.(spec|testing)\.ts$/.test(entry.name)) {
      out.push({ path: relative(SRC, full), text: readFileSync(full, 'utf8') });
    }
  }
  return out;
}

const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;
const joinRoute = (...parts: string[]) => '/' + parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

// ─── 1. Endpoints DELETE ─────────────────────────────────────────

/** `DELETE /ruta` de cada `@Delete(` de los controladores, con el prefijo de su `@Controller`. */
function deleteRoutes(sources: Source[]): string[] {
  const routes: string[] = [];
  for (const { path, text } of sources.filter((s) => s.path.endsWith('.controller.ts'))) {
    const decorators = [...text.matchAll(/@(Controller|Delete)\(\s*(?:'([^']*)'|"([^"]*)")?\s*\)/g)];
    let prefix: string | undefined;
    for (const d of decorators) {
      const arg = d[2] ?? d[3] ?? '';
      if (d[1] === 'Controller') prefix = arg;
      else if (prefix === undefined) throw new Error(`${path}:${lineOf(text, d.index!)}: @Delete fuera de un @Controller`);
      else routes.push(`DELETE ${joinRoute(prefix, arg)}`);
    }
  }
  return routes.sort();
}

function endpointViolations(routes: string[], endpoints: Endpoints): string[] {
  const declared = new Set(Object.keys(endpoints));
  const found = new Set(routes);
  return [
    ...routes.filter((r) => !declared.has(r)).map((r) => `${r}: falta en DELETE_ENDPOINTS`),
    ...[...declared].filter((r) => !found.has(r)).map((r) => `${r}: ya no existe en los controladores`),
  ];
}

// ─── 2. Tratamiento contra la lista ──────────────────────────────

function treatmentViolations(endpoints: Endpoints, models: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const [route, policy] of Object.entries(endpoints)) {
    const listed = models.has(policy.model);
    if (policy.treatment === 'soft' && !listed) out.push(`${route}: es soft y ${policy.model} no está en SOFT_DELETE_MODELS`);
    if (policy.treatment !== 'soft' && listed) out.push(`${route}: ${policy.model} tiene eliminación lógica y el endpoint es ${policy.treatment}`);
  }
  return out;
}

// ─── 3. Borrados físicos en el código ────────────────────────────

const DELEGATES = new Map(Object.values(Prisma.ModelName).map((m) => [m.charAt(0).toLowerCase() + m.slice(1), m as string]));

/** Archivos con borrados sobre un delegado dinámico (`tx[rule.delegate]`) y los modelos que pueden alcanzar. */
const DYNAMIC_DELETES: Record<string, string[]> = {
  'modules/data-quality/person-merge.service.ts': [
    ...new Set(MERGE_RULES.filter((r) => r.kind === 'dedupe').map((r) => MERGE_MODELS[r.delegate])),
  ],
};

interface DeleteCall {
  model: string;
  at: string;
}

function deleteCalls(sources: Source[], dynamic: Record<string, string[]> = DYNAMIC_DELETES): { calls: DeleteCall[]; unknownDynamic: string[] } {
  const calls: DeleteCall[] = [];
  const unknownDynamic: string[] = [];
  for (const { path, text } of sources) {
    for (const m of text.matchAll(/([A-Za-z_$][\w$]*|\])\s*\??\.\s*(delete|deleteMany)\s*\(/g)) {
      const at = `${path}:${lineOf(text, m.index!)}`;
      if (m[1] === ']') {
        if (dynamic[path]) calls.push(...dynamic[path].map((model) => ({ model, at })));
        else unknownDynamic.push(`${at}: borrado sobre un delegado dinámico sin declarar en DYNAMIC_DELETES`);
      } else {
        const model = DELEGATES.get(m[1]);
        if (model) calls.push({ model, at });
      }
    }
  }
  return { calls, unknownDynamic };
}

function hardDeleteViolations(
  calls: DeleteCall[],
  models: ReadonlySet<string>,
  endpoints: Endpoints,
  exceptions: Exceptions,
): string[] {
  const out: string[] = [];
  const withEndpoint = new Set(Object.values(endpoints).map((p) => p.model as string));
  for (const { model, at } of calls) {
    if (models.has(model)) out.push(`${at}: borra en duro ${model}, que tiene eliminación lógica`);
    else if (!withEndpoint.has(model) && !exceptions[model]) {
      out.push(`${at}: borra en duro ${model} sin endpoint en DELETE_ENDPOINTS ni excepción en HARD_DELETE_EXCEPTIONS`);
    }
  }
  const called = new Set(calls.map((c) => c.model));
  for (const [model, exception] of Object.entries(exceptions)) {
    if (!exception?.reason.trim()) out.push(`${model}: excepción sin justificación`);
    if (!called.has(model)) out.push(`${model}: excepción sin borrados en el código; quitarla`);
    if (models.has(model)) out.push(`${model}: excepción para un modelo con eliminación lógica`);
    if (withEndpoint.has(model)) out.push(`${model}: excepción para un modelo que ya figura en DELETE_ENDPOINTS`);
  }
  return out;
}

// ─── 4. Cascadas ─────────────────────────────────────────────────

interface RelationFieldLike {
  name: string;
  kind: string;
  type: string;
  relationFromFields?: readonly string[];
  relationOnDelete?: string;
}
interface CascadeDatamodel {
  models: ReadonlyArray<{ name: string; fields: ReadonlyArray<RelationFieldLike> }>;
}

function cascadeViolations(models: ReadonlySet<string>, datamodel: CascadeDatamodel): string[] {
  const out: string[] = [];
  for (const model of datamodel.models) {
    for (const f of model.fields) {
      if (f.kind === 'object' && f.relationFromFields?.length && f.relationOnDelete === 'Cascade' && models.has(f.type)) {
        out.push(`${model.name}.${f.name}: onDelete Cascade desde ${f.type}, que tiene eliminación lógica`);
      }
    }
  }
  return out;
}

// ─── 5. SQL directo ──────────────────────────────────────────────

/** Fin de un template literal que empieza en `i` (después de la comilla), con `${…}` anidados. */
function templateEnd(text: string, i: number): number {
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') i += 2;
    else if (ch === '`') return i;
    else if (ch === '$' && text[i + 1] === '{') {
      let depth = 1;
      i += 2;
      while (i < text.length && depth > 0) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}') depth--;
        else if (text[i] === '`') i = templateEnd(text, i + 1);
        i++;
      }
    } else i++;
  }
  return i;
}

/** Texto de cada consulta escrita a mano: `$queryRaw`/`$executeRaw` (también Unsafe) y `Prisma.sql`. */
function rawSql(sources: Source[]): Array<{ at: string; sql: string }> {
  const out: Array<{ at: string; sql: string }> = [];
  for (const { path, text } of sources) {
    for (const m of text.matchAll(/(\$(?:queryRaw|executeRaw)(?:Unsafe)?(?:<[^>]*>)?\s*\(?\s*|Prisma\.sql\s*)([`'"])/g)) {
      const start = m.index! + m[0].length;
      const end = m[2] === '`' ? templateEnd(text, start) : text.indexOf(m[2], start);
      out.push({ at: `${path}:${lineOf(text, m.index!)}`, sql: text.slice(start, end) });
    }
  }
  return out;
}

const tableOf = (model: { name: string; dbName?: string | null }) => model.dbName ?? model.name;

function rawSqlViolations(queries: Array<{ at: string; sql: string }>, models: ReadonlySet<string>, datamodel: typeof Prisma.dmmf.datamodel): string[] {
  const out: string[] = [];
  const tables = datamodel.models.filter((m) => models.has(m.name)).map(tableOf);
  for (const { at, sql } of queries) {
    for (const table of tables) {
      const named = new RegExp(`\\b(FROM|JOIN|UPDATE|INTO)\\s+"?${table}"?(?![\\w"])`, 'i');
      if (new RegExp(`\\bDELETE\\s+FROM\\s+"?${table}"?(?![\\w"])`, 'i').test(sql)) {
        out.push(`${at}: DELETE directo sobre ${table}, que tiene eliminación lógica`);
      } else if (named.test(sql) && !/deletedAt/.test(sql) && !/--\s*incluye eliminados:/.test(sql)) {
        out.push(`${at}: nombra ${table} sin "deletedAt" ni un comentario "-- incluye eliminados: <motivo>"`);
      }
    }
  }
  return out;
}

// ─── Pruebas ─────────────────────────────────────────────────────

describe('CP-1575: política de borrado', () => {
  const sources = readSources(SRC);
  const datamodel = Prisma.dmmf.datamodel;
  const { calls, unknownDynamic } = deleteCalls(sources);

  describe('con la lista real', () => {
    it('1. todo @Delete de los controladores figura en DELETE_ENDPOINTS, y nada más', () => {
      expect(endpointViolations(deleteRoutes(sources), DELETE_ENDPOINTS)).toEqual([]);
    });

    it('2. lo marcado soft está en SOFT_DELETE_MODELS, y los modelos de la lista solo tienen endpoints soft', () => {
      expect(treatmentViolations(DELETE_ENDPOINTS, SOFT_DELETE_MODELS)).toEqual([]);
    });

    it('3. todo borrado físico sobre un modelo de Prisma tiene endpoint o excepción justificada, y ninguna excepción sobra', () => {
      expect(unknownDynamic).toEqual([]);
      expect(hardDeleteViolations(calls, SOFT_DELETE_MODELS, DELETE_ENDPOINTS, HARD_DELETE_EXCEPTIONS)).toEqual([]);
    });

    it('4. ninguna relación onDelete: Cascade cuelga de un modelo de la lista', () => {
      expect(cascadeViolations(SOFT_DELETE_MODELS, datamodel)).toEqual([]);
    });

    it('5. el SQL directo que nombra una tabla de la lista menciona deletedAt o dice por qué incluye eliminados', () => {
      expect(rawSqlViolations(rawSql(sources), SOFT_DELETE_MODELS, datamodel)).toEqual([]);
    });

    it('cada endpoint pendiente dice adónde va y en qué PR del plan', () => {
      for (const [route, policy] of Object.entries(DELETE_ENDPOINTS)) {
        if (policy.treatment !== 'pending') continue;
        expect({ route, target: ['soft', 'internal-audited'].includes(policy.target), pr: policy.pr >= 2 && policy.pr <= 11 }).toEqual({
          route,
          target: true,
          pr: true,
        });
      }
    });

    it('todos los modelos nombrados existen', () => {
      const names = new Set(datamodel.models.map((m) => m.name));
      const named = [...Object.values(DELETE_ENDPOINTS).map((p) => p.model), ...Object.keys(HARD_DELETE_EXCEPTIONS)];
      expect(named.filter((m) => !names.has(m))).toEqual([]);
    });
  });

  describe('cada comprobación falla cuando tiene que fallar', () => {
    it('1. detecta un @Delete sin declarar y una entrada que ya no existe', () => {
      const controller: Source = {
        path: 'modules/x/x.controller.ts',
        text: `@Controller('things')\nclass A {\n  @Delete(':id')\n  remove() {}\n  @Delete()\n  clear() {}\n}\n@Controller()\nclass B {\n  @Delete("other/:id")\n  r() {}\n}`,
      };
      expect(deleteRoutes([controller])).toEqual(['DELETE /other/:id', 'DELETE /things', 'DELETE /things/:id']);
      const endpoints = { 'DELETE /things/:id': { model: 'Lead', treatment: 'internal-audited' }, 'DELETE /gone': { model: 'Lead', treatment: 'internal-audited' } } as Endpoints;
      expect(endpointViolations(deleteRoutes([controller]), endpoints)).toEqual([
        'DELETE /other/:id: falta en DELETE_ENDPOINTS',
        'DELETE /things: falta en DELETE_ENDPOINTS',
        'DELETE /gone: ya no existe en los controladores',
      ]);
    });

    // Las entradas de estos casos son sintéticas: no dependen del avance de la
    // migración, que va cambiando endpoints, borrados, cascadas y SQL reales.
    it('2. detecta un soft fuera de la lista y un modelo de la lista con endpoint pendiente o interno', () => {
      const endpoints = {
        'DELETE /a': { model: 'Lead', treatment: 'soft' },
        'DELETE /b': { model: 'Person', treatment: 'pending', target: 'soft', today: 'isActive=false', pr: 3 },
        'DELETE /c': { model: 'TicketQuote', treatment: 'internal-audited' },
      } as Endpoints;
      expect(treatmentViolations(endpoints, new Set())).toEqual(['DELETE /a: es soft y Lead no está en SOFT_DELETE_MODELS']);
      expect(treatmentViolations(endpoints, new Set(['Lead', 'Person', 'TicketQuote']))).toEqual([
        'DELETE /b: Person tiene eliminación lógica y el endpoint es pending',
        'DELETE /c: TicketQuote tiene eliminación lógica y el endpoint es internal-audited',
      ]);
      expect(treatmentViolations(endpoints, new Set(['Lead']))).toEqual([]);
    });

    it('3. detecta borrados de un modelo de la lista, sin política, dinámicos sin declarar y excepciones que sobran', () => {
      const endpoints = { 'DELETE /media/:id': { model: 'PropertyMedia', treatment: 'pending', target: 'soft', today: 'borrado físico', pr: 6 } } as Endpoints;
      const exceptions = { FollowUpTask: { kind: 'derived', reason: 'se regeneran' } } as Exceptions;
      const { calls: found, unknownDynamic: dyn } = deleteCalls(
        [
          { path: 'm/media.service.ts', text: 'await this.prisma.client.propertyMedia.delete({ where })' },
          { path: 'm/follow.service.ts', text: 'await tx.followUpTask.deleteMany({ where })' },
          { path: 'm/merge.service.ts', text: 'await tx[rule.delegate].deleteMany({ where })' },
          { path: 'm/other.service.ts', text: 'await tx[name].deleteMany({})' },
        ],
        { 'm/merge.service.ts': ['PersonRoleAssignment'] },
      );
      expect(found).toEqual([
        { model: 'PropertyMedia', at: 'm/media.service.ts:1' },
        { model: 'FollowUpTask', at: 'm/follow.service.ts:1' },
        { model: 'PersonRoleAssignment', at: 'm/merge.service.ts:1' },
      ]);
      expect(dyn).toEqual(['m/other.service.ts:1: borrado sobre un delegado dinámico sin declarar en DYNAMIC_DELETES']);

      expect(hardDeleteViolations(found, new Set(['PropertyMedia']), endpoints, exceptions)).toEqual([
        'm/media.service.ts:1: borra en duro PropertyMedia, que tiene eliminación lógica',
        'm/merge.service.ts:1: borra en duro PersonRoleAssignment sin endpoint en DELETE_ENDPOINTS ni excepción en HARD_DELETE_EXCEPTIONS',
      ]);
      const stale = {
        ...exceptions,
        PersonRoleAssignment: { kind: 'internal', reason: 'duplicados de la unión' },
        Tenant: { kind: 'derived', reason: 'x' },
        PropertyMedia: { kind: 'derived', reason: ' ' },
      } as Exceptions;
      expect(hardDeleteViolations(found, new Set(['PropertyMedia']), endpoints, stale)).toEqual([
        'm/media.service.ts:1: borra en duro PropertyMedia, que tiene eliminación lógica',
        'Tenant: excepción sin borrados en el código; quitarla',
        'PropertyMedia: excepción sin justificación',
        'PropertyMedia: excepción para un modelo con eliminación lógica',
        'PropertyMedia: excepción para un modelo que ya figura en DELETE_ENDPOINTS',
      ]);
      expect(hardDeleteViolations(found, new Set(), endpoints, { ...exceptions, PersonRoleAssignment: { kind: 'internal', reason: 'x' } })).toEqual([]);
    });

    it('3. la unión de personas declara como dinámicos los modelos que descarta por duplicado', () => {
      expect(DYNAMIC_DELETES['modules/data-quality/person-merge.service.ts'].length).toBeGreaterThan(0);
    });

    it('3. reconoce las formas de llamada y no confunde otros delete', () => {
      const text = [
        'await this.prisma.client.personDocument.delete({ where })',
        'await tx.lead\n  .deleteMany({})',
        'await tx.lead?.deleteMany({})',
        'this.cache.delete(key); uploadStore.delete(id); await this.s3.delete(k);',
      ].join('\n');
      expect(deleteCalls([{ path: 'a.ts', text }]).calls).toEqual([
        { model: 'PersonDocument', at: 'a.ts:1' },
        { model: 'Lead', at: 'a.ts:2' },
        { model: 'Lead', at: 'a.ts:4' },
      ]);
    });

    it('4. detecta una cascada desde un modelo de la lista', () => {
      const relation = (onDelete: string): RelationFieldLike => ({
        name: 'parent',
        kind: 'object',
        type: 'Parent',
        relationFromFields: ['parentId'],
        relationOnDelete: onDelete,
      });
      const schema = (onDelete: string): CascadeDatamodel => ({
        models: [
          { name: 'Child', fields: [relation(onDelete)] },
          { name: 'Parent', fields: [{ name: 'children', kind: 'object', type: 'Child', relationFromFields: [] }] },
        ],
      });
      expect(cascadeViolations(new Set(['Parent']), schema('Cascade'))).toEqual([
        'Child.parent: onDelete Cascade desde Parent, que tiene eliminación lógica',
      ]);
      expect(cascadeViolations(new Set(['Parent']), schema('Restrict'))).toEqual([]);
      expect(cascadeViolations(new Set(['Child']), schema('Cascade'))).toEqual([]);
    });

    it('5. detecta SQL directo sobre una tabla de la lista sin deletedAt, y acepta el comentario acordado', () => {
      const queries = [
        { at: 'a', sql: 'SELECT id FROM "persons" WHERE "deletedAt" IS NULL' },
        { at: 'b', sql: '-- incluye eliminados: la baja de comunicaciones vale igual\nSELECT id FROM persons' },
        { at: 'c', sql: 'SELECT p.id FROM contracts c JOIN "persons" p ON p.id = c."personId"' },
        { at: 'd', sql: 'DELETE FROM persons WHERE "deletedAt" IS NOT NULL' },
        { at: 'e', sql: 'SELECT id FROM persons_archive' },
      ];
      expect(rawSqlViolations(queries, new Set(['Person']), datamodel)).toEqual([
        'c: nombra persons sin "deletedAt" ni un comentario "-- incluye eliminados: <motivo>"',
        'd: DELETE directo sobre persons, que tiene eliminación lógica',
      ]);
    });

    it('5. extrae el SQL de cada forma de consulta directa', () => {
      const text =
        'await db.$queryRaw`SELECT 1`;\n' +
        'await tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT ${x ? Prisma.sql`a` : Prisma.empty} FROM t`);\n' +
        "await tx.$executeRawUnsafe('SAVEPOINT s');";
      expect(rawSql([{ path: 'a.ts', text }]).map((q) => q.sql)).toEqual([
        'SELECT 1',
        'SELECT ${x ? Prisma.sql`a` : Prisma.empty} FROM t',
        'a',
        'SAVEPOINT s',
      ]);
    });
  });
});
