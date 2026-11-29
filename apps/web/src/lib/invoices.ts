import { apiClient } from '@/lib/api-client';

/** Día de hoy en el calendario local del navegador (`AAAA-MM-DD`), no el de UTC. */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Suma `days` días a una fecha `AAAA-MM-DD` sin pasar por la zona horaria. */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** Primer y último día del mes de una fecha `AAAA-MM-DD`. */
export function monthBounds(iso: string): { first: string; last: string } {
  const [y, m] = iso.split('-').map(Number);
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { first, last };
}

/** Un ítem de un catálogo de ARCA (condición frente al IVA, alícuota, tipo de comprobante). */
export interface CatalogItem {
  id: number;
  desc: string;
}

export type CatalogType = 'condicionIvaReceptor' | 'tiposIva' | 'tiposCbte' | 'tiposDoc';

/**
 * La API entrega el catálogo como `{ type, issuerId, data: [{ Id, Desc }] }` con las claves de ARCA. Se normaliza a
 * `{ id, desc }`; lo que no tiene código o descripción se descarta.
 */
export function normalizeCatalog(response: unknown): CatalogItem[] {
  const raw = Array.isArray(response)
    ? response
    : response && typeof response === 'object' && Array.isArray((response as { data?: unknown }).data)
      ? ((response as { data: unknown[] }).data)
      : [];
  const items: CatalogItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const id = Number(e.Id ?? e.id);
    const desc = String(e.Desc ?? e.desc ?? '').trim();
    if (Number.isInteger(id) && desc) items.push({ id, desc });
  }
  return items;
}

/** Catálogo de ARCA; si no se puede leer (sin certificado, ARCA caído), queda vacío y la pantalla usa su lista fija. */
export async function loadCatalog(type: CatalogType): Promise<CatalogItem[]> {
  try {
    return normalizeCatalog(await apiClient<unknown>(`/invoices/param-cache/${type}`));
  } catch {
    return [];
  }
}

/** Ambiente de facturación que informa la API: nada del certificado, solo si es simulado y de qué tipo es. */
export interface BillingEnvironmentDTO {
  simulated: boolean;
  hasCertificate: boolean;
  isProduction: boolean | null;
  /** `false`: la clave privada guardada no se puede leer y hay que volver a subir el certificado; `null` sin certificado. */
  keyReadable?: boolean | null;
}

export async function loadBillingEnvironment(): Promise<BillingEnvironmentDTO | null> {
  try {
    return await apiClient<BillingEnvironmentDTO>('/invoices/environment');
  } catch {
    return null;
  }
}
