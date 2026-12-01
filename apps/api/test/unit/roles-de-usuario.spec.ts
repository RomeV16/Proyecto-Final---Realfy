import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CP-3525: la API lee los permisos de un usuario del equipo solo de su lista de roles.
 *
 * Con roles múltiples, cualquier lectura del rol único (`getUserRole()`, `user.role`, una consulta de usuarios por
 * `role: { in: [...] }` o `role: UserRole.X`) decidiría con uno solo de los roles del usuario: le negaría lo que otro
 * de sus roles permite, o asignaría trabajo sin mirar todos. La lista de excepciones está vacía a propósito: un
 * uso nuevo hace fallar esta prueba hasta que pase a `roles` (`getUserRoles()`, `hasAnyRole()`, `roles: { hasSome }`).
 *
 * Los roles de persona y de parte de un contrato (`PersonRole`, `SalesPartyRole`) no son del equipo y no se miran.
 */
const SRC = join(__dirname, '..', '..', 'src');

const FORBIDDEN: Array<{ pattern: RegExp; what: string }> = [
  { pattern: /\b(?:get|set)UserRole\s*\(/g, what: 'rol único del contexto' },
  { pattern: /\b(?:user|assignee|current|invitation|admin)\??\.role\b/g, what: 'rol único de un usuario' },
  { pattern: /\brole:\s*\{\s*in:\s*\[\s*\.\.\.(?:[A-Z_]+_ROLES|ADMIN_ONLY|ALL_STAFF)\s*\]/g, what: 'consulta de usuarios por un grupo de roles' },
  { pattern: /\brole:\s*UserRole\./g, what: 'consulta o escritura con un rol único' },
];

/** Archivo:línea → motivo. Vacía: ver arriba. */
const EXCEPTIONS: Record<string, string> = {};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

/** Usos de los patrones prohibidos, como `archivo:línea (qué)`. */
export function findSingleRoleReads(file: string, text: string): string[] {
  const hits: string[] = [];
  for (const { pattern, what } of FORBIDDEN) {
    for (const m of text.matchAll(pattern)) {
      const line = text.slice(0, m.index).split('\n').length;
      hits.push(`${file}:${line} (${what})`);
    }
  }
  return hits;
}

describe('Roles del equipo: nadie lee el rol único (CP-3525)', () => {
  it('CP-3525 — ningún archivo de la API lee `role` de un usuario del equipo', () => {
    const hits = sources(SRC).flatMap((f) => findSingleRoleReads(relative(SRC, f), readFileSync(f, 'utf8')));
    const unexpected = hits.filter((h) => !(h.replace(/ \(.*\)$/, '') in EXCEPTIONS));
    expect(unexpected).toEqual([]);
  });

  it('CP-3525 — la búsqueda encuentra cada forma prohibida y no confunde los roles de persona', () => {
    const sample = [
      "const r = this.tenantContext.getUserRole();",
      "if (user.role === 'Admin') {}",
      "if (assignee?.role) {}",
      "where: { role: { in: [...SALES_ROLES] } }",
      "data: { role: UserRole.Admin }",
      "where: { roles: { some: { role: { in: filters.role } } } }",
      "select: { role: true, person: true }",
      "if (this.tenantContext.hasAnyRole([UserRole.Admin])) {}",
    ].join('\n');
    expect(findSingleRoleReads('x.ts', sample)).toEqual([
      'x.ts:1 (rol único del contexto)',
      'x.ts:2 (rol único de un usuario)',
      'x.ts:3 (rol único de un usuario)',
      'x.ts:4 (consulta de usuarios por un grupo de roles)',
      'x.ts:5 (consulta o escritura con un rol único)',
    ]);
  });
});
