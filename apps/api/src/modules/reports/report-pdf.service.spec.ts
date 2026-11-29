import { ReportPdfService } from './report-pdf.service';

describe('ReportPdfService — columnas de fecha y período (CP-2065)', () => {
  it('un período o un vencimiento en formato de fecha no se imprime como importe ("NaN")', async () => {
    let captured: any;
    const renderer: any = {
      render: jest.fn(async (doc: unknown) => {
        captured = doc;
        return Buffer.from('pdf');
      }),
    };
    const service = new ReportPdfService(renderer);

    await service.generatePdf({
      type: 'morosidad',
      title: 'Reporte de Morosidad',
      columns: [],
      rows: [
        {
          propiedad: 'Depto Uno',
          inquilino: 'Ana Prueba',
          periodo: '2026-11',
          vencimiento: '2026-11-10',
          diasVencidos: '12',
          monto: '150000.00',
          moneda: 'ARS',
          estado: 'Vencida',
        },
      ],
      totals: [],
      summary: {},
    } as any);

    const table = captured.content.find((c: any) => c.table).table;
    const cells: string[] = table.body[1].map((cell: any) => String(cell.text));
    expect(cells.join('|')).not.toContain('NaN');
    expect(cells).toContain('2026-11');
    expect(cells).toContain('2026-11-10');
  });
});
