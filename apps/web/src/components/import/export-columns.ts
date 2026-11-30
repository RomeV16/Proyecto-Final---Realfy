import type { ReadResource } from '@realfy/shared';

/** Columnas de la exportación que protege un recurso de la política de lectura (claves de `import.export.columns`). */
export interface SensitiveExportColumns {
  resource: ReadResource;
  columns: ReadonlyArray<'cuit' | 'bankName' | 'cbu' | 'bankAlias'>;
}

/** Las columnas de la exportación de personas que la API quita si el rol no puede leerlas (`PERSON_COLUMNS`). */
export const PERSON_EXPORT_SENSITIVE_COLUMNS: readonly SensitiveExportColumns[] = [
  { resource: 'persons.document', columns: ['cuit'] },
  { resource: 'persons.bankAccounts', columns: ['bankName', 'cbu', 'bankAlias'] },
];
