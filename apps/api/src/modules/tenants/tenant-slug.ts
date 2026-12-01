import { ConflictException } from '@nestjs/common';
import { randomInt } from 'crypto';

/**
 * Convierte un nombre en la raíz de un identificador de micrositio: minúsculas,
 * sin acentos y con los grupos de caracteres no alfanuméricos reducidos a un guion.
 */
export function slugify(value: string): string {
  const normalized = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized.length >= 3 ? normalized.slice(0, 60) : 'inmobiliaria';
}

/** Alfabeto sin caracteres ambiguos (sin 0/o, 1/l/i): se lee y se dicta sin confusión. */
const SUFFIX_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const SUFFIX_LENGTH = 5;

/** Sufijo aleatorio corto para que un identificador nuevo no se pueda adivinar. */
export function randomSlugSuffix(length: number = SUFFIX_LENGTH): string {
  let out = '';
  for (let i = 0; i < length; i++) out += SUFFIX_ALPHABET[randomInt(SUFFIX_ALPHABET.length)];
  return out;
}

/** Identificador inicial de una inmobiliaria recién registrada: raíz del nombre más un sufijo aleatorio. */
export function registrationSlug(base: string): string {
  const suffix = randomSlugSuffix();
  return `${slugify(base).slice(0, 60 - suffix.length - 1)}-${suffix}`.replace(/^-+/, '');
}

/** Lo mínimo del cliente de Prisma (o de una transacción) que necesita el historial de identificadores. */
interface SlugDb {
  tenantSlug: {
    createMany(args: { data: { tenantId: string; slug: string }[]; skipDuplicates: boolean }): Promise<{ count: number }>;
    findUnique(args: { where: { slug: string }; select: { tenantId: true } }): Promise<{ tenantId: string } | null>;
  };
}

/**
 * Reclama un identificador para una inmobiliaria en el historial. Uno que alguna vez usó otra inmobiliaria no se
 * asigna nunca (409 `SLUG_ALREADY_TAKEN`), aunque hoy no lo use nadie; la dueña original sí puede volver a uno
 * suyo. La inserción ignora el duplicado en lugar de fallar, así que no aborta la transacción y ante una carrera
 * gana la primera: la segunda encuentra la fila de otra dueña. Devuelve `false` si es de otra inmobiliaria.
 */
export async function claimSlug(db: SlugDb, tenantId: string, slug: string): Promise<boolean> {
  await db.tenantSlug.createMany({ data: [{ tenantId, slug }], skipDuplicates: true });
  const owner = await db.tenantSlug.findUnique({ where: { slug }, select: { tenantId: true } });
  return owner?.tenantId === tenantId;
}

/** Como `claimSlug`, pero responde 409 si el identificador es de otra inmobiliaria. */
export async function claimSlugOrConflict(db: SlugDb, tenantId: string, slug: string): Promise<void> {
  if (!(await claimSlug(db, tenantId, slug))) throw slugTaken(slug);
}

export function slugTaken(slug: string): ConflictException {
  return new ConflictException({
    error: 'SLUG_ALREADY_TAKEN', params: { slug },
    message: `Slug "${slug}" is already in use`,
  });
}

/** `true` si el error es la violación de unicidad del identificador (P2002 sobre `slug`). */
export function isSlugUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; meta?: { target?: unknown } } | null;
  if (e?.code !== 'P2002') return false;
  const target = e.meta?.target;
  return Array.isArray(target) ? target.includes('slug') : typeof target === 'string' && target.includes('slug');
}

/** Lo mínimo del cliente para resolver un identificador (actual o anterior) a su inmobiliaria. */
interface SlugLookupDb {
  tenant: { findFirst(args: any): Promise<any> };
  tenantSlug: { findUnique(args: any): Promise<{ tenantId: string } | null> };
}

/**
 * La inmobiliaria a la que pertenece un identificador: la que lo usa hoy o, si lo cambió, la que lo usó antes.
 * Así los enlaces, el correo entrante y los dominios propios no quedan huérfanos. Devuelve `null` si nadie lo usó.
 */
export async function findTenantBySlug<S extends Record<string, boolean>>(
  db: SlugLookupDb,
  slug: string,
  select: S,
): Promise<({ [K in keyof S]: any } & { id?: string }) | null> {
  const current = await db.tenant.findFirst({ where: { slug }, select });
  if (current) return current;
  const old = await db.tenantSlug.findUnique({ where: { slug }, select: { tenantId: true } });
  if (!old) return null;
  return db.tenant.findFirst({ where: { id: old.tenantId }, select });
}

/** Identificadores anteriores que una inmobiliaria puede acumular (sin contar el vigente). */
export const MAX_SLUG_HISTORY = 5;
/** Un cambio de identificador cada 24 horas. */
export const SLUG_CHANGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Nombres que ninguna inmobiliaria puede pedir: son de la plataforma (la aplicación, la API, los sitios, el correo)
 * o se prestan a confundirse con ellos. No incluye variantes parecidas como `rn`/`m`.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'www', 'app', 'api', 'demo', 'admin', 'administrador', 'sitios', 'sitio', 'soporte', 'support', 'realfy',
  'piloto', 'staging', 'test', 'prueba', 'mail', 'correo', 'email', 'boletas', 'consultas', 'notificaciones',
  'noreply', 'no-reply', 'status', 'estado', 'docs', 'ayuda', 'help', 'blog', 'portal', 'auth', 'login',
  'registro', 'register', 'static', 'assets', 'cdn', 'ftp', 'smtp', 'root', 'ventas', 'contacto', 'nosotros',
  'producto', 'casos',
]);

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.trim().toLowerCase());
}
