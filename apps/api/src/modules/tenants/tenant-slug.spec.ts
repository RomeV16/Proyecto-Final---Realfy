import { ConflictException } from '@nestjs/common';
import {
  claimSlug,
  claimSlugOrConflict,
  findTenantBySlug,
  isSlugUniqueViolation,
  randomSlugSuffix,
  registrationSlug,
  slugify,
} from './tenant-slug';

describe('slugify', () => {
  it('pasa a minúsculas, saca los acentos y reduce todo lo que no es alfanumérico a un guion', () => {
    expect(slugify("María José's Organización")).toBe('maria-jose-s-organizacion');
    expect(slugify('  Inmobiliaria   Del Sur!  ')).toBe('inmobiliaria-del-sur');
  });

  it('un nombre demasiado corto o sin letras usa una raíz neutra, y la raíz no pasa de 60 caracteres', () => {
    expect(slugify('A')).toBe('inmobiliaria');
    expect(slugify('***')).toBe('inmobiliaria');
    expect(slugify('x'.repeat(100))).toHaveLength(60);
  });

  it('el archivo no lleva caracteres invisibles: los acentos se quitan con escapes', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const source = require('fs').readFileSync(require('path').join(__dirname, 'tenant-slug.ts'), 'utf8') as string;
    expect(source).toContain('\\u0300-\\u036f');
    expect(new RegExp('[\\u0300-\\u036f]').test(source)).toBe(false);
  });
});

describe('identificador de registro', () => {
  it('CP-2170 — lleva un sufijo aleatorio de un alfabeto sin ambigüedades y respeta el formato y el largo', () => {
    const suffixes = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const slug = registrationSlug('Mi inmobiliaria');
      expect(slug).toMatch(/^mi-inmobiliaria-[a-hjkmnp-z2-9]{5}$/);
      expect(slug.length).toBeLessThanOrEqual(60);
      suffixes.add(slug.slice(-5));
    }
    // No es una secuencia adivinable: 50 identificadores casi nunca repiten sufijo.
    expect(suffixes.size).toBeGreaterThan(40);
    expect(randomSlugSuffix(6)).toHaveLength(6);
    expect(registrationSlug('x'.repeat(100)).length).toBeLessThanOrEqual(60);
  });
});

describe('historial de identificadores', () => {
  /** Historial en memoria con la misma restricción de unicidad por identificador. */
  function memoryDb(rows: { tenantId: string; slug: string }[] = []) {
    return {
      rows,
      tenantSlug: {
        createMany: jest.fn(async ({ data }: any) => {
          let count = 0;
          for (const d of data) {
            if (!rows.some((r) => r.slug === d.slug)) {
              rows.push({ ...d });
              count++;
            }
          }
          return { count };
        }),
        findUnique: jest.fn(async ({ where }: any) => rows.find((r) => r.slug === where.slug) ?? null),
      },
    };
  }

  it('CP-2224 — un identificador libre se reclama; uno de otra inmobiliaria no, aunque hoy nadie lo use', async () => {
    const db = memoryDb([{ tenantId: 'A', slug: 'viejo' }]);
    await expect(claimSlug(db, 'B', 'nuevo')).resolves.toBe(true);
    await expect(claimSlug(db, 'B', 'viejo')).resolves.toBe(false);
    await expect(claimSlugOrConflict(db, 'B', 'viejo')).rejects.toMatchObject({
      response: { error: 'SLUG_ALREADY_TAKEN' },
    });
    await expect(claimSlugOrConflict(db, 'B', 'viejo')).rejects.toBeInstanceOf(ConflictException);
  });

  it('la dueña original puede volver a un identificador suyo, y reclamarlo dos veces no duplica', async () => {
    const db = memoryDb([{ tenantId: 'A', slug: 'viejo' }]);
    await expect(claimSlug(db, 'A', 'viejo')).resolves.toBe(true);
    expect(db.rows.filter((r) => r.slug === 'viejo')).toHaveLength(1);
  });

  it('ante una carrera gana la primera: la segunda encuentra la fila de la otra', async () => {
    const db = memoryDb();
    const [a, b] = await Promise.all([claimSlug(db, 'A', 'carrera'), claimSlug(db, 'B', 'carrera')]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it('reconoce la violación de unicidad sobre el identificador y no otras', () => {
    expect(isSlugUniqueViolation({ code: 'P2002', meta: { target: ['slug'] } })).toBe(true);
    expect(isSlugUniqueViolation({ code: 'P2002', meta: { target: 'tenant_slugs_slug_key' } })).toBe(true);
    expect(isSlugUniqueViolation({ code: 'P2002', meta: { target: ['email', 'tenantId'] } })).toBe(false);
    expect(isSlugUniqueViolation({ code: 'P2025' })).toBe(false);
    expect(isSlugUniqueViolation(null)).toBe(false);
  });

  it('CP-2225 — un identificador anterior resuelve a la inmobiliaria que lo usó; uno desconocido, a nadie', async () => {
    const tenants: Record<string, any> = { A: { id: 'A', slug: 'actual', isActive: true } };
    const db = {
      tenant: {
        findFirst: jest.fn(async ({ where }: any) =>
          Object.values(tenants).find((t) => (where.slug ? t.slug === where.slug : t.id === where.id)) ?? null,
        ),
      },
      tenantSlug: { findUnique: jest.fn(async ({ where }: any) => (where.slug === 'anterior' ? { tenantId: 'A' } : null)) },
    };
    expect(await findTenantBySlug(db, 'actual', { id: true })).toMatchObject({ id: 'A' });
    expect(await findTenantBySlug(db, 'anterior', { id: true, slug: true })).toMatchObject({ id: 'A', slug: 'actual' });
    expect(await findTenantBySlug(db, 'nunca-existio', { id: true })).toBeNull();
  });
});
