import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import { Prisma } from '@prisma/client';
import {
  CASCADE_PARENT_EXCEPTIONS,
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
 * así que cada una se prueba también con entradas sintéticas que tienen que
 * hacerla fallar. Ante una forma que no sabe clasificar, la comprobación falla
 * en lugar de dejarla pasar.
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
/** La posición está en una línea de comentario (`//`, `/*` o ` * ` de un bloque). */
const isCommentLine = (text: string, index: number) => /^\s*(\/\/|\/\*|\*)/.test(text.slice(text.lastIndexOf('\n', index - 1) + 1, index));
const joinRoute = (...parts: string[]) => '/' + parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

// ─── 1. Endpoints DELETE ─────────────────────────────────────────

/**
 * `DELETE /ruta` de cada `@Delete(` de `src`, con el prefijo de su `@Controller`.
 * Un `@Controller` o `@Delete` cuyo argumento no es un texto literal (comillas
 * invertidas, constante, arreglo, objeto) o un `@Delete` sin `@Controller` antes
 * no se puede resolver y queda en `unrecognized`.
 */
function deleteRoutes(sources: Source[]): { routes: string[]; unrecognized: string[] } {
  const routes: string[] = [];
  const unrecognized: string[] = [];
  for (const { path, text } of sources) {
    let prefix: string | undefined;
    for (const d of text.matchAll(/@(Controller|Delete)\b(\(\s*(?:'([^']*)'|"([^"]*)")?\s*\))?/g)) {
      const at = `${path}:${lineOf(text, d.index!)}`;
      if (isCommentLine(text, d.index!)) continue;
      if (!d[2]) {
        unrecognized.push(`${at}: @${d[1]} con un argumento que no es un texto literal`);
        if (d[1] === 'Controller') prefix = undefined;
        continue;
      }
      const arg = d[3] ?? d[4] ?? '';
      if (d[1] === 'Controller') prefix = arg;
      else if (prefix === undefined) unrecognized.push(`${at}: @Delete sin un @Controller reconocido antes`);
      else routes.push(`DELETE ${joinRoute(prefix, arg)}`);
    }
  }
  return { routes: routes.sort(), unrecognized };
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

/**
 * Archivos con borrados sobre un delegado dinámico (`tx[rule.delegate]`) y los modelos que pueden alcanzar. La unión
 * de personas marca los repetidos de un modelo con eliminación lógica en lugar de borrarlos (`isSoftDeleteRule`).
 */
const DYNAMIC_DELETES: Record<string, string[]> = {
  'modules/data-quality/person-merge.service.ts': [
    ...new Set(
      MERGE_RULES.filter((r) => r.kind === 'dedupe')
        .map((r) => MERGE_MODELS[r.delegate])
        .filter((m) => !SOFT_DELETE_MODELS.has(m as never)),
    ),
  ],
};

/** Receptores de `.delete(`/`.deleteMany(` que no son delegados de Prisma, con su justificación. */
const NON_PRISMA_RECEIVERS: Record<string, string> = {
  cache: 'cachés en memoria (Map) de WSAA, del cliente ARCA, del cierre de contrato y de prioridades',
  store: 'cachés en memoria (Map) de parámetros ARCA y del panel',
  fetchers: 'registro en memoria (Map) de lectores de boletas',
  uploadStore: 'archivos subidos en memoria (Map) del importador',
  enCurso: 'cálculos en curso (Set) de las prioridades',
  legacy: 'bucket anterior al almacén cifrado: `ops:purge-legacy-files` borra sus originales en claro (ADR-0024, S9); no es una fila',
  storage: 'almacenamiento de objetos del almacén de archivos (ADR-0024): borra el objeto recién escrito cuya fila no se pudo guardar',
  busy: 'registro en memoria (Map) de los 503 FILES_BUSY por usuario (ADR-0024): descarta los vencidos',
  windows: 'ventanas en memoria (Map) del límite de PDF por minuto (ADR-0024): descarta las vencidas',
  running: 'revisiones de PDF en curso por inmobiliaria (Map, ADR-0024): descarta la que llega a cero',
  indexDataService: 'método del servicio de índices llamado desde su controlador',
};

/** Escrituras anidadas que la extensión rechaza (o que borran) hacia un modelo de la lista. */
const NESTED_FORBIDDEN = ['delete', 'deleteMany', 'connectOrCreate', 'set', 'disconnect'];

interface DeleteCall {
  model: string;
  at: string;
}

/** Campos de relación por nombre, con los modelos a los que pueden apuntar. */
const RELATION_TARGETS = (() => {
  const map = new Map<string, Set<string>>();
  for (const m of Prisma.dmmf.datamodel.models) {
    for (const f of m.fields) if (f.kind === 'object') map.set(f.name, (map.get(f.name) ?? new Set()).add(f.type));
  }
  return map;
})();

interface DeleteScan {
  calls: DeleteCall[];
  /** Escrituras anidadas `campo: { delete|deleteMany|connectOrCreate|set|disconnect: … }` sobre relaciones. */
  nested: Array<{ field: string; op: string; targets: string[]; at: string }>;
  unclassified: string[];
}

function deleteCalls(
  sources: Source[],
  dynamic: Record<string, string[]> = DYNAMIC_DELETES,
  receivers: Record<string, string> = NON_PRISMA_RECEIVERS,
): DeleteScan {
  const scan: DeleteScan = { calls: [], nested: [], unclassified: [] };
  for (const { path, text } of sources) {
    const at = (i: number) => `${path}:${lineOf(text, i)}`;
    for (const m of text.matchAll(/([A-Za-z_$][\w$]*|\]|\))\s*\??\.\s*(delete|deleteMany)\s*\(/g)) {
      if (m[1] === ']') {
        if (dynamic[path]) scan.calls.push(...dynamic[path].map((model) => ({ model, at: at(m.index!) })));
        else scan.unclassified.push(`${at(m.index!)}: borrado sobre un delegado dinámico sin declarar en DYNAMIC_DELETES`);
      } else if (DELEGATES.has(m[1])) {
        scan.calls.push({ model: DELEGATES.get(m[1])!, at: at(m.index!) });
      } else if (!receivers[m[1]]) {
        scan.unclassified.push(`${at(m.index!)}: .${m[2]}( sobre "${m[1]}", que no es un delegado de Prisma ni un receptor justificado`);
      }
    }
    for (const m of text.matchAll(/\[\s*['"`](delete|deleteMany)['"`]\s*\]|\{[^{}=;]*\b(delete|deleteMany)\b[^{}=;]*\}\s*=[^=>]/g)) {
      scan.unclassified.push(`${at(m.index!)}: ${m[1] ?? m[2]} por acceso con corchetes o desestructurado`);
    }
    for (const m of text.matchAll(new RegExp(`(\\w+)\\s*:\\s*\\{[^{}]*?\\b(${NESTED_FORBIDDEN.join('|')})\\s*:`, 'g'))) {
      const targets = RELATION_TARGETS.get(m[1]);
      if (targets) scan.nested.push({ field: m[1], op: m[2], targets: [...targets], at: at(m.index!) });
      else if (m[2] !== 'set') scan.unclassified.push(`${at(m.index!)}: ${m[1]}: { ${m[2]}: … } sin una relación de Prisma con ese nombre`);
    }
  }
  return scan;
}

function hardDeleteViolations(scan: Pick<DeleteScan, 'calls' | 'nested'>, models: ReadonlySet<string>, endpoints: Endpoints, exceptions: Exceptions): string[] {
  const out: string[] = [];
  const withEndpoint = new Set(Object.values(endpoints).map((p) => p.model as string));
  for (const { model, at } of scan.calls) {
    if (models.has(model)) out.push(`${at}: borra en duro ${model}, que tiene eliminación lógica`);
    else if (!withEndpoint.has(model) && !exceptions[model]) {
      out.push(`${at}: borra en duro ${model} sin endpoint en DELETE_ENDPOINTS ni excepción en HARD_DELETE_EXCEPTIONS`);
    }
  }
  for (const { field, op, targets, at } of scan.nested) {
    const listed = targets.filter((t) => models.has(t));
    if (listed.length > 0) out.push(`${at}: ${op} anidado en ${field}, que puede apuntar a ${listed.join(', ')} (eliminación lógica)`);
  }
  const called = new Set(scan.calls.map((c) => c.model));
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

/**
 * Dos reglas: ninguna cascada cuelga de un modelo de la lista (borraría hijos que
 * siguen vivos si alguien borrara el padre a mano), y ningún modelo de la lista es
 * hijo en cascada de un padre que se borra en duro (perdería sus filas eliminadas),
 * salvo los padres de `CASCADE_PARENT_EXCEPTIONS`.
 */
function cascadeViolations(
  models: ReadonlySet<string>,
  datamodel: CascadeDatamodel,
  parentExceptions: Readonly<Partial<Record<string, string>>> = CASCADE_PARENT_EXCEPTIONS,
): string[] {
  const out: string[] = [];
  for (const model of datamodel.models) {
    for (const f of model.fields) {
      if (f.kind !== 'object' || !f.relationFromFields?.length || f.relationOnDelete !== 'Cascade') continue;
      if (models.has(f.type)) {
        out.push(`${model.name}.${f.name}: onDelete Cascade desde ${f.type}, que tiene eliminación lógica`);
      } else if (models.has(model.name) && !parentExceptions[f.type]) {
        out.push(`${model.name}.${f.name}: ${model.name} tiene eliminación lógica y cae en cascada al borrar ${f.type}`);
      }
    }
  }
  return out;
}

/** Los padres exceptuados no se borran en el código ni tienen un DELETE. */
function cascadeExceptionViolations(
  calls: DeleteCall[],
  endpoints: Endpoints,
  parentExceptions: Readonly<Partial<Record<string, string>>> = CASCADE_PARENT_EXCEPTIONS,
): string[] {
  const out: string[] = [];
  for (const [parent, reason] of Object.entries(parentExceptions)) {
    if (!reason?.trim()) out.push(`${parent}: excepción de cascada sin justificación`);
    for (const c of calls.filter((x) => x.model === parent)) out.push(`${c.at}: borra en duro ${parent}, exceptuado de las cascadas`);
    for (const [route, p] of Object.entries(endpoints)) if (p.model === parent) out.push(`${route}: elimina ${parent}, exceptuado de las cascadas`);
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

/**
 * Único procedimiento autorizado a borrar en firme filas de tablas con eliminación lógica: la supresión a pedido del
 * titular (`ops:erase-person`, Ley 25.326 art. 16), con simulación, código de confirmación y auditoría. Sus demás
 * consultas siguen sujetas a la regla de `deletedAt`.
 */
const PHYSICAL_DELETE_OPERATIONS = ['operations/erase-person.ts'];

/** Archivos con SQL que no se puede leer como texto literal, con su justificación. */
const RAW_SQL_EXCEPTIONS: Record<string, string> = {
  'common/search/accent-insensitive.ts':
    'tabla y columnas de una lista cerrada; solo devuelve ids, y la consulta que los usa aplica la eliminación lógica',
};

/**
 * Texto de cada consulta escrita a mano: `$queryRaw`/`$executeRaw` (también
 * Unsafe con un texto literal) y `Prisma.sql`. Un Unsafe con una variable o un
 * `Prisma.raw` no se puede leer y queda en `unclassified`.
 */
function rawSql(sources: Source[], exceptions: Record<string, string> = RAW_SQL_EXCEPTIONS) {
  const queries: Array<{ at: string; sql: string }> = [];
  const unclassified: string[] = [];
  for (const { path, text } of sources) {
    for (const m of text.matchAll(/(\$(?:queryRaw|executeRaw)(?:Unsafe)?(?:<[^>]*>)?\s*\(?\s*|Prisma\.sql\s*)([`'"])/g)) {
      const start = m.index! + m[0].length;
      const end = m[2] === '`' ? templateEnd(text, start) : text.indexOf(m[2], start);
      queries.push({ at: `${path}:${lineOf(text, m.index!)}`, sql: text.slice(start, end) });
    }
    if (exceptions[path]) continue;
    for (const m of text.matchAll(/\$(?:queryRaw|executeRaw)Unsafe(?:<[^>]*>)?\s*\(\s*(?![`'"\s])|Prisma\.raw\s*\(/g)) {
      unclassified.push(`${path}:${lineOf(text, m.index!)}: SQL que no es un texto literal; justificarlo en RAW_SQL_EXCEPTIONS`);
    }
  }
  return { queries, unclassified };
}

const tableOf = (model: { name: string; dbName?: string | null }) => model.dbName ?? model.name;
const SQL_WORDS = new Set(['where', 'on', 'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'set', 'order', 'group', 'limit', 'offset', 'for', 'using', 'values', 'returning', 'union', 'having', 'natural', 'lateral']);
const TABLE_REF = /\b(FROM|JOIN|UPDATE|INTO)\s+(?:"?public"?\.)?"?([A-Za-z_]\w*)"?(?:\s+(?:AS\s+)?"?([A-Za-z_]\w*)"?)?/gi;

/**
 * Cada referencia a una tabla de la lista tiene que filtrar `deletedAt` de esa
 * tabla: calificado con su alias o su nombre, o sin calificar si es la única
 * tabla del fragmento. Un comentario `-- incluye eliminados: <motivo>` la exime.
 */
function rawSqlViolations(queries: Array<{ at: string; sql: string }>, models: ReadonlySet<string>, datamodel: typeof Prisma.dmmf.datamodel): string[] {
  const out: string[] = [];
  const tables = new Set(datamodel.models.filter((m) => models.has(m.name)).map(tableOf));
  for (const { at, sql } of queries) {
    const exempt = /--[ \t]*incluye eliminados:[ \t]*\S/.test(sql);
    const matches = [...sql.matchAll(TABLE_REF)].filter((r) => !SQL_WORDS.has(r[2].toLowerCase()));
    const refs = matches.map((r) => ({
      keyword: r[1].toUpperCase(),
      table: r[2],
      alias: r[3] && !SQL_WORDS.has(r[3].toLowerCase()) ? r[3] : undefined,
      deleting: /\bDELETE\s+$/i.test(sql.slice(0, r.index)),
    }));
    for (const ref of refs.filter((r) => tables.has(r.table))) {
      if (ref.deleting) {
        out.push(`${at}: DELETE directo sobre ${ref.table}, que tiene eliminación lógica`);
        continue;
      }
      if (exempt) continue;
      const qualifiers = [ref.table, ref.alias].filter(Boolean) as string[];
      const qualified = qualifiers.some((q) => new RegExp(`"?${q}"?\\s*\\.\\s*"?deletedAt"?`).test(sql));
      const unqualified = new RegExp(`(^|[^.\\w"])"?deletedAt"?`).test(sql.replace(/"?\w+"?\s*\.\s*"?deletedAt"?/g, ''));
      if (!qualified && !(unqualified && refs.length === 1)) {
        out.push(
          `${at}: nombra ${ref.table} sin filtrar su "deletedAt"` +
            (unqualified && refs.length > 1 ? ' (hay varias tablas: calificalo con la tabla o su alias)' : '') +
            ' ni un comentario "-- incluye eliminados: <motivo>"',
        );
      }
    }
  }
  return out;
}

// ─── Pruebas ─────────────────────────────────────────────────────

describe('CP-1575: política de borrado', () => {
  const sources = readSources(SRC);
  const datamodel = Prisma.dmmf.datamodel;
  const scan = deleteCalls(sources);
  const sql = rawSql(sources);

  describe('con la lista real', () => {
    it('1. todo @Delete de src figura en DELETE_ENDPOINTS, y nada más; ningún @Controller o @Delete queda sin reconocer', () => {
      const { routes, unrecognized } = deleteRoutes(sources);
      expect(unrecognized).toEqual([]);
      expect(routes.length).toBeGreaterThan(0);
      expect(endpointViolations(routes, DELETE_ENDPOINTS)).toEqual([]);
    });

    it('2. lo marcado soft está en SOFT_DELETE_MODELS, y los modelos de la lista solo tienen endpoints soft', () => {
      expect(treatmentViolations(DELETE_ENDPOINTS, SOFT_DELETE_MODELS)).toEqual([]);
    });

    it('3. todo borrado físico sobre un modelo de Prisma tiene endpoint o excepción justificada, y nada queda sin clasificar', () => {
      expect(scan.unclassified).toEqual([]);
      expect(hardDeleteViolations(scan, SOFT_DELETE_MODELS, DELETE_ENDPOINTS, HARD_DELETE_EXCEPTIONS)).toEqual([]);
      const unused = Object.keys(NON_PRISMA_RECEIVERS).filter(
        (r) => !sources.some((s) => new RegExp(`\\b${r}\\s*\\??\\.\\s*(delete|deleteMany)\\s*\\(`).test(s.text)),
      );
      expect(unused).toEqual([]);
    });

    it('4. ninguna cascada cuelga de un modelo de la lista ni llega a él desde un padre que se borra en duro', () => {
      expect(cascadeViolations(SOFT_DELETE_MODELS, datamodel)).toEqual([]);
      expect(cascadeExceptionViolations(scan.calls, DELETE_ENDPOINTS)).toEqual([]);
    });

    it('5. el SQL directo que nombra una tabla de la lista filtra su deletedAt o dice por qué incluye eliminados', () => {
      expect(sql.unclassified).toEqual([]);
      const violations = rawSqlViolations(sql.queries, SOFT_DELETE_MODELS, datamodel).filter(
        (v) => !PHYSICAL_DELETE_OPERATIONS.some((f) => v.startsWith(`${f}:`) && v.includes('DELETE directo')),
      );
      expect(violations).toEqual([]);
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
      const named = [
        ...Object.values(DELETE_ENDPOINTS).map((p) => p.model),
        ...Object.keys(HARD_DELETE_EXCEPTIONS),
        ...Object.keys(CASCADE_PARENT_EXCEPTIONS),
      ];
      expect(named.filter((m) => !names.has(m))).toEqual([]);
    });
  });

  // Las entradas de estos casos son sintéticas: no dependen del avance de la
  // migración, que va cambiando endpoints, borrados, cascadas y SQL reales.
  describe('cada comprobación falla cuando tiene que fallar', () => {
    it('1. detecta un @Delete sin declarar y una entrada que ya no existe', () => {
      const controller: Source = {
        path: 'modules/x/x.controller.ts',
        text: `@Controller('things')\nclass A {\n  @Delete(':id')\n  remove() {}\n  @Delete()\n  clear() {}\n}\n@Controller()\nclass B {\n  @Delete("other/:id")\n  r() {}\n}`,
      };
      const { routes, unrecognized } = deleteRoutes([controller]);
      expect(unrecognized).toEqual([]);
      expect(routes).toEqual(['DELETE /other/:id', 'DELETE /things', 'DELETE /things/:id']);
      const endpoints = { 'DELETE /things/:id': { model: 'Lead', treatment: 'internal-audited' }, 'DELETE /gone': { model: 'Lead', treatment: 'internal-audited' } } as Endpoints;
      expect(endpointViolations(routes, endpoints)).toEqual([
        'DELETE /other/:id: falta en DELETE_ENDPOINTS',
        'DELETE /things: falta en DELETE_ENDPOINTS',
        'DELETE /gone: ya no existe en los controladores',
      ]);
    });

    it('1. no deja pasar decoradores que no sabe resolver, en cualquier archivo', () => {
      const text = [
        "@Controller({ path: 'a' })",
        'class A {',
        '  @Delete(`:id`)',
        '  @Delete(ROUTE)',
        "  @Delete([':a', ':b'])",
        '  // @Delete(ROUTE) en un comentario no cuenta',
        '  /** Ni en un bloque: @Controller(x) */',
        '}',
      ].join('\n');
      const { routes, unrecognized } = deleteRoutes([
        { path: 'modules/x/helpers.ts', text },
        { path: 'modules/y/routes.ts', text: "@Delete(':id')\nremove() {}" },
        { path: 'modules/z/z.module-controller.ts', text: "@Controller('z')\nclass Z { @Delete(':id') r() {} }" },
      ]);
      expect(unrecognized).toEqual([
        'modules/x/helpers.ts:1: @Controller con un argumento que no es un texto literal',
        'modules/x/helpers.ts:3: @Delete con un argumento que no es un texto literal',
        'modules/x/helpers.ts:4: @Delete con un argumento que no es un texto literal',
        'modules/x/helpers.ts:5: @Delete con un argumento que no es un texto literal',
        'modules/y/routes.ts:1: @Delete sin un @Controller reconocido antes',
      ]);
      // Un controlador fuera de *.controller.ts también cuenta.
      expect(routes).toEqual(['DELETE /z/:id']);
    });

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
      const found = deleteCalls(
        [
          { path: 'm/media.service.ts', text: 'await this.prisma.client.propertyMedia.delete({ where })' },
          { path: 'm/follow.service.ts', text: 'await tx.followUpTask.deleteMany({ where })' },
          { path: 'm/merge.service.ts', text: 'await tx[rule.delegate].deleteMany({ where })' },
          { path: 'm/other.service.ts', text: 'await tx[name].deleteMany({})' },
        ],
        { 'm/merge.service.ts': ['PersonRoleAssignment'] },
      );
      expect(found.calls).toEqual([
        { model: 'PropertyMedia', at: 'm/media.service.ts:1' },
        { model: 'FollowUpTask', at: 'm/follow.service.ts:1' },
        { model: 'PersonRoleAssignment', at: 'm/merge.service.ts:1' },
      ]);
      expect(found.unclassified).toEqual(['m/other.service.ts:1: borrado sobre un delegado dinámico sin declarar en DYNAMIC_DELETES']);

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

    it('3. no deja pasar delegados guardados en variable, desestructurados ni por corchetes', () => {
      const text = [
        'const repo = this.prisma.client.person;',
        'await repo.delete({ where });',
        'const { deleteMany } = tx.lead;',
        "await tx.lead['deleteMany']({});",
        'await this.cache.delete(key);',
        'await getDelegate().delete({ where });',
      ].join('\n');
      expect(deleteCalls([{ path: 'a.ts', text }]).unclassified).toEqual([
        'a.ts:2: .delete( sobre "repo", que no es un delegado de Prisma ni un receptor justificado',
        'a.ts:6: .delete( sobre ")", que no es un delegado de Prisma ni un receptor justificado',
        'a.ts:3: deleteMany por acceso con corchetes o desestructurado',
        'a.ts:4: deleteMany por acceso con corchetes o desestructurado',
      ]);
    });

    it('3. detecta escrituras anidadas que borran o enlazan hacia un modelo de la lista', () => {
      const text = [
        'await tx.person.update({ where, data: { documents: { deleteMany: {} } } });',
        'await tx.contract.update({ where, data: { persons: { deleteMany: {} } } });',
        'await tx.pipeline.update({ where, data: { leads: { set: [] } } });',
        'const flags = { permisos: { delete: true } };',
      ].join('\n');
      const found = deleteCalls([{ path: 'a.ts', text }]);
      expect(found.unclassified).toEqual(['a.ts:4: permisos: { delete: … } sin una relación de Prisma con ese nombre']);
      expect(hardDeleteViolations({ calls: [], nested: found.nested }, new Set(['PersonDocument', 'Lead']), {}, {})).toEqual([
        'a.ts:1: deleteMany anidado en documents, que puede apuntar a PersonDocument (eliminación lógica)',
        'a.ts:3: set anidado en leads, que puede apuntar a Lead (eliminación lógica)',
      ]);
      expect(hardDeleteViolations({ calls: [], nested: found.nested }, new Set(), {}, {})).toEqual([]);
    });

    it('3. reconoce las formas de llamada y no confunde otros delete', () => {
      const text = [
        'await this.prisma.client.personDocument.delete({ where })',
        'await tx.lead\n  .deleteMany({})',
        'await tx.lead?.deleteMany({})',
        'this.cache.delete(key); uploadStore.delete(id); await this.legacy.delete(k);',
      ].join('\n');
      const found = deleteCalls([{ path: 'a.ts', text }]);
      expect(found.calls).toEqual([
        { model: 'PersonDocument', at: 'a.ts:1' },
        { model: 'Lead', at: 'a.ts:2' },
        { model: 'Lead', at: 'a.ts:4' },
      ]);
      expect(found.unclassified).toEqual([]);
    });

    it('3. la unión de personas declara como dinámicos los modelos que descarta por duplicado', () => {
      expect(DYNAMIC_DELETES['modules/data-quality/person-merge.service.ts'].length).toBeGreaterThan(0);
    });

    it('4. detecta una cascada desde un modelo de la lista y hacia él desde un padre que se borra en duro', () => {
      const relation = (name: string, type: string, onDelete: string): RelationFieldLike => ({
        name,
        kind: 'object',
        type,
        relationFromFields: [`${name}Id`],
        relationOnDelete: onDelete,
      });
      const schema = (onDelete: string): CascadeDatamodel => ({
        models: [
          { name: 'Child', fields: [relation('parent', 'Parent', onDelete), relation('tenant', 'Tenant', onDelete)] },
          { name: 'Parent', fields: [{ name: 'children', kind: 'object', type: 'Child', relationFromFields: [] }] },
          { name: 'Tenant', fields: [] },
        ],
      });
      expect(cascadeViolations(new Set(['Parent']), schema('Cascade'), {})).toEqual([
        'Child.parent: onDelete Cascade desde Parent, que tiene eliminación lógica',
      ]);
      expect(cascadeViolations(new Set(['Child']), schema('Cascade'), {})).toEqual([
        'Child.parent: Child tiene eliminación lógica y cae en cascada al borrar Parent',
        'Child.tenant: Child tiene eliminación lógica y cae en cascada al borrar Tenant',
      ]);
      expect(cascadeViolations(new Set(['Child']), schema('Cascade'), { Tenant: 'baja de la base', Parent: 'nunca se borra' })).toEqual([]);
      expect(cascadeViolations(new Set(['Parent', 'Child']), schema('Restrict'), {})).toEqual([]);
    });

    it('4. un padre exceptuado de las cascadas no se puede borrar', () => {
      const calls = [{ model: 'Contract', at: 'a.ts:1' }];
      const endpoints = { 'DELETE /tenant': { model: 'Tenant', treatment: 'internal-audited' } } as Endpoints;
      expect(cascadeExceptionViolations(calls, endpoints, { Contract: 'nunca', Tenant: 'baja', Lead: ' ' })).toEqual([
        'a.ts:1: borra en duro Contract, exceptuado de las cascadas',
        'DELETE /tenant: elimina Tenant, exceptuado de las cascadas',
        'Lead: excepción de cascada sin justificación',
      ]);
      // Con la lista prevista, las únicas cascadas desde padres fuera de ella vienen de Tenant y Contract.
      const planned = new Set([
        'Person', 'Property', 'Lead', 'Service', 'TicketCategory', 'ArcaIssuer', 'ArcaPuntoDeVenta', 'ArcaCertificate',
        'Pipeline', 'PipelineStage', 'ContractTemplate', 'EmailTemplate', 'ReportSchedule', 'IndexData', 'PropertyMedia',
        'PersonDocument', 'PersonBankAccount', 'PowerOfAttorney', 'PropertyOwnership', 'PropertyValuation',
        'PersonRoleAssignment', 'Liquidacion',
      ]);
      const parents = new Set(
        cascadeViolations(planned, datamodel, {})
          .filter((v) => v.includes('cae en cascada'))
          .map((v) => v.split(' ').pop()),
      );
      expect([...parents].sort()).toEqual(['Contract', 'Tenant']);
    });

    it('5. exige que deletedAt filtre la tabla de la lista, y acepta el comentario acordado', () => {
      const queries = [
        { at: 'a', sql: 'SELECT id FROM "persons" WHERE "deletedAt" IS NULL' },
        { at: 'b', sql: '-- incluye eliminados: la baja de comunicaciones vale igual\nSELECT id FROM persons' },
        { at: 'c', sql: 'SELECT p.id FROM contracts c JOIN "persons" p ON p.id = c."personId"' },
        { at: 'd', sql: 'DELETE FROM persons WHERE "deletedAt" IS NOT NULL' },
        { at: 'e', sql: 'SELECT id FROM persons_archive' },
        { at: 'f', sql: 'SELECT p.id FROM contracts c JOIN persons p ON p.id = c."personId" WHERE c."deletedAt" IS NULL' },
        { at: 'g', sql: 'SELECT p.id FROM contracts c JOIN persons p ON p.id = c."personId" WHERE p."deletedAt" IS NULL' },
        { at: 'h', sql: 'SELECT id FROM public."persons" WHERE "tenantId" = $1' },
        { at: 'i', sql: 'SELECT p.id FROM contracts c JOIN persons p ON true WHERE "deletedAt" IS NULL' },
        { at: 'j', sql: 'SELECT id FROM persons WHERE persons."deletedAt" IS NULL' },
        { at: 'k', sql: 'DELETE FROM public.persons WHERE id = $1' },
        { at: 'l', sql: '-- incluye eliminados:\nSELECT id FROM persons' },
      ];
      expect(rawSqlViolations(queries, new Set(['Person']), datamodel)).toEqual([
        'c: nombra persons sin filtrar su "deletedAt" ni un comentario "-- incluye eliminados: <motivo>"',
        'd: DELETE directo sobre persons, que tiene eliminación lógica',
        'f: nombra persons sin filtrar su "deletedAt" ni un comentario "-- incluye eliminados: <motivo>"',
        'h: nombra persons sin filtrar su "deletedAt" ni un comentario "-- incluye eliminados: <motivo>"',
        'i: nombra persons sin filtrar su "deletedAt" (hay varias tablas: calificalo con la tabla o su alias) ni un comentario "-- incluye eliminados: <motivo>"',
        'k: DELETE directo sobre persons, que tiene eliminación lógica',
        'l: nombra persons sin filtrar su "deletedAt" ni un comentario "-- incluye eliminados: <motivo>"',
      ]);
    });

    it('5. extrae el SQL de cada forma de consulta directa y no deja pasar el que no es literal', () => {
      const text =
        'await db.$queryRaw`SELECT 1`;\n' +
        'await tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT ${x ? Prisma.sql`a` : Prisma.empty} FROM t`);\n' +
        "await tx.$executeRawUnsafe('SAVEPOINT s');\n" +
        'await tx.$queryRawUnsafe(query, id);\n' +
        'const part = Prisma.raw(column);';
      const out = rawSql([{ path: 'a.ts', text }]);
      expect(out.queries.map((q) => q.sql)).toEqual(['SELECT 1', 'SELECT ${x ? Prisma.sql`a` : Prisma.empty} FROM t', 'a', 'SAVEPOINT s']);
      expect(out.unclassified).toEqual([
        'a.ts:4: SQL que no es un texto literal; justificarlo en RAW_SQL_EXCEPTIONS',
        'a.ts:5: SQL que no es un texto literal; justificarlo en RAW_SQL_EXCEPTIONS',
      ]);
      expect(rawSql([{ path: 'a.ts', text }], { 'a.ts': 'consulta armada por el importador' }).unclassified).toEqual([]);
    });
  });
});
