import { deflateSync } from 'node:zlib';
import { BadRequestException } from '@nestjs/common';
import { analyzePdfStructure, inspectPdfStructure, type PdfStructureRules } from './pdf-structure';
import { PDF_VARIANTS, manyBareStreams, manyFlateStreams, objectStreamPdf, observeBufferUse } from './pdf-samples.testing';
import { STRICT_PDF_RULES, findPdfActiveContent, pdfRejection, sniffFile } from './sniff';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1');
const TIFF = Buffer.from('II*\u0000\u0008\u0000\u0000\u0000', 'latin1');

/** Un PDF mínimo con los objetos dados, sin interpretar nada más que lo que escribe la prueba. */
function pdf(...objects: string[]): Buffer {
  const body = objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('');
  return Buffer.from(`%PDF-1.7\n${body}trailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
}

/** Un PDF con un flujo de objetos comprimido: lo que contiene no se ve sin descomprimir. */
function pdfWithObjectStream(inner: string): Buffer {
  const packed = deflateSync(Buffer.from(inner, 'latin1'));
  const head = Buffer.from(
    `%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n3 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`,
    'latin1',
  );
  return Buffer.concat([head, packed, Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')]);
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return ((err as BadRequestException).getResponse() as { error: string }).error;
  }
  throw new Error('se esperaba un rechazo');
}

const STRICT: PdfStructureRules = STRICT_PDF_RULES;
const structureOf = (content: Buffer, rules: PdfStructureRules = STRICT) => inspectPdfStructure(content, rules);

describe('CP-3353 — tipo por contenido con lista blanca (JPEG, PNG, WebP, PDF)', () => {
  it('reconoce cada firma válida y devuelve el tipo detectado, no el declarado', () => {
    expect(sniffFile(JPEG)).toEqual({ kind: 'jpeg', mimeType: 'image/jpeg', extension: 'jpg', isImage: true });
    expect(sniffFile(PNG)).toEqual({ kind: 'png', mimeType: 'image/png', extension: 'png', isImage: true });
    expect(sniffFile(WEBP)).toEqual({ kind: 'webp', mimeType: 'image/webp', extension: 'webp', isImage: true });
    expect(sniffFile(pdf('<< /Type /Catalog >>'))).toEqual({
      kind: 'pdf',
      mimeType: 'application/pdf',
      extension: 'pdf',
      isImage: false,
    });
  });

  it('un archivo vacío o nulo se rechaza con EMPTY_FILE', () => {
    expect(codeOf(() => sniffFile(Buffer.alloc(0)))).toBe('EMPTY_FILE');
    expect(codeOf(() => sniffFile(undefined))).toBe('EMPTY_FILE');
  });

  it('un HTML renombrado .pdf, un SVG, un texto y un ejecutable se rechazan', () => {
    expect(codeOf(() => sniffFile(Buffer.from('<html><script>alert(1)</script></html>')))).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(codeOf(() => sniffFile(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')))).toBe(
      'FILE_TYPE_NOT_ALLOWED',
    );
    expect(codeOf(() => sniffFile(Buffer.from('nombre,dni\nFulano,99001111\n')))).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(codeOf(() => sniffFile(Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1')))).toBe('FILE_TYPE_NOT_ALLOWED');
  });

  it('la firma de PDF tiene que estar al principio: un HTML con %PDF- más adelante no pasa como PDF', () => {
    const polyglot = Buffer.from('<html><body>%PDF-1.4<script>alert(1)</script></body></html>');
    expect(codeOf(() => sniffFile(polyglot))).toBe('FILE_TYPE_NOT_ALLOWED');
  });

  it('GIF y TIFF, que otras subidas aceptan, quedan fuera de esta lista; HEIC tiene su propio mensaje', () => {
    expect(codeOf(() => sniffFile(GIF))).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(codeOf(() => sniffFile(TIFF))).toBe('FILE_TYPE_NOT_ALLOWED');
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic\0\0\0\0mif1heic', 'latin1')]);
    expect(codeOf(() => sniffFile(heic))).toBe('HEIC_NOT_SUPPORTED');
  });

  it('una lista más chica restringe: un propósito que solo admite PDF rechaza una imagen', () => {
    expect(codeOf(() => sniffFile(JPEG, ['pdf']))).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(sniffFile(pdf('<< >>'), ['pdf']).kind).toBe('pdf');
  });
});

describe('CP-3354 — PDF con contenido activo o cifrado', () => {
  it('la primera barrera rechaza /JavaScript, /JS, /Launch, /EmbeddedFiles, /RichMedia y /XFA escritos en claro', () => {
    const cases: Array<[string, string]> = [
      ['<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>', 'JavaScript'],
      ['<< /AA << /O << /S /JS >> >> >>', 'JS'],
      ['<< /OpenAction << /S /Launch /F (cmd.exe) >> >>', 'Launch'],
      ['<< /Names << /EmbeddedFiles 4 0 R >> >>', 'EmbeddedFiles'],
      ['<< /Type /Annot /Subtype /RichMedia >>', 'RichMedia'],
      ['<< /AcroForm << /XFA 5 0 R >> >>', 'XFA'],
    ];
    for (const [object, token] of cases) {
      expect([token, findPdfActiveContent(pdf(object))]).toEqual([token, expect.any(String)]);
      expect([token, codeOf(() => sniffFile(pdf(object)))]).toEqual([token, 'PDF_ACTIVE_CONTENT']);
    }
  });

  it('un nombre escrito con escapes hexadecimales (/Java#53cript) lo decide la revisión de la estructura', () => {
    expect(structureOf(pdf('<< /S /Java#53cript /J#53 (x) >>'))).toEqual({ ok: false, cause: 'actions' });
  });

  it('dentro de un flujo de objetos comprimido lo encuentra la revisión de la estructura', () => {
    expect(structureOf(pdfWithObjectStream('4 0 << /S /JavaScript /JS (app.alert(1)) >>'))).toEqual({ ok: false, cause: 'actions' });
    expect(structureOf(pdfWithObjectStream('4 0 << /Type /Page /MediaBox [0 0 612 792] >>'))).toEqual({ ok: true });
  });

  it('un flujo de objetos que no se puede descomprimir no se puede verificar', () => {
    const broken = Buffer.from(
      '%PDF-1.7\n3 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length 9 >>\nstream\nno-es-zlib\nendstream\nendobj\n%%EOF\n',
      'latin1',
    );
    expect(structureOf(broken)).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('un PDF cifrado se rechaza con PDF_ENCRYPTED en la primera barrera y en la estructura', () => {
    const encrypted = Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Encrypt 9 0 R /Root 1 0 R >>\n%%EOF\n', 'latin1');
    expect(codeOf(() => sniffFile(encrypted))).toBe('PDF_ENCRYPTED');
    expect(structureOf(encrypted)).toEqual({ ok: false, cause: 'encrypted' });
  });

  it('palabras parecidas no cuentan: /JSONData, /Launcher y un texto que dice JavaScript entre paréntesis', () => {
    const lookalike = pdf('<< /JSONData 1 /Launcher 2 /Title (manual de JavaScript) >>');
    expect(sniffFile(lookalike).kind).toBe('pdf');
    expect(structureOf(lookalike)).toEqual({ ok: true });
  });
});

/**
 * Rendimiento sin reloj (la barrera hace a lo sumo una búsqueda por nombre y por aparición, y nunca pasa el archivo a
 * texto; el analizador da a lo sumo `MAX_WORK_PER_BYTE` pasos por byte). El reloj queda como red muy holgada.
 */
const LOOSE_CLOCK_MS = 10_000;
const MAX_WORK_PER_BYTE = 6;
const BARRIER_SEARCHES = 13; // 11 nombres activos y `/Encrypt`, más la búsqueda que termina cada uno
function barrierUse(content: Buffer) {
  const started = Date.now();
  const use = observeBufferUse(content, () => {
    try {
      sniffFile(content);
    } catch {
      // el resultado no importa acá: solo cuánto se usó el archivo
    }
  });
  expect(Date.now() - started).toBeLessThan(LOOSE_CLOCK_MS);
  return use;
}
const workOf = (content: Buffer) => {
  const started = Date.now();
  const { work } = analyzePdfStructure(content, STRICT);
  expect(Date.now() - started).toBeLessThan(LOOSE_CLOCK_MS);
  return work;
};
function responseOf(fn: () => unknown): { error: string; message: string; cause?: string } {
  try {
    fn();
  } catch (err) {
    return (err as BadRequestException).getResponse() as { error: string; message: string; cause?: string };
  }
  throw new Error('se esperaba un rechazo');
}

describe('CP-3382 — la revisión de un PDF es lineal (H1: un archivo armado no bloquea el proceso)', () => {
  it('el archivo del revisor (stream/endstream repetidos sin ningún obj) de 2 MB: barrera y análisis lineales, y no se puede verificar', () => {
    const attack = manyBareStreams(2 * 1024 * 1024);
    const barrier = barrierUse(attack);
    expect(barrier.searches).toBeLessThanOrEqual(2 * BARRIER_SEARCHES);
    expect(barrier.largestText).toBe(0);
    expect(workOf(attack)).toBeLessThan(MAX_WORK_PER_BYTE * attack.length);
    expect(structureOf(attack)).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('el trabajo crece linealmente: el doble de flujos comprimidos da entre 1,5 y 2,5 veces el trabajo', () => {
    const small = manyFlateStreams(1500, 1000);
    const large = manyFlateStreams(3000, 1000);
    expect(sniffFile(small).kind).toBe('pdf');
    const ratio = workOf(large) / workOf(small);
    expect(ratio).toBeGreaterThan(1.5);
    expect(ratio).toBeLessThan(2.5);
  });

  it('un PDF de 8 MB con un solo flujo grande: barrera sin copias y análisis lineal', () => {
    const big = Buffer.concat([
      pdf('<< /Type /Catalog >>'),
      Buffer.from('4 0 obj\n<< /Length 8388608 >>\nstream\n', 'latin1'),
      Buffer.alloc(8 * 1024 * 1024, 0x41),
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
    const barrier = barrierUse(big);
    expect(barrier.searches).toBeLessThanOrEqual(2 * BARRIER_SEARCHES);
    expect(barrier.largestText).toBe(0);
    expect(workOf(big)).toBeLessThan(MAX_WORK_PER_BYTE * big.length);
  });
});

describe('CP-3383 — las cuatro evasiones del revisor (H2) no esconden el contenido activo', () => {
  it.each(PDF_VARIANTS)('variante %s: la acción JavaScript dentro del flujo de objetos se rechaza', (variant) => {
    expect(structureOf(objectStreamPdf(variant))).toEqual({ ok: false, cause: 'actions' });
  });

  it.each(PDF_VARIANTS)('variante %s sin acción: se acepta (la revisión lee bien el flujo, también con predictor)', (variant) => {
    expect(sniffFile(objectStreamPdf(variant, { active: false })).kind).toBe('pdf');
    expect(structureOf(objectStreamPdf(variant, { active: false }))).toEqual({ ok: true });
  });

  it('SubmitForm, ImportData, GoToR y GoToE también son acciones, en las dos capas', () => {
    for (const action of ['SubmitForm', 'ImportData', 'GoToR', 'GoToE']) {
      const content = pdf(`<< /A << /S /${action} /F (x) >> >>`);
      expect([action, codeOf(() => sniffFile(content))]).toEqual([action, 'PDF_ACTIVE_CONTENT']);
      expect([action, structureOf(content)]).toEqual([action, { ok: false, cause: 'actions' }]);
    }
  });

  it('un predictor TIFF en un flujo de objetos no se puede verificar', () => {
    const packed = deflateSync(Buffer.from('x'.repeat(64), 'latin1'));
    const tiff = Buffer.concat([
      Buffer.from(
        `%PDF-1.7\n4 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Length ${packed.length} /Filter /FlateDecode /DecodeParms << /Predictor 2 /Columns 8 >> >>\nstream\n`,
        'latin1',
      ),
      packed,
      Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
    ]);
    expect(structureOf(tiff)).toEqual({ ok: false, cause: 'unverifiable' });
  });
});

describe('CP-3384 — el rechazo dice la causa y la regla es por propósito (B13)', () => {
  const encrypted = Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Encrypt 9 0 R /Root 1 0 R >>\n%%EOF\n', 'latin1');

  it('el mensaje dice la causa concreta: protegido con contraseña, acciones, archivos adjuntos, XFA o no verificable', () => {
    expect(responseOf(() => sniffFile(encrypted))).toMatchObject({
      error: 'PDF_ENCRYPTED',
      cause: 'encrypted',
      message: expect.stringContaining('contraseña'),
    });
    expect(responseOf(() => sniffFile(pdf('<< /OpenAction << /S /JavaScript /JS (x) >> >>')))).toMatchObject({
      error: 'PDF_ACTIVE_CONTENT',
      cause: 'actions',
      message: expect.stringContaining('acciones'),
    });
    expect(responseOf(() => sniffFile(pdf('<< /Names << /EmbeddedFiles 4 0 R >> >>')))).toMatchObject({
      error: 'PDF_ACTIVE_CONTENT',
      cause: 'attachments',
      message: expect.stringContaining('adjuntos'),
    });
    expect(responseOf(() => sniffFile(pdf('<< /AcroForm << /XFA 5 0 R >> >>')))).toMatchObject({ cause: 'xfa' });
    // Las causas del hilo dan el mismo rechazo que las de la primera barrera.
    expect(pdfRejection('encrypted').getResponse()).toMatchObject({ error: 'PDF_ENCRYPTED', cause: 'encrypted' });
    expect(pdfRejection('attachments').getResponse()).toMatchObject({ error: 'PDF_ACTIVE_CONTENT', cause: 'attachments' });
    expect(pdfRejection('unverifiable').getResponse()).toMatchObject({ error: 'PDF_UNVERIFIABLE', cause: 'unverifiable' });
  });

  it('un propósito que admite PDF cifrados o con acciones los deja pasar; por defecto se rechazan', () => {
    expect(sniffFile(encrypted, ['pdf'], { ...STRICT, rejectEncrypted: false }).kind).toBe('pdf');
    const js = pdf('<< /OpenAction << /S /JavaScript /JS (x) >> >>');
    expect(sniffFile(js, ['pdf'], { ...STRICT, rejectActive: false }).kind).toBe('pdf');
    expect(codeOf(() => sniffFile(js, ['pdf']))).toBe('PDF_ACTIVE_CONTENT');
  });
});

describe('CP-3418 — la primera barrera es barata: sin copias del archivo ni decodificar escapes (N3)', () => {
  it('15 MB de escapes #41: una búsqueda por nombre y ningún texto sacado del archivo', () => {
    const escapes = Buffer.concat([
      Buffer.from('%PDF-1.7\n1 0 obj\n<< /Title /', 'latin1'),
      Buffer.alloc(15 * 1024 * 1024 - 64, '#41'),
      Buffer.from(' >>\nendobj\n', 'latin1'),
    ]);
    const use = barrierUse(escapes);
    expect(sniffFile(escapes).kind).toBe('pdf');
    expect(use.searches).toBeLessThanOrEqual(2 * BARRIER_SEARCHES);
    expect(use.largestText).toBe(0);
  });

  it('las búsquedas crecen con las apariciones de los nombres, no con el tamaño del archivo', () => {
    const names = (count: number) => pdf(`<< ${'/JSX 1 '.repeat(count)}>>`);
    const few = barrierUse(names(10)).searches;
    const many = barrierUse(names(1000)).searches;
    // `/JS` aparece en cada `/JSX` (no es el nombre completo): una búsqueda más por aparición, ni una más.
    expect(many - few).toBe(990);
  });
});

describe('CP-3977 — planilla XLSX por contenido (solo la del Libro IVA)', () => {
  const zip = (...names: string[]) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]), ...names.map((n) => Buffer.from(`${n}\0`, 'latin1'))]);
  const XLSX = zip('[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml');
  const only = ['xlsx'] as const;

  it('reconoce una planilla con sus partes y devuelve el tipo detectado', () => {
    expect(sniffFile(XLSX, only)).toEqual({
      kind: 'xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      extension: 'xlsx',
      isImage: false,
    });
  });

  it('un ZIP cualquiera, una planilla con macros u objetos incrustados y un archivo que no es un ZIP se rechazan', () => {
    expect(codeOf(() => sniffFile(zip('leeme.txt'), only))).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(codeOf(() => sniffFile(zip('[Content_Types].xml', 'xl/workbook.xml', 'xl/vbaProject.bin'), only))).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(codeOf(() => sniffFile(zip('[Content_Types].xml', 'xl/workbook.xml', 'xl/embeddings/oleObject1.bin'), only))).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(codeOf(() => sniffFile(Buffer.from('[Content_Types].xml xl/workbook.xml'), only))).toBe('FILE_TYPE_NOT_ALLOWED');
  });

  it('un propósito que no la admite la rechaza: una planilla no entra como documento de persona', () => {
    expect(codeOf(() => sniffFile(XLSX, ['jpeg', 'png', 'webp', 'pdf']))).toBe('FILE_TYPE_NOT_ALLOWED');
  });
});
