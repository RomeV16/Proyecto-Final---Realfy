import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CP-3538: la web decide qué muestra con todos los roles del usuario, no con el principal.
 *
 * `user.role` sigue llegando (es el rol principal, para mostrar), pero decidir con él dejaría sin una pantalla o un
 * botón a quien la tiene por otro de sus roles. Los permisos se piden con `can(roles, …)`, `useCan` o
 * `userRoles(user)`. La lista de excepciones está vacía a propósito.
 */
const SRC = join(__dirname, '..');

const FORBIDDEN: Array<{ pattern: RegExp; what: string }> = [
  { pattern: /\buser\??\.role\b/g, what: 'rol principal de la sesión' },
  {
    pattern: /\b(?:can|canOpenRoute|visibleNavItems|visibleNavSections|useVisibleNavSections)\(\s*[\w?.]*\.role\b/g,
    what: 'permiso decidido con un solo rol',
  },
];

const EXCEPTIONS: Record<string, string> = {};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

export function findSingleRoleDecisions(file: string, text: string): string[] {
  const hits: string[] = [];
  for (const { pattern, what } of FORBIDDEN) {
    for (const m of text.matchAll(pattern)) {
      hits.push(`${file}:${text.slice(0, m.index).split('\n').length} (${what})`);
    }
  }
  return hits;
}

describe('Roles del equipo en la web (CP-3538)', () => {
  it('CP-3538 — ningún archivo de la web decide con el rol principal', () => {
    const hits = sources(SRC).flatMap((f) => findSingleRoleDecisions(relative(SRC, f), readFileSync(f, 'utf8')));
    expect(hits.filter((h) => !(h.replace(/ \(.*\)$/, '') in EXCEPTIONS))).toEqual([]);
  });

  it('CP-3538 — la búsqueda encuentra cada forma y deja pasar la lista de roles', () => {
    const sample = [
      'const role = useOptionalAuth()?.user?.role;',
      "if (can(u.role, 'leads.assignable')) {}",
      'const sections = useVisibleNavSections(data.role);',
      "if (can(user?.roles, 'leads.assignable')) {}",
      'const roles = userRoles(user);',
    ].join('\n');
    expect(findSingleRoleDecisions('x.tsx', sample)).toEqual([
      'x.tsx:1 (rol principal de la sesión)',
      'x.tsx:2 (permiso decidido con un solo rol)',
      'x.tsx:3 (permiso decidido con un solo rol)',
    ]);
  });
});
