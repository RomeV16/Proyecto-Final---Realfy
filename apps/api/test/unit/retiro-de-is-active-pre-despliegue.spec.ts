import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const API_ROOT = join(__dirname, '../..');
const MIGRATIONS = join(API_ROOT, 'prisma/migrations');
const folder = readdirSync(MIGRATIONS).find((d) => d.endsWith('_retira_is_active_de_personas_propiedades_interesados_y_emisores'))!;
const migration = readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
const preDeploy = readFileSync(join(API_ROOT, 'prisma/pre-deploy/retiro-is-active.sql'), 'utf8');

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
const withoutComments = (text: string): string => text.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');

describe('consulta previa al despliegue del retiro de isActive', () => {
  it('CP-4887 — cada control de la guarda de la migración está, con el mismo texto, en la consulta de solo lectura', () => {
    const controls = [...migration.matchAll(/SELECT count\(\*\) INTO \w+\s+(FROM[\s\S]*?);/g)].map((m) => squash(m[1]));
    expect(controls).toHaveLength(5);
    const query = squash(withoutComments(preDeploy));
    for (const control of controls) expect(query).toContain(control);
  });

  it('CP-4887 — la consulta previa solo lee: no escribe ni cambia el esquema', () => {
    const query = withoutComments(preDeploy);
    expect(query.trim().startsWith('SELECT')).toBe(true);
    expect(query).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT)\b/i);
  });
});

describe('SQL compensatorio del retiro de isActive', () => {
  it('CP-4888 — el SQL que prueba el ensayo es el que está en la guía de despliegue y nombra la migración que revierte', () => {
    const compensation = readFileSync(join(API_ROOT, 'prisma/compensacion/retiro-is-active.sql'), 'utf8').trim();
    const guide = readFileSync(join(API_ROOT, '../../docs/despliegue.md'), 'utf8');
    expect(guide).toContain(compensation);
    expect(compensation).toContain(folder);
  });
});
