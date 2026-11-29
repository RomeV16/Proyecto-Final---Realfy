import { resolveUniqueSlug, slugify } from './tenant-slug';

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
});

describe('resolveUniqueSlug', () => {
  const dbWith = (taken: string[]) => ({
    tenant: { findUnique: jest.fn(async ({ where }: any) => (taken.includes(where.slug) ? { id: where.slug } : null)) },
  });

  it('CP-2170 — devuelve la raíz si está libre y agrega un sufijo numérico si ya la usa otra inmobiliaria', async () => {
    expect(await resolveUniqueSlug(dbWith([]), 'Acme')).toBe('acme');
    expect(await resolveUniqueSlug(dbWith(['acme']), 'Acme')).toBe('acme-2');
    expect(await resolveUniqueSlug(dbWith(['acme', 'acme-2', 'acme-3']), 'Acme')).toBe('acme-4');
  });

  it('con el sufijo sigue entrando en los 60 caracteres', async () => {
    const root = 'x'.repeat(60);
    const slug = await resolveUniqueSlug(dbWith([root]), root);
    expect(slug).toHaveLength(60);
    expect(slug.endsWith('-2')).toBe(true);
  });
});
