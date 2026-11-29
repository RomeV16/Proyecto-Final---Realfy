/**
 * Convierte un nombre en la raíz de un identificador de micrositio: minúsculas,
 * sin acentos y con los grupos de caracteres no alfanuméricos reducidos a un guion.
 */
export function slugify(value: string): string {
  const normalized = value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized.length >= 3 ? normalized.slice(0, 60) : 'inmobiliaria';
}

/** Lo mínimo del cliente de Prisma (o de una transacción) que necesita la búsqueda. */
export interface TenantSlugDb {
  tenant: { findUnique(args: any): Promise<{ id: string } | null> };
}

/**
 * Identificador único a partir de un nombre: agrega un sufijo numérico si ya está
 * tomado ("acme", "acme-2", "acme-3"...).
 */
export async function resolveUniqueSlug(db: TenantSlugDb, base: string): Promise<string> {
  const root = slugify(base);
  let candidate = root;
  let suffix = 1;
  while (await db.tenant.findUnique({ where: { slug: candidate }, select: { id: true } })) {
    suffix += 1;
    const tail = `-${suffix}`;
    candidate = `${root.slice(0, 60 - tail.length)}${tail}`;
  }
  return candidate;
}
