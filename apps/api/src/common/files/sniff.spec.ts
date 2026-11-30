import { deflateSync } from 'node:zlib';
import { BadRequestException } from '@nestjs/common';
import { PDF_VARIANTS, manyBareStreams, manyFlateStreams, objectStreamPdf } from './pdf-samples.testing';
import { findPdfActiveContent, sniffFile } from './sniff';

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
  it('rechaza /JavaScript, /JS, /Launch, /EmbeddedFile, /RichMedia y /XFA en el texto de un objeto', () => {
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

  it('un nombre escrito con escapes hexadecimales (/Java#53cript) no esconde el contenido activo', () => {
    expect(codeOf(() => sniffFile(pdf('<< /S /Java#53cript /J#53 (x) >>')))).toBe('PDF_ACTIVE_CONTENT');
  });

  it('dentro de un flujo de objetos comprimido también se encuentra', () => {
    expect(codeOf(() => sniffFile(pdfWithObjectStream('4 0 << /S /JavaScript /JS (app.alert(1)) >>')))).toBe(
      'PDF_ACTIVE_CONTENT',
    );
    expect(sniffFile(pdfWithObjectStream('4 0 << /Type /Page /MediaBox [0 0 612 792] >>')).kind).toBe('pdf');
  });

  it('un flujo de objetos que no se puede descomprimir se rechaza: no se puede verificar', () => {
    const broken = Buffer.from(
      '%PDF-1.7\n3 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length 9 >>\nstream\nno-es-zlib\nendstream\nendobj\n%%EOF\n',
      'latin1',
    );
    expect(codeOf(() => sniffFile(broken))).toBe('PDF_UNVERIFIABLE');
  });

  it('un PDF cifrado se rechaza con PDF_ENCRYPTED', () => {
    const encrypted = Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Encrypt 9 0 R /Root 1 0 R >>\n%%EOF\n', 'latin1');
    expect(codeOf(() => sniffFile(encrypted))).toBe('PDF_ENCRYPTED');
  });

  it('palabras parecidas no cuentan: /JSONData, /Launcher y un texto que dice JavaScript entre paréntesis', () => {
    expect(sniffFile(pdf('<< /JSONData 1 /Launcher 2 /Title (manual de JavaScript) >>')).kind).toBe('pdf');
  });
});

/** Tiempo de la mejor de tres corridas (la máquina compartida mete ruido). */
function bestTime(fn: () => unknown): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i++) {
    const start = process.hrtime.bigint();
    try {
      fn();
    } catch {
      // el resultado no importa acá: solo el tiempo
    }
    best = Math.min(best, Number(process.hrtime.bigint() - start) / 1e6);
  }
  return best;
}

function responseOf(fn: () => unknown): { error: string; message: string; cause?: string } {
  try {
    fn();
  } catch (err) {
    return (err as BadRequestException).getResponse() as { error: string; message: string; cause?: string };
  }
  throw new Error('se esperaba un rechazo');
}

describe('CP-3382 — el escaneo de un PDF es lineal (H1: un archivo armado no bloquea el proceso)', () => {
  it('el archivo del revisor (stream/endstream repetidos sin ningún obj) de 2 MB se resuelve en menos de 1 s, rechazado por demasiados flujos', () => {
    const attack = manyBareStreams(2 * 1024 * 1024);
    expect(bestTime(() => sniffFile(attack))).toBeLessThan(1000);
    expect(codeOf(() => sniffFile(attack))).toBe('PDF_UNVERIFIABLE');
  });

  it('el tiempo crece linealmente: el doble de flujos comprimidos tarda menos del triple y medio', () => {
    const small = manyFlateStreams(1500, 1000);
    const large = manyFlateStreams(3000, 1000);
    expect(sniffFile(small).kind).toBe('pdf');
    const t1 = bestTime(() => sniffFile(small));
    const t2 = bestTime(() => sniffFile(large));
    expect(t2).toBeLessThan(2000);
    expect(t2 / Math.max(t1, 1)).toBeLessThan(3.5);
  });

  it('un PDF de 8 MB con un solo flujo grande se resuelve en menos de 1 s', () => {
    const big = Buffer.concat([
      pdf('<< /Type /Catalog >>'),
      Buffer.from('4 0 obj\n<< /Length 8388608 >>\nstream\n', 'latin1'),
      Buffer.alloc(8 * 1024 * 1024, 0x41),
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
    expect(bestTime(() => sniffFile(big))).toBeLessThan(1000);
  });
});

describe('CP-3383 — las cuatro evasiones del revisor (H2) no esconden el contenido activo', () => {
  it.each(PDF_VARIANTS)('variante %s: la acción JavaScript dentro del flujo de objetos se rechaza', (variant) => {
    expect(codeOf(() => sniffFile(objectStreamPdf(variant)))).toBe('PDF_ACTIVE_CONTENT');
  });

  it.each(PDF_VARIANTS)('variante %s sin acción: se acepta (el escaneo lee bien el flujo, también con predictor)', (variant) => {
    expect(sniffFile(objectStreamPdf(variant, { active: false })).kind).toBe('pdf');
  });

  it('SubmitForm, ImportData, GoToR y GoToE también son acciones', () => {
    for (const action of ['SubmitForm', 'ImportData', 'GoToR', 'GoToE']) {
      expect([action, codeOf(() => sniffFile(pdf(`<< /A << /S /${action} /F (x) >> >>`)))]).toEqual([action, 'PDF_ACTIVE_CONTENT']);
    }
  });

  it('un predictor TIFF en un flujo comprimido no se puede verificar', () => {
    const packed = deflateSync(Buffer.from('x'.repeat(64), 'latin1'));
    const tiff = Buffer.concat([
      Buffer.from(`%PDF-1.7\n4 0 obj\n<< /Length ${packed.length} /Filter /FlateDecode /DecodeParms << /Predictor 2 /Columns 8 >> >>\nstream\n`, 'latin1'),
      packed,
      Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
    ]);
    expect(codeOf(() => sniffFile(tiff))).toBe('PDF_UNVERIFIABLE');
  });
});

describe('CP-3384 — el rechazo dice la causa y la regla es por propósito (B13)', () => {
  const encrypted = Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Encrypt 9 0 R /Root 1 0 R >>\n%%EOF\n', 'latin1');

  it('el mensaje dice la causa concreta: protegido con contraseña, acciones o archivos adjuntos', () => {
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
  });

  it('un propósito que admite PDF cifrados o con acciones los deja pasar; por defecto se rechazan', () => {
    expect(sniffFile(encrypted, ['pdf'], { rejectEncrypted: false, rejectActive: true }).kind).toBe('pdf');
    const js = pdf('<< /OpenAction << /S /JavaScript /JS (x) >> >>');
    expect(sniffFile(js, ['pdf'], { rejectEncrypted: true, rejectActive: false }).kind).toBe('pdf');
    expect(codeOf(() => sniffFile(js, ['pdf']))).toBe('PDF_ACTIVE_CONTENT');
  });
});
