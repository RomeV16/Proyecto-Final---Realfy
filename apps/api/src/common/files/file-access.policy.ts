import { canReadResource, hasAnyUserRole, UserRole, type ReadPolicy } from '@realfy/shared';
import type { FileOwnerType, FilePurpose } from '../file-crypto/envelope';
import { PURPOSE_RULES } from './file-purposes';

/**
 * Quién puede abrir un archivo privado (plan de documentos, §4.1; ADR-0024). Funciones puras: reciben lo ya cargado
 * y no consultan nada, así la misma regla sirve a la descarga del personal, a la del portal y a los metadatos.
 */

export type PortalAudience = 'Inquilino' | 'Propietario';

export type StaffDenial = 'ROLE' | 'POLICY';
export type PortalDenial = 'NOT_OWNER' | 'NOT_SHARED';
export type Decision<R extends string> = { allowed: true } | { allowed: false; reason: R };

const STAFF_ROLES = new Set<string>(Object.values(UserRole));

export interface StaffReader {
  /** Roles del usuario: con varios vale la unión (ADR-0025). */
  roles: readonly string[];
  /** Política de la inmobiliaria; `null` si no se pudo cargar (falla cerrado salvo para el Admin). */
  policy: ReadPolicy | null;
}

/**
 * Personal: alguno de sus roles tiene que alcanzar el propósito (`ROLE`) y, si el propósito tiene recurso de la
 * política de lectura, la política de la inmobiliaria tiene que permitírselo a alguno (`POLICY`): las dos
 * comprobaciones son la unión de los roles, como el guard de rutas y el de la política (ADR-0025). Con Admin entre
 * sus roles lee todo por esquema.
 */
export function checkStaff(reader: StaffReader, file: { purpose: FilePurpose }): Decision<StaffDenial> {
  const rule = PURPOSE_RULES[file.purpose];
  const roles = reader.roles.filter((r) => STAFF_ROLES.has(r));
  if (!rule || roles.length === 0) return { allowed: false, reason: 'ROLE' };
  if (rule.staffRoles && !hasAnyUserRole(roles, rule.staffRoles)) return { allowed: false, reason: 'ROLE' };
  if (!rule.readResource || roles.includes(UserRole.Admin)) return { allowed: true };
  if (!reader.policy || !canReadResource(reader.policy, rule.readResource, roles)) return { allowed: false, reason: 'POLICY' };
  return { allowed: true };
}

export interface PortalPrincipal {
  personId: string;
  audience: PortalAudience;
}

/**
 * Hechos del negocio que la regla del portal necesita y que resuelve quien la llama, según el dueño del archivo: las
 * partes de un contrato, o si un reclamo le es visible a la persona y si el comentario es una nota interna.
 */
export interface PortalFacts {
  contract?: { tenants: readonly string[]; lessors: readonly string[] };
  ticket?: { visible: boolean; internalNote: boolean };
}

export interface PortalFile {
  purpose: FilePurpose;
  ownerType: FileOwnerType;
  ownerId: string;
  sharedWith: readonly PortalAudience[];
}

/**
 * Portal (inquilino hoy, propietario después): quién puede verlo según el dueño, y si está compartido con su
 * audiencia. Hacia afuera todo rechazo del portal es un 404, para no confirmar que el archivo existe.
 */
export function checkPortal(principal: PortalPrincipal, file: PortalFile, facts: PortalFacts): Decision<PortalDenial> {
  const rule = PURPOSE_RULES[file.purpose];
  const shared = (): Decision<PortalDenial> =>
    file.sharedWith.includes(principal.audience) ? { allowed: true } : { allowed: false, reason: 'NOT_SHARED' };
  switch (rule?.portal) {
    case 'owner-shared':
      return file.ownerType === 'Person' && file.ownerId === principal.personId ? shared() : { allowed: false, reason: 'NOT_OWNER' };
    case 'contract-shared': {
      const side = principal.audience === 'Inquilino' ? facts.contract?.tenants : facts.contract?.lessors;
      return side?.includes(principal.personId) ? shared() : { allowed: false, reason: 'NOT_OWNER' };
    }
    case 'ticket':
      return principal.audience === 'Inquilino' && facts.ticket?.visible === true && facts.ticket.internalNote === false
        ? { allowed: true }
        : { allowed: false, reason: 'NOT_OWNER' };
    default:
      return { allowed: false, reason: 'NOT_OWNER' };
  }
}
