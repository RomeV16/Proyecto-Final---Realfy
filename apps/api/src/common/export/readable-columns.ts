import { ForbiddenException } from '@nestjs/common';
import type { ReadResource } from '@realfy/shared';
import type { TabularColumn, XlsxSheet } from './tabular';

/** Columna de una exportación que lleva un dato protegido por la política de lectura. */
export interface ExportColumn extends TabularColumn {
  /** Recurso de la política que protege el dato (sin recurso: siempre se exporta). */
  resource?: ReadResource;
}

export interface ReadableColumns {
  columns: TabularColumn[];
  /** Encabezados de las columnas que se quitaron por la política de lectura del rol. */
  omitted: string[];
}

/**
 * Columnas que el rol puede leer: una exportación respeta la misma política que la pantalla. Las que no puede leer se
 * quitan del archivo (no quedan vacías con el encabezado). Si no queda ninguna columna, la exportación se rechaza
 * con 403 `READ_FORBIDDEN`: todo lo que exporta es sensible.
 */
export function readableColumns(columns: readonly ExportColumn[], unreadable: readonly ReadResource[]): ReadableColumns {
  const hidden = new Set(unreadable);
  const visible = columns.filter((c) => !c.resource || !hidden.has(c.resource));
  if (visible.length === 0) {
    throw new ForbiddenException({
      error: 'READ_FORBIDDEN',
      message: 'Tu rol no puede leer ninguno de los datos de esta exportación',
    });
  }
  return {
    columns: visible.map(({ resource: _resource, ...column }) => column),
    omitted: columns.filter((c) => c.resource && hidden.has(c.resource)).map((c) => c.header),
  };
}

/** Texto que el archivo lleva cuando se omitieron columnas: dice cuáles, sin ningún valor. */
export function omittedColumnsNote(omitted: readonly string[]): string {
  return `Columnas omitidas por la política de lectura de tu rol: ${omitted.join(', ')}. Pedile a un Admin el archivo completo.`;
}

/** Recursos que protegen alguna de las columnas (para consultar la política una sola vez). */
export function columnResources(columns: readonly ExportColumn[]): ReadResource[] {
  return [...new Set(columns.flatMap((c) => (c.resource ? [c.resource] : [])))];
}

/** Hoja «Información» de un libro de Excel con la nota de las columnas omitidas (o nada si no se omitió ninguna). */
export function omittedColumnsSheet(omitted: readonly string[]): XlsxSheet[] {
  if (omitted.length === 0) return [];
  return [
    {
      name: 'Información',
      columns: [{ header: 'Nota', key: 'note', width: 100 }],
      rows: [{ note: omittedColumnsNote(omitted) }, ...omitted.map((header) => ({ note: `Omitida: ${header}` }))],
    },
  ];
}

/**
 * Comienzo de una línea de comentario de un CSV que exporta Realfy: el importador la saltea (`CsvParserService`), así
 * que reimportar el archivo no la toma como una fila.
 */
export const CSV_NOTE_PREFIX = '# Realfy:';

/** CSV con la nota de las columnas omitidas al pie como una línea de comentario (o el CSV tal cual). */
export function withOmittedColumnsNote(csv: string, omitted: readonly string[]): string {
  if (omitted.length === 0) return csv;
  const note = `${CSV_NOTE_PREFIX} ${omittedColumnsNote(omitted)}`.replace(/"/g, '""');
  return `${csv}\r\n\r\n"${note}"`;
}
