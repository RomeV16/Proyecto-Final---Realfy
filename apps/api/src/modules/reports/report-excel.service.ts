import { Injectable, Logger } from '@nestjs/common';
import { buildXlsx } from '../../common/export/tabular';
import { findReport, type ReportLang } from './report-registry';
import { formatReportMonth } from './report-labels';
import type { ReportResult } from './reports.service';

@Injectable()
export class ReportExcelService {
  private readonly logger = new Logger(ReportExcelService.name);

  /**
   * Generate an Excel workbook buffer for the given report data.
   * Los importes se totalizan por moneda: un renglón de total por cada una.
   */
  async generateExcel(report: ReportResult<any>, lang: ReportLang = 'es'): Promise<Buffer> {
    const definition = findReport(report.type);
    if (!definition) {
      throw new Error(`Unknown report type for Excel export: ${report.type}`);
    }
    const columns = definition.excel.map((col) => ({
      header: lang === 'en' ? col.headerEn : col.header,
      key: col.key,
      width: col.width,
      numeric: col.numeric,
    }));
    const numericValues = (values: Record<string, string>) =>
      Object.fromEntries(
        columns
          .filter((col) => col.numeric && values[col.key] !== undefined)
          .map((col) => [col.key, parseFloat(values[col.key]) || 0]),
      );

    const totals = (report.totals ?? []).map((total) => ({
      values: { [columns[0].key]: 'TOTAL', moneda: total.moneda, ...numericValues(total.values) },
      formatNumeric: true,
    }));

    // Los reportes sin importes (embudo) totalizan lo que tengan en el resumen.
    const summaryTotal =
      !report.totals && report.summary
        ? { values: { [columns[0].key]: 'TOTAL', ...numericValues(report.summary) }, formatNumeric: true }
        : undefined;

    const rows = report.rows.map((row: Record<string, any>) =>
      row.mesKey ? { ...row, mes: formatReportMonth(row.mesKey, lang) } : row,
    );

    const buffer = await buildXlsx([
      {
        name: lang === 'en' ? definition.titleEn : report.title,
        columns,
        rows,
        coerceNumeric: true,
        total: summaryTotal,
        totals,
      },
    ]);

    this.logger.log('Excel report generated', {
      reportType: report.type,
      rowCount: report.rows.length,
      bufferSize: buffer.byteLength,
    });

    return buffer;
  }
}
