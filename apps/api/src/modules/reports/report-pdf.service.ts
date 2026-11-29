import { Injectable, Logger } from '@nestjs/common';
import type { ReportResult } from './reports.service';
import { formatDateAR, formatMoneyAR, todayInAR } from '@realfy/shared';
import { findReport, type ReportLang } from './report-registry';
import { formatReportMonth } from './report-labels';
import { PdfRendererService, moneyCell, pageFooter } from '../../common/pdf/pdf-renderer.service';

@Injectable()
export class ReportPdfService {
  private readonly logger = new Logger(ReportPdfService.name);

  constructor(private readonly renderer: PdfRendererService) {}

  /**
   * Generate a PDF buffer for the given report data.
   */
  async generatePdf(report: ReportResult<any>, lang: ReportLang = 'es'): Promise<Buffer> {
    const definition = findReport(report.type);
    const dataKeys = definition?.pdf.keys ?? [];
    const columns = definition
      ? definition.excel.map((col) => (lang === 'en' ? col.headerEn : col.header))
      : report.columns;
    const title = definition && lang === 'en' ? definition.titleEn : report.title;

    // Build table widths — first column auto, rest equal
    const widths = columns.map((_, i) => (i === 0 ? 'auto' : '*'));

    // Header row
    const headerRow = columns.map((col) => ({
      text: col,
      bold: true,
      fontSize: 9,
      fillColor: '#4472C4',
      color: '#FFFFFF',
      alignment: 'center' as const,
    }));

    // Data rows
    const dataRows = report.rows.map((row: Record<string, any>) =>
      dataKeys.map((key, i) => {
        const value = key === 'mes' && row.mesKey ? formatReportMonth(row.mesKey, lang) : (row[key] ?? '');
        // Solo es número lo que es un número entero o decimal: una fecha o un período (`2026-11`) empieza con dígitos pero no lo es.
        const isNumeric = i > 0 && /^-?\d+(\.\d+)?$/.test(String(value));
        return {
          text: isNumeric ? formatMoneyAR(value) : value,
          fontSize: 8,
          alignment: (isNumeric ? 'right' : 'left') as 'right' | 'left',
        };
      }),
    );

    // Totales: uno por moneda; los reportes sin importes totalizan lo que tengan en el resumen.
    const summaryRows: any[][] = [];
    const totalCell = (text: string) => ({ text, bold: true, fontSize: 9, fillColor: '#E2EFDA' });
    const style = { symbol: false, bold: true, fontSize: 9, fillColor: '#E2EFDA' };
    for (const total of report.totals ?? []) {
      summaryRows.push(
        dataKeys.map((key, i) => {
          if (i === 0) return totalCell('TOTAL');
          if (key === 'moneda') return totalCell(total.moneda);
          const value = total.values[key];
          return value ? moneyCell(value, style) : { ...moneyCell(0, style), text: '' };
        }),
      );
    }
    if (!report.totals && report.summary) {
      summaryRows.push(
        dataKeys.map((key, i) => {
          if (i === 0) return totalCell('TOTAL');
          const value = report.summary![key];
          return value ? moneyCell(value, style) : { ...moneyCell(0, style), text: '' };
        }),
      );
    }

    const docDefinition: any = {
      pageOrientation: columns.length > 5 ? 'landscape' : 'portrait',
      pageSize: 'A4',
      content: [
        // Title
        {
          text: title,
          style: 'header',
          alignment: 'center',
          margin: [0, 0, 0, 10],
        },
        // Date info
        {
          text: `${lang === 'en' ? 'Generated' : 'Generado'}: ${formatDateAR(todayInAR())}`,
          alignment: 'center',
          fontSize: 9,
          color: '#666666',
          margin: [0, 0, 0, 15],
        },
        // Data table
        {
          table: {
            headerRows: 1,
            widths,
            body: [headerRow, ...dataRows, ...summaryRows],
          },
          layout: {
            hLineWidth: () => 0.5,
            vLineWidth: () => 0.5,
            hLineColor: () => '#CCCCCC',
            vLineColor: () => '#CCCCCC',
          },
        },
        // Row count footer
        {
          text: lang === 'en' ? `${report.rows.length} record(s)` : `${report.rows.length} registro(s)`,
          fontSize: 8,
          color: '#999999',
          margin: [0, 10, 0, 0],
        },
      ],
      footer: pageFooter(title, { fontSize: 7, color: '#999999' }),
      styles: {
        header: { fontSize: 16, bold: true },
      },
      defaultStyle: {
        fontSize: 9,
      },
    };

    try {
      return await this.renderer.render(docDefinition);
    } catch (error) {
      this.logger.error('Report PDF generation failed', {
        reportType: report.type,
        error: (error as Error).message,
      });
      throw error;
    }
  }
}
