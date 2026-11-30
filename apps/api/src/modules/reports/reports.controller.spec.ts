import { DIA_BUENOS_AIRES, NOCHE_BUENOS_AIRES, fijarReloj, restaurarReloj } from '../../common/reloj-fijo.testing';
import { REPORT_KEYS, findReport } from './report-registry';
import { reportFileName } from './reports.controller';

describe('nombre del reporte descargado (DEF-561, CP-3084)', () => {
  beforeEach(() => fijarReloj(NOCHE_BUENOS_AIRES));
  afterEach(() => restaurarReloj());

  it('CP-3084: a las 22:30 de Buenos Aires el nombre lleva el día 30 y no el 1 de diciembre', () => {
    const prefix = findReport(REPORT_KEYS[0])?.fileName;
    expect(reportFileName(REPORT_KEYS[0], 'xlsx')).toBe(`${prefix}-${DIA_BUENOS_AIRES}.xlsx`);
    expect(reportFileName('no-existe', 'pdf')).toBe(`reporte-${DIA_BUENOS_AIRES}.pdf`);
  });
});
