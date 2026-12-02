import type { ReadResource, UserRole } from '@realfy/shared';
import { BILLING_READ_ROLES, BILLING_ROLES } from '../auth/role-groups';
import type { FileOwnerType, FilePurpose } from '../file-crypto/envelope';
import { STRICT_PDF_RULES, type PdfRules, type StoredFileKind } from './sniff';

/** Clase del dato (ADR-0024): A sensible, B interno. La C (pública) es una copia aparte, nunca una fila privada. */
export type FileDataClass = 'Sensible' | 'Interno';

/** Cómo decide el portal (plan de documentos, §4.1); la ruta del portal llega con los documentos compartidos. */
export type PortalRule = 'owner-shared' | 'contract-shared' | 'ticket' | 'none';

export interface PurposeRule {
  /** Fijada por el propósito, nunca por quien sube: un documento de persona es A aunque se lo etiquete «Otro». */
  dataClass: FileDataClass;
  /** Tipo de la entidad dueña: el mismo valor entra en los datos asociados del sobre. */
  ownerType: FileOwnerType;
  /** Tipos de contenido admitidos, detectados por contenido. */
  kinds: readonly StoredFileKind[];
  /** Si se guarda además una miniatura (fila propia). Los documentos de clase A no tienen. */
  thumbnail: boolean;
  /**
   * Qué se rechaza de un PDF: cifrado (también solo con contraseña de propietario) y contenido activo (toda acción
   * que no sea ir a una página del mismo documento, adjuntos, XFA). Todos los propósitos rechazan los dos.
   *
   * `allowWebLinks`: hoy todos admiten un enlace http(s) en una anotación de enlace (nunca al abrir ni con un evento).
   * Un recibo de sueldo, un extracto bancario, un contrato o una boleta traen enlaces al sitio de quien los emite, y
   * rechazarlos deja afuera documentos legítimos; un enlace web no ejecuta nada y el lector lo muestra antes de abrirlo.
   *
   * `allowMailto`: solo las boletas lo admiten. Un pie de boleta trae la casilla de atención al cliente, y rechazarlo
   * deja la boleta sin cargar. Va en un enlace (nunca en `/OpenAction` ni `/AA`), con a lo sumo los parámetros
   * `subject`, `body`, `cc` y `bcc` (nunca `attach` ni `attachment`) y sin saltos de línea (`pdf-links.ts`, condiciones
   * de la revisión del PR #284). `file:` y las direcciones relativas siguen rechazadas en todos los propósitos.
   *
   * Las boletas siguen rechazando el PDF cifrado y el activo: llegan por correo de remitentes que nadie controla, y el
   * documento que no pasa no se pierde, queda en revisión sin archivo (`FILE_REJECTED`). No se normaliza el PDF
   * (reescribirlo sin flujos de objetos ni filtros): hace falta una herramienta externa en la imagen y la revisión ya
   * compara lo que lee pdf.js con lo que separa el analizador; queda dicho en el ADR-0024 como riesgo residual.
   */
  pdf: PdfRules;
  /**
   * Tope de un PDF (0 si el propósito no admite PDF). Un documento de persona (DNI, recibos, garantías) no necesita
   * más de 10 MB; un contrato escaneado de muchas páginas puede llegar a 15 MB; una boleta de servicios pesa menos
   * de 1 MB y se le dejan 5 MB.
   */
  maxPdfBytes: number;
  /** Roles del personal que alcanzan el archivo; `null` = todo el personal. */
  staffRoles: readonly UserRole[] | null;
  /** Recurso de la política de lectura que además tiene que permitir al rol. */
  readResource: ReadResource | null;
  portal: PortalRule;
}

const MB = 1024 * 1024;
const IMAGES: readonly StoredFileKind[] = ['jpeg', 'png', 'webp'];
const DOCUMENTS: readonly StoredFileKind[] = [...IMAGES, 'pdf'];

