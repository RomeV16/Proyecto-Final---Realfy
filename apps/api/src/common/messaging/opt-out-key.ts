import { MessageChannel, normalizeAddress } from '@realfy/shared';
import { bidx } from '../pii/blind-index';
import { piiKeyRegistry } from '../pii/pii-key-registry';

/**
 * La baja de comunicaciones de una persona suprimida (Ley 25.326, art. 16) se conserva sin guardar su dirección: la dirección
 * normalizada se reemplaza por un HMAC con la clave de índice ciego de la inmobiliaria (la misma de `*Bidx`, dominio
 * `optout`). Nadie la recupera de una copia de la base sin la clave, y quien vuelve a dar esa dirección sigue de baja.
 * El texto guardado es `hmac:<versión de la clave>:<hexadecimal>`.
 */
export const OPT_OUT_HASH_PREFIX = 'hmac:';

/** Versión de la clave de índice de la inmobiliaria. */
export async function tenantIndexVersion(db: any, tenantId: string): Promise<number> {
  const rows: { v: number }[] = await db.$queryRaw`SELECT "piiIndexKeyVersion"::int AS v FROM tenants WHERE id = ${tenantId}`;
  return rows[0]?.v ?? 1;
}

/** Si hay clave para calcular el HMAC (con el registro vacío no se puede guardar ni comprobar una baja así). */
export function optOutKeyReady(): boolean {
  return piiKeyRegistry.ready;
}

/** El HMAC de una dirección ya normalizada, o `null` si no hay clave. */
export function optOutAddressHash(tenantId: string, version: number, channel: MessageChannel, normalized: string): string | null {
  if (!piiKeyRegistry.ready) return null;
  try {
    return `${OPT_OUT_HASH_PREFIX}${version}:${bidx(piiKeyRegistry, tenantId, version, 'optout', `${channel}:${normalized}`)}`;
  } catch {
    return null;
  }
}

/** Las formas con que puede estar guardada una dirección en la baja: en claro (filas existentes) y el HMAC. */
export async function consentAddressForms(
  db: any,
  tenantId: string | null,
  channel: MessageChannel,
  address: string,
): Promise<string[]> {
  const forms = [address];
  const normalized = normalizeAddress(channel, address);
  if (normalized && normalized !== address) forms.push(normalized);
  if (tenantId && normalized && piiKeyRegistry.ready) {
    const hashed = optOutAddressHash(tenantId, await tenantIndexVersion(db, tenantId), channel, normalized);
    if (hashed) forms.push(hashed);
  }
  return forms;
}
