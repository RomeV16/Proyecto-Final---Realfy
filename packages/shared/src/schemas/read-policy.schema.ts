import { z } from 'zod';
import { UserRole } from '../enums';

/**
 * Recursos sensibles cuya lectura puede restringirse por rol. La política es
 * por inmobiliaria; sin configurar, todos los roles de personal leen todo.
 */
export const READ_RESOURCES = [
  'persons.bankAccounts',
  'persons.document',
  'contracts.commission',
  'renditions',
  'reports.financial',
  'invoices',
  'audit',
] as const;

export type ReadResource = (typeof READ_RESOURCES)[number];

export type ReadPolicy = Record<ReadResource, UserRole[]>;

const ALL_ROLES = Object.values(UserRole) as UserRole[];

export const DEFAULT_READ_POLICY: ReadPolicy = Object.fromEntries(
  READ_RESOURCES.map((r) => [r, [...ALL_ROLES]]),
) as ReadPolicy;

const RolesSchema = z.array(z.nativeEnum(UserRole));

/**
 * Política completa: cada recurso lista los roles que pueden leerlo. El rol
 * Admin siempre debe estar incluido, para que la inmobiliaria no pueda
 * quedarse sin acceso a su propia información.
 */
export const ReadPolicySchema = z
  .object(
    Object.fromEntries(READ_RESOURCES.map((r) => [r, RolesSchema])) as Record<
      ReadResource,
      typeof RolesSchema
    >,
  )
  .strict()
  .superRefine((policy, ctx) => {
    for (const resource of READ_RESOURCES) {
      if (!policy[resource].includes(UserRole.Admin)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [resource],
          message: 'El rol Admin siempre debe poder leer',
        });
      }
    }
  });

const STAFF_ROLES = new Set<string>(ALL_ROLES);

/**
 * Resuelve el valor guardado (null/indefinido = política por defecto), de forma tolerante para que un cambio de
 * los recursos no deje sin servicio a las inmobiliarias con una política guardada:
 * - un recurso que falta (uno nuevo de `READ_RESOURCES`) rige con su valor por defecto;
 * - una clave que ya no es un recurso se ignora, y un rol que ya no existe también;
 * - el Admin siempre lee (lo exige el esquema al guardar).
 * Solo lanza con una forma imposible (lo guardado no es un objeto, o un recurso no es una lista de textos): quien lo
 * llama decide fallar cerrado. Al GUARDAR, la política se valida completa y estricta con {@link ReadPolicySchema}.
 */
export function resolveReadPolicy(stored: unknown): ReadPolicy {
  if (stored === null || stored === undefined) return DEFAULT_READ_POLICY;
  if (typeof stored !== 'object' || Array.isArray(stored)) {
    throw new Error('La política de lectura guardada no es un objeto');
  }
  const saved = stored as Record<string, unknown>;
  return Object.fromEntries(
    READ_RESOURCES.map((resource) => {
      const value = saved[resource];
      if (value === undefined) return [resource, [...DEFAULT_READ_POLICY[resource]]];
      if (!Array.isArray(value) || value.some((role) => typeof role !== 'string')) {
        throw new Error(`La política de lectura guardada tiene una forma imposible en ${resource}`);
      }
      const roles = [...new Set((value as string[]).filter((role) => STAFF_ROLES.has(role)))] as UserRole[];
      return [resource, roles.includes(UserRole.Admin) ? roles : [UserRole.Admin, ...roles]];
    }),
  ) as ReadPolicy;
}

export function canReadResource(
  policy: ReadPolicy,
  resource: ReadResource,
  role: UserRole | string | null | undefined,
): boolean {
  if (!role) return false;
  return (policy[resource] as string[]).includes(role);
}
