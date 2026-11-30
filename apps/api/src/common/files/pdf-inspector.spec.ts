import { Logger } from '@nestjs/common';
import { PdfInspector } from './pdf-inspector';
import { PDF_VARIANTS, classicPdf, objectStreamPdf, pdfWithLinkAction, plainPdf } from './pdf-samples.testing';
import { sniffFile } from './sniff';

/**
 * Segunda capa (H2 de la revisión del PR #284): pdf.js abre el documento en un hilo aparte y se rechaza lo que el
 * lector vería como acción, adjunto o formulario XFA, o lo que no puede abrir dentro de los topes.
 */
describe('CP-3385 — revisión estructural del PDF con pdf.js, fuera del hilo principal', () => {
  const inspector = new PdfInspector();

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());

  it.each(PDF_VARIANTS)('variante %s del revisor: pdf.js ve la acción JavaScript y se rechaza aunque el escaneo de bytes no la viera', async (variant) => {
    expect(await inspector.inspect(objectStreamPdf(variant))).toEqual({ ok: false, cause: 'actions' });
  });

  it('las mismas variantes sin acción pasan', async () => {
    for (const variant of PDF_VARIANTS) {
      expect([variant, await inspector.inspect(objectStreamPdf(variant, { active: false }))]).toEqual([variant, { ok: true }]);
    }
  });

  it('dos filtros encadenados (hexadecimal y Flate): el escaneo de bytes no lo ve y pdf.js sí', async () => {
    const chained = objectStreamPdf('hexflate');
    expect(sniffFile(chained).kind).toBe('pdf');
    expect(await inspector.inspect(chained)).toEqual({ ok: false, cause: 'actions' });
  });

  it('un enlace que abre un programa (Launch) u otro archivo (GoToR) es una acción; un enlace web no', async () => {
    expect(await inspector.inspect(pdfWithLinkAction('<< /S /Launch /F (cmd.exe) >>'))).toEqual({ ok: false, cause: 'actions' });
    expect(await inspector.inspect(pdfWithLinkAction('<< /S /GoToR /F (otro.pdf) /D [0 /Fit] >>'))).toEqual({ ok: false, cause: 'actions' });
    expect(await inspector.inspect(pdfWithLinkAction('<< /S /URI /URI (https://example.com/) >>'))).toEqual({ ok: true });
  });

  it('un JavaScript de página o un archivo adjunto como anotación se rechazan', async () => {
    const pageJs = classicPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /AA << /O << /S /JavaScript /JS (app.alert\\(1\\)) >> >> >>',
    ]);
    expect(await inspector.inspect(pageJs)).toEqual({ ok: false, cause: 'actions' });
    const attachment = classicPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>',
      '<< /Type /Annot /Subtype /FileAttachment /Rect [0 0 50 50] /FS << /Type /Filespec /F (a.exe) /EF << /F 5 0 R >> >> >>',
      '<< /Length 4 >>\nstream\nhola\nendstream',
    ]);
    expect(await inspector.inspect(attachment)).toEqual({ ok: false, cause: 'attachments' });
  });

  it('un PDF común pasa; lo que pdf.js no puede abrir no se puede verificar', async () => {
    expect(await inspector.inspect(plainPdf())).toEqual({ ok: true });
    expect(await inspector.inspect(Buffer.from('<html><script>alert(1)</script></html>'))).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('con un tiempo máximo que no alcanza, el hilo se corta y el PDF no se puede verificar', async () => {
    const hurried = new PdfInspector({ timeoutMs: 1 });
    expect(await hurried.inspect(plainPdf())).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('no bloquea el hilo principal: mientras pdf.js trabaja, el bucle de eventos sigue atendiendo', async () => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks++;
    }, 5);
    timer.unref();
    try {
      await Promise.all([inspector.inspect(plainPdf()), inspector.inspect(objectStreamPdf('notype'))]);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(3);
  });
});
