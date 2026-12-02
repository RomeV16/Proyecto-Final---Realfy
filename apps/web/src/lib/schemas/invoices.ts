/**
 * Shapes of the invoice and fiscal-settings payloads returned by the API,
 * consumed by the invoice wizard and fiscal settings components.
 */

// ─── API DTO shapes (what the API returns) ───────────────

export interface ArcaCertificateDTO {
  id: string;
  commonName: string;
  notBefore: string; // ISO datetime
  notAfter: string;  // ISO datetime
  isProduction: boolean;
  isActive: boolean;
  daysUntilExpiry?: number;
  createdAt: string;
  /** `false`: la clave privada guardada no se puede leer y hay que volver a subir el certificado. */
  keyReadable?: boolean;
}

/** Un libro IVA Ventas generado (`GET /invoices/libro-iva`). */
export interface LibroIvaDTO {
  id: string;
  period: string;
  issuerId: string | null;
  issuerName: string | null;
  issuerCuit: string | null;
  environment: 'simulado' | 'homologacion' | 'produccion';
  version: number;
  rowCount: number;
  generatedAt: string;
  /** Fecha en que se marcó como presentado; el proceso automático ya no lo regenera. */
  presentedAt: string | null;
  fileName: string;
  /** Archivo cifrado del libro; `null` en un libro anterior al almacén. Se baja por la ruta de descarga del libro. */
  fileId?: string | null;
  /** Libro anterior al cambio de emisores y ambientes: no se toma por un libro de producción. */
  legacy?: boolean;
}

export interface ArcaIssuerDTO {
  id: string;
  cuit: string;
  businessName: string;
  fiscalCondition: string;
  ingresosBrutos?: string;
  activityStartDate?: string;
  businessAddress?: string;
  delegationStatus: string;
  delegationVerifiedAt?: string;
  isSelf: boolean;
  isActive: boolean;
  puntosDeVenta: ArcaPdvDTO[];
}

export interface ArcaPdvDTO {
  id: string;
  number: number;
  nombre?: string;
  tipo?: string;
  bloqueado: boolean;
  lastSyncAt?: string;
}

/** Respuesta de `GET /invoices/padron/:cuit` (o `null` si el CUIT no está en el padrón). */
export interface PadronResult {
  businessName: string;
  fiscalCondition: string;
  address?: string;
}

/** Respuesta de `POST /invoices/preview`: el número que va a asignar ARCA y el cuerpo que se le va a mandar. */
export interface PreviewResult {
  nextNumero: number;
  payload: { puntoDeVenta: number; cbteTipo: number; amount: string };
  warnings: string[];
}

export interface EmitResult {
  id: string;
  cae: string;
  caeFchVto: string;
  numero: number;
  puntoDeVenta: number;
  cbteTipo: number;
}
