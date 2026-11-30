import type { ReadResource, UserRole } from '@realfy/shared';
import { BILLING_READ_ROLES } from '../auth/role-groups';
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
   * Qué se rechaza de un PDF: cifrado (también solo con contraseña de propietario) y contenido activo (acciones,
   * adjuntos, XFA). Hoy todos los propósitos rechazan los dos. Las boletas (S7) tendrán que decidirlo: llegan de
   * empresas de servicios, a veces protegidas o con formularios, y rechazarlas deja la boleta sin cargar.
   */
  pdf: PdfRules;
  /** Roles del personal que alcanzan el archivo; `null` = todo el personal. */
  staffRoles: readonly UserRole[] | null;
  /** Recurso de la política de lectura que además tiene que permitir al rol. */
  readResource: ReadResource | null;
  portal: PortalRule;
}

const IMAGES: readonly StoredFileKind[] = ['jpeg', 'png', 'webp'];
const DOCUMENTS: readonly StoredFileKind[] = [...IMAGES, 'pdf'];

/**
 * Reglas de cada propósito (plan de documentos, §1 y §4.1). Es la única fuente de la clase, el dueño, los tipos
 * admitidos y quién abre cada archivo: el almacén y la descarga la consultan, y `file-access.policy.spec.ts` la fija.
 *
 * El Libro IVA es una planilla que genera el sistema: su tipo (XLSX) se suma cuando pase a este almacén; hasta
 * entonces no admite ningún contenido.
 */
export const PURPOSE_RULES: Readonly<Record<FilePurpose, PurposeRule>> = {
  PersonDocument: {
    dataClass: 'Sensible',
    ownerType: 'Person',
    kinds: DOCUMENTS,
    thumbnail: false,
    pdf: STRICT_PDF_RULES,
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
    staffRoles: null,
    readResource: null,
    portal: 'none',
  },
  LibroIva: {
    dataClass: 'Interno',
    ownerType: 'Tenant',
    kinds: [],
    thumbnail: false,
    pdf: STRICT_PDF_RULES,
    staffRoles: BILLING_READ_ROLES,
    readResource: 'invoices',
    portal: 'none',
  },
  BillPdf: {
    dataClass: 'Interno',
    ownerType: 'BillDocument',
    kinds: ['pdf'],
    thumbnail: false,
    pdf: STRICT_PDF_RULES,
    staffRoles: BILLING_READ_ROLES,
    readResource: null,
    portal: 'none',
  },
};

/** Topes de subida (plan de documentos, §3.4): un contrato escaneado puede pasar los 10 MB. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_BYTES = 15 * 1024 * 1024;
export const maxBytesFor = (kind: StoredFileKind): number => (kind === 'pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES);
