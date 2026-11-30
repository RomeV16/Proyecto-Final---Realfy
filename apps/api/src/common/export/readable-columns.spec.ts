import { ForbiddenException } from '@nestjs/common';
import { columnResources, omittedColumnsNote, omittedColumnsSheet, readableColumns, withOmittedColumnsNote, type ExportColumn } from './readable-columns';

const COLUMNS: ExportColumn[] = [
  { header: 'Nombre', key: 'firstName' },
  { header: 'CUIT/CUIL', key: 'cuit', resource: 'persons.document' },
  { header: 'CBU', key: 'cbu', resource: 'persons.bankAccounts' },
];

describe('columnas de una exportación según la política de lectura (CP-3258)', () => {
  it('quita las columnas que el rol no lee, dice cuáles sin valores, y rechaza si no queda ninguna', () => {
    expect(columnResources(COLUMNS)).toEqual(['persons.document', 'persons.bankAccounts']);
    expect(readableColumns(COLUMNS, [])).toEqual({
      columns: [{ header: 'Nombre', key: 'firstName' }, { header: 'CUIT/CUIL', key: 'cuit' }, { header: 'CBU', key: 'cbu' }],
      omitted: [],
    });
    expect(readableColumns(COLUMNS, ['persons.document'])).toEqual({
      columns: [{ header: 'Nombre', key: 'firstName' }, { header: 'CBU', key: 'cbu' }],
      omitted: ['CUIT/CUIL'],
    });
    const onlySensitive = COLUMNS.slice(1);
    const err = (() => {
      try {
        readableColumns(onlySensitive, ['persons.document', 'persons.bankAccounts']);
        return null;
      } catch (e) {
        return e as ForbiddenException;
      }
    })();
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err?.getResponse()).toMatchObject({ error: 'READ_FORBIDDEN' });
  });

  it('la nota va al pie del CSV entre comillas y en una hoja aparte del Excel, solo si se omitió algo', () => {
    expect(withOmittedColumnsNote('a,b', [])).toBe('a,b');
    expect(withOmittedColumnsNote('a,b', ['CBU'])).toBe(`a,b\r\n\r\n"# Realfy: ${omittedColumnsNote(['CBU'])}"`);
    expect(omittedColumnsSheet([])).toEqual([]);
    const [sheet] = omittedColumnsSheet(['CUIT/CUIL', 'CBU']);
    expect(sheet.name).toBe('Información');
    expect(sheet.rows.map((r) => r.note)).toEqual([omittedColumnsNote(['CUIT/CUIL', 'CBU']), 'Omitida: CUIT/CUIL', 'Omitida: CBU']);
  });
});