/**
 * Reglas de cada propósito (plan de documentos, §1 y §4.1). Es la única fuente de la clase, el dueño, los tipos
 * admitidos y quién abre cada archivo: el almacén y la descarga la consultan, y `file-access.policy.spec.ts` la fija.
 *
 * El Libro IVA es una planilla (XLSX) que genera el sistema; no la sube nadie. Lo abren los roles de facturación
 * (Admin, Gerente y Liquidaciones) cuando la política de lectura de `invoices` también se lo permite. Las boletas las
 * abre además el rol de solo lectura, como la cola de revisión.
 */
export const PURPOSE_RULES: Readonly<Record<FilePurpose, PurposeRule>> = {
  PersonDocument: {
    dataClass: 'Sensible',
    ownerType: 'Person',
    kinds: DOCUMENTS,
    thumbnail: false,
    pdf: STRICT_PDF_RULES,
    maxPdfBytes: 10 * MB,
    staffRoles: null,
    readResource: 'persons.files',
    portal: 'owner-shared',
  },
  ContractDocument: {
    dataClass: 'Sensible',
    ownerType: 'Contract',
    kinds: DOCUMENTS,
    thumbnail: false,
    pdf: STRICT_PDF_RULES,
    maxPdfBytes: 15 * MB,
    staffRoles: null,
    readResource: 'persons.files',
    portal: 'contract-shared',
  },
  TicketPhoto: {
    dataClass: 'Interno',
    ownerType: 'Ticket',
    kinds: IMAGES,
    thumbnail: true,
    pdf: STRICT_PDF_RULES,
    maxPdfBytes: 0,
    staffRoles: null,
    readResource: null,
    portal: 'ticket',
  },
  PropertyPhoto: {
    dataClass: 'Interno',
    ownerType: 'Property',
    kinds: IMAGES,
    thumbnail: true,
    pdf: STRICT_PDF_RULES,
    maxPdfBytes: 0,
    staffRoles: null,
    readResource: null,
    portal: 'none',
  },
  LibroIva: {
    dataClass: 'Interno',
    ownerType: 'Tenant',
    kinds: ['xlsx'],
    thumbnail: false,
    pdf: STRICT_PDF_RULES,
    maxPdfBytes: 0,
    // Los mismos roles que generan y bajan el libro hoy (`invoices.controller.ts`): el de solo lectura no lo abre.
    staffRoles: BILLING_ROLES,
    readResource: 'invoices',
    portal: 'none',
  },
  BillPdf: {
    dataClass: 'Interno',
    ownerType: 'BillDocument',
    kinds: ['pdf'],
    thumbnail: false,
    pdf: { ...STRICT_PDF_RULES, allowMailto: true },
    maxPdfBytes: 5 * MB,
    staffRoles: BILLING_READ_ROLES,
    readResource: null,
    portal: 'none',
  },
};

/** Tope de una imagen (plan de documentos, §3.4): se recodifica siempre, así que lo que se guarda es menor. */
export const MAX_IMAGE_BYTES = 10 * MB;

/** El tope del contenido según el propósito y el tipo detectado. */
export const maxBytesFor = (rule: PurposeRule, kind: StoredFileKind): number => (kind === 'pdf' ? rule.maxPdfBytes : MAX_IMAGE_BYTES);

/** El mayor tope de todos: se controla antes de mirar el contenido, para no recorrer un archivo que se rechaza igual. */
export const MAX_UPLOAD_BYTES = Math.max(MAX_IMAGE_BYTES, ...Object.values(PURPOSE_RULES).map((rule) => rule.maxPdfBytes));

/**
 * Los PDF que sube una persona (documentos de persona, S3) entran al almacén salvo que `FILES_PDF_UPLOADS=off`. La normalización
 * con `qpdf`, la prueba con lectores de escritorio reales y la prueba diferencial ampliada que pedía el ADR-0024 siguen
 * pendientes: mientras tanto el riesgo residual está aceptado (adenda del 1 de diciembre de 2026) porque un PDF de afuera
 * se sirve siempre como adjunto, con `nosniff` y `sandbox`. Las imágenes no dependen de esto (se recodifican siempre).
 */
export const pdfUploadsEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.FILES_PDF_UPLOADS !== 'off';
