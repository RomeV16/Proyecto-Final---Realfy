import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { ROUTE_ENTITY, UNMAPPED_ROUTE_ROOTS } from './audit-entity';

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return path.endsWith('.controller.ts') ? [path] : [];
  });
}

/** Primer segmento de cada ruta que modifica datos, por archivo de controlador. */
function mutatingRoots(): Map<string, Set<string>> {
  const roots = new Map<string, Set<string>>();
  for (const file of controllerFiles(join(__dirname, '..', '..'))) {
    const text = readFileSync(file, 'utf8');
    for (const part of text.split('@Controller(').slice(1)) {
      const prefix = /^\s*(?:'([^']*)')?\s*\)/.exec(part)?.[1] ?? '';
      for (const m of part.matchAll(/@(?:Post|Put|Patch|Delete)\(\s*(?:'([^']*)')?\s*\)/g)) {
        const root = `${prefix}/${m[1] ?? ''}`.replace(/^\/+/, '').split('/')[0];
        if (!root) continue;
        if (!roots.has(root)) roots.set(root, new Set());
        roots.get(root)!.add(file.slice(file.indexOf('/src/') + 1));
      }
    }
  }
  return roots;
}

describe('cobertura del mapa de entidades de la auditoría', () => {
  it('CP-1628 — todo controlador que modifica datos tiene entrada en el mapa o una exclusión justificada', () => {
    const roots = mutatingRoots();
    expect(roots.size).toBeGreaterThan(30);
    const missing = [...roots.keys()].filter((root) => !(root in ROUTE_ENTITY) && !(root in UNMAPPED_ROUTE_ROOTS));
    expect(missing).toEqual([]);
  });

  it('CP-1628 — el mapa y las exclusiones no se pisan, no sobran entradas y toda exclusión tiene su razón', () => {
    const roots = [...mutatingRoots().keys()];
    for (const root of Object.keys(UNMAPPED_ROUTE_ROOTS)) {
      expect(root in ROUTE_ENTITY).toBe(false);
      expect(UNMAPPED_ROUTE_ROOTS[root].length).toBeGreaterThan(10);
      expect(roots).toContain(root);
    }
    const readOnlyOrOther = Object.keys(ROUTE_ENTITY).filter((root) => !roots.includes(root));
    // Entradas de rutas que sólo leen hoy: se admiten, pero que sean pocas (el mapa no es un depósito).
    expect(readOnlyOrOther.length).toBeLessThan(12);
  });
});
