import { z } from 'zod';
import { UserRole } from '../enums';

/**
 * Recursos sensibles cuya lectura puede restringirse por rol. La política es
 * por inmobiliaria; sin configurar rige el valor por defecto de cada recurso
 * ({@link DEFAULT_READ_POLICY}).
 *
 * `persons.files`: abrir los archivos de los documentos de una persona (imagen
 * del DNI, recibos de sueldo, garantías) y ver su nombre original (ADR-0024).
 */
export const READ_RESOURCES = [
  'persons.bankAccounts',
  'persons.document',
  'persons.files',
  'contracts.commission',
  'renditions',
  'reports.financial',
  'invoices',
  'audit',
] as const;

export type ReadResource = (typeof READ_RESOURCES)[number];

export type ReadPolicy = Record<ReadResource, UserRole[]>;

const ALL_ROLES = Object.values(UserRole) as UserRole[];

/**
 * Valor por defecto POR RECURSO: el que rige sin política guardada y el que
 * completa un recurso que falta en una política guardada antes de que ese
 * recurso existiera. Todos los roles leen todo, salvo el DNI y el CUIT de las
 * personas y los archivos de sus documentos (solo el Admin y el Gerente) y sus
 * cuentas bancarias (además, Liquidaciones), por decisión del responsable de producto. Una política ya guardada se
 * respeta tal cual: el cambio de valor por defecto no la toca.
 */
const DEFAULT_ROLES: Partial<Record<ReadResource, readonly UserRole[]>> = {
  'persons.bankAccounts': [UserRole.Admin, UserRole.Gerente, UserRole.Liquidaciones],
  'persons.document': [UserRole.Admin, UserRole.Gerente],
  'persons.files': [UserRole.Admin, UserRole.Gerente],
};

export const DEFAULT_READ_POLICY: ReadPolicy = Object.fromEntries(
  READ_RESOURCES.map((r) => [r, [...(DEFAULT_ROLES[r] ?? ALL_ROLES)]]),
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

/**
 * Si quien tiene los roles dados puede leer el recurso. Con varios roles vale la unión: alcanza con que uno esté en la
 * política (la política es una lista de permitidos, sin reglas que nieguen). Un rol suelto cuenta como lista de uno.
 */
export function canReadResource(
  policy: ReadPolicy,
  resource: ReadResource,
  roles: readonly (UserRole | string)[] | UserRole | string | null | undefined,
): boolean {
  if (!roles) return false;
  const list: readonly string[] = typeof roles === 'string' ? [roles] : roles;
  const allowed = policy[resource] as string[];
  return list.some((role) => allowed.includes(role));
}
