import { deflateSync } from 'node:zlib';
import { analyzePdfStructure, compareWithReader, inspectPdfStructure, type PdfStructureRules } from './pdf-structure';
import {
  ACTIVE_CASES,
  HIDDEN_OBJECT_PLACES,
  INERT_CASES,
  hiddenObjectPdf,
  shiftedXrefPdf,
  decodeParmsByReferencePdf,
  headerCommentPdf,
  hiddenActionPdf,
  linkActionPdf,
  reviewerObjectStreamPdf,
  OBJECT_STREAM_MODES,
  PDF_VARIANTS,
  manyBareStreams,
  manyFlateStreams,
  objectStreamDocument,
  objectStreamPdf,
  plainPdf,
} from './pdf-samples.testing';

const STRICT: PdfStructureRules = { rejectEncrypted: true, rejectActive: true, allowWebLinks: true };

/** Un PDF de una línea por objeto, en texto, sin tabla de referencias (pdf.js lo repara). */
function textPdf(...objects: string[]): Buffer {
  return Buffer.from(`%PDF-1.7\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
}

/** Tiempo de la mejor de tres corridas (la máquina compartida mete ruido). */
function bestTime(fn: () => unknown): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i++) {
    const start = process.hrtime.bigint();
    fn();
    best = Math.min(best, Number(process.hrtime.bigint() - start) / 1e6);
  }
  return best;
}

/**
 * Revisión de la estructura de un PDF (N2 de la segunda pasada del revisor del PR #284): se recorren todos los
 * objetos, también los de los flujos de objetos, y se mira cada diccionario como lo vería un lector. Se rechaza toda
 * acción que no sea ir a un destino del documento o un enlace http(s), los adjuntos, XFA y JavaScript; lo que no se
 * puede interpretar con certeza no se puede verificar.
 */
describe('CP-3405 — toda acción que no sea un destino interno o un enlace web se rechaza, guarde como se guarde el objeto', () => {
  for (const [name, { objs, expected }] of Object.entries(ACTIVE_CASES)) {
    it.each(OBJECT_STREAM_MODES)(`${name}, con el flujo de objetos %s`, (mode) => {
      expect(inspectPdfStructure(objectStreamDocument(objs, mode), STRICT)).toEqual({ ok: false, cause: expected });
    });
  }

  it('las evasiones de la primera pasada siguen rechazadas', () => {
    for (const variant of PDF_VARIANTS) {
      expect([variant, inspectPdfStructure(objectStreamPdf(variant), STRICT)]).toEqual([variant, { ok: false, cause: 'actions' }]);
    }
    expect(inspectPdfStructure(objectStreamPdf('hexflate'), STRICT)).toEqual({ ok: false, cause: 'actions' });
  });

  it('una actualización incremental en texto que agrega una acción, y un PDF con la tabla rota, también', () => {
    const clean = objectStreamDocument(INERT_CASES.plain, 'image');
    const update = Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R /OpenAction 6 0 R >>\nendobj\n6 0 obj\n<< /S /Launch /F (calc.exe) >>\nendobj\n%%EOF\n', 'latin1');
    expect(inspectPdfStructure(Buffer.concat([clean, update]), STRICT)).toEqual({ ok: false, cause: 'actions' });
    const broken = Buffer.from(objectStreamDocument(ACTIVE_CASES.launch_openaction.objs, 'image').toString('latin1').replace(/startxref\n\d+/, 'startxref\n999999'), 'latin1');
    expect(inspectPdfStructure(broken, STRICT)).toEqual({ ok: false, cause: 'actions' });
  });

  it('las anotaciones multimedia que un lector de escritorio corre sin una acción (3D con su guion, película, sonido) también', () => {
    const catalog = '<< /Type /Catalog /Pages 2 0 R >>';
    const pages = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
    const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>';
    for (const annot of [
      '<< /Type /Annot /Subtype /3D /Rect [0 0 10 10] /3DD 5 0 R >>',
      '<< /Type /Annot /Subtype /Movie /Rect [0 0 10 10] /Movie << /F (a.mov) >> >>',
      '<< /Type /Annot /Subtype /Sound /Rect [0 0 10 10] /Sound 5 0 R >>',
      '<< /Type /Annot /Subtype /Square /Rect [0 0 10 10] /X << /OnInstantiate 5 0 R >> >>',
    ]) {
      for (const mode of OBJECT_STREAM_MODES) {
        const verdict = inspectPdfStructure(objectStreamDocument([[1, catalog], [2, pages], [3, page], [4, annot]], mode), STRICT);
        expect([annot, mode, verdict]).toEqual([annot, mode, { ok: false, cause: 'actions' }]);
      }
    }
    // Una anotación común (un subrayado, un cuadrado) no.
    const square = '<< /Type /Annot /Subtype /Square /Rect [0 0 10 10] >>';
    expect(inspectPdfStructure(objectStreamDocument([[1, catalog], [2, pages], [3, page], [4, square]], 'flate'), STRICT)).toEqual({ ok: true });
  });
});

describe('CP-3419 — pdf.js no puede leer un objeto donde el analizador no lee (datos de un flujo, comentario, texto)', () => {
  it.each(HIDDEN_OBJECT_PLACES)('un catálogo con Launch escondido (%s) no se puede verificar', (place) => {
    expect(inspectPdfStructure(hiddenObjectPdf(place), STRICT)).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('lo común pasa: PDF clásico, con flujos de referencias, con actualizaciones y con la tabla corrida unos bytes', () => {
    expect(inspectPdfStructure(plainPdf(), STRICT)).toEqual({ ok: true });
    expect(inspectPdfStructure(shiftedXrefPdf(), STRICT)).toEqual({ ok: true });
    for (const mode of OBJECT_STREAM_MODES) expect([mode, inspectPdfStructure(objectStreamDocument(INERT_CASES.plain, mode), STRICT)]).toEqual([mode, { ok: true }]);
    for (const variant of PDF_VARIANTS) expect(inspectPdfStructure(objectStreamPdf(variant, { active: false }), STRICT)).toEqual({ ok: true });
  });

  it('un objeto de un flujo de objetos cuya posición apunta dentro de un texto de otro no se puede verificar', () => {
    const holder = '(<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /Lau#6Ech /F (calc.exe) >> >> 0 0)';
    for (const mode of OBJECT_STREAM_MODES) {
      const pdf = objectStreamDocument([[5, holder], ...INERT_CASES.plain.slice(1)], mode, { num: 1, marker: '<< /Type /Catalog' });
      expect([mode, inspectPdfStructure(pdf, STRICT)]).toEqual([mode, { ok: false, cause: 'unverifiable' }]);
    }
  });

  it('un perfil de color ICC (/N sin /First) no es un flujo de objetos', () => {
    const icc = '<< /N 3 /Alternate /DeviceRGB /Length 4 >>\nstream\nabcd\nendstream';
    expect(inspectPdfStructure(textPdf('<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>', icc), STRICT)).toEqual({ ok: true });
  });

  it('la palabra obj suelta en un texto o en los datos de una imagen no molesta si no forma un encabezado', () => {
    const pdf = textPdf('<< /Type /Catalog /Pages 2 0 R /Title (un obj y 12 obj sueltos) >>', '<< /Type /Pages /Kids [] /Count 0 >>');
    expect(inspectPdfStructure(pdf, STRICT)).toEqual({ ok: true });
  });
});

describe('CP-3406 — lo inerte pasa: destinos internos, enlaces web si el propósito los admite, estructura etiquetada', () => {
  for (const [name, objs] of Object.entries(INERT_CASES)) {
    it.each(OBJECT_STREAM_MODES)(`${name}, con el flujo de objetos %s`, (mode) => {
      expect(inspectPdfStructure(objectStreamDocument(objs, mode), STRICT)).toEqual({ ok: true });
    });
  }

  it('un enlace web se rechaza si el propósito no admite enlaces', () => {
    expect(inspectPdfStructure(objectStreamDocument(INERT_CASES.link_https), { ...STRICT, allowWebLinks: false })).toEqual({
      ok: false,
      cause: 'actions',
    });
  });

  it('las variantes de la primera pasada sin acción pasan, y un PDF de una página también', () => {
    for (const variant of [...PDF_VARIANTS, 'hexflate' as const]) {
      expect([variant, inspectPdfStructure(objectStreamPdf(variant, { active: false }), STRICT)]).toEqual([variant, { ok: true }]);
    }
    expect(inspectPdfStructure(plainPdf(), STRICT)).toEqual({ ok: true });
  });

  it('palabras de acciones dentro de un texto no cuentan', () => {
    expect(inspectPdfStructure(textPdf('<< /Type /Catalog /Title (manual de /JavaScript y /Launch) /Subject <2F4A53> >>'), STRICT)).toEqual({ ok: true });
  });
});

describe('CP-3407 — lo que no se puede interpretar con certeza no se puede verificar', () => {
  it('un flujo de objetos con un filtro que no se sabe deshacer, o que no descomprime', () => {
    const lzw = Buffer.from('%PDF-1.7\n9 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /LZWDecode /Length 4 >>\nstream\nabcd\nendstream\nendobj\n%%EOF\n', 'latin1');
    expect(inspectPdfStructure(lzw, STRICT)).toEqual({ ok: false, cause: 'unverifiable' });
    const broken = Buffer.from('%PDF-1.7\n9 0 obj\n<< /N 1 /First 4 /Filter /FlateDecode /Length 10 >>\nstream\nno-es-zlib\nendstream\nendobj\n%%EOF\n', 'latin1');
    expect(inspectPdfStructure(broken, STRICT)).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('la palabra stream sin un diccionario antes, y un predictor TIFF en un flujo de objetos', () => {
    expect(inspectPdfStructure(manyBareStreams(64 * 1024), STRICT)).toEqual({ ok: false, cause: 'unverifiable' });
    const tiff = Buffer.concat([
      Buffer.from('%PDF-1.7\n9 0 obj\n<< /N 1 /First 4 /Filter /FlateDecode /DecodeParms << /Predictor 2 /Columns 8 >> /Length 9 >>\nstream\n', 'latin1'),
      deflateSync(Buffer.from('1 0 << >>')),
      Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
    ]);
    expect(inspectPdfStructure(tiff, STRICT)).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('un cifrado escrito con escapes en el diccionario de la tabla de referencias es cifrado; con la regla que lo admite, no', () => {
    const encrypted = Buffer.from(objectStreamDocument(INERT_CASES.plain).toString('latin1').replace('/Type /XRef', '/Type /XRef /Encr#79pt 9 0 R'), 'latin1');
    expect(inspectPdfStructure(encrypted, STRICT)).toEqual({ ok: false, cause: 'encrypted' });
    // Cifrado y admitido: los flujos de objetos están cifrados y no se pueden revisar.
    expect(inspectPdfStructure(encrypted, { ...STRICT, rejectEncrypted: false })).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('con la regla que admite contenido activo, solo se mira el cifrado', () => {
    expect(inspectPdfStructure(objectStreamDocument(ACTIVE_CASES.launch_openaction.objs), { ...STRICT, rejectActive: false })).toEqual({ ok: true });
  });
});

describe('CP-3408 — el análisis es lineal y acota tiempo y memoria (N3)', () => {
  it('15 MB de escapes #41 (el caso del revisor) se resuelven en menos de 1,5 s sin pedir cientos de MB', () => {
    const escapes = Buffer.from(`%PDF-1.4\n${'#41'.repeat(Math.floor((15 * 1024 * 1024) / 3) - 4)}`, 'latin1');
    const rssBefore = process.resourceUsage().maxRSS;
    const started = Date.now();
    const verdict = inspectPdfStructure(escapes, STRICT);
    expect(Date.now() - started).toBeLessThan(1500);
    expect((process.resourceUsage().maxRSS - rssBefore) / 1024).toBeLessThan(150);
    expect(verdict.ok).toBe(false);
  });

  it('el archivo de H1 de 2 MB se resuelve en menos de 1 s', () => {
    expect(bestTime(() => inspectPdfStructure(manyBareStreams(2 * 1024 * 1024), STRICT))).toBeLessThan(1000);
  });

  it('el doble de flujos tarda menos del triple y medio; un flujo de 8 MB, menos de 1 s', () => {
    const t1 = bestTime(() => inspectPdfStructure(manyFlateStreams(1500, 1000), STRICT));
    const t2 = bestTime(() => inspectPdfStructure(manyFlateStreams(3000, 1000), STRICT));
    expect(t2).toBeLessThan(2000);
    expect(t2 / Math.max(t1, 1)).toBeLessThan(3.5);
    const big = Buffer.concat([
      textPdf('<< /Type /Catalog >>'),
      Buffer.from('4 0 obj\n<< /Length 8388608 >>\nstream\n', 'latin1'),
      Buffer.alloc(8 * 1024 * 1024, 0x41),
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
    expect(bestTime(() => inspectPdfStructure(big, STRICT))).toBeLessThan(1000);
  });
});

describe('CP-3424 — la comparación con lo que leyó pdf.js', () => {
  const pdf = plainPdf();
  const { verdict, definitions } = analyzePdfStructure(pdf, STRICT);
  const at = (num: number) => pdf.toString('latin1').indexOf(`${num} 0 obj`);
  const catalog = 'd:Pages,Type|S=|T=Catalog';

  it('el analizador deja de dónde y con qué forma leyó cada objeto', () => {
    expect(verdict).toEqual({ ok: true });
    expect(definitions.get(1)).toEqual([{ loc: `at:${at(1)}`, fp: catalog }]);
  });

  it('lo mismo que leyó pdf.js no es una diferencia; otro lugar, otra forma u otro objeto sí', () => {
    expect(compareWithReader(pdf, definitions, [{ num: 1, where: { kind: 'at', offset: at(1) }, fp: catalog }])).toBeNull();
    // pdf.js lee desde la posición y saltea espacios: una posición un poco antes es el mismo lugar.
    expect(compareWithReader(pdf, definitions, [{ num: 1, where: { kind: 'at', offset: at(1) - 1 }, fp: catalog }])).toBeNull();
    expect(compareWithReader(pdf, definitions, [{ num: 1, where: { kind: 'at', offset: at(2) }, fp: catalog }])).toMatch(/objeto 1 de un lugar/);
    expect(compareWithReader(pdf, definitions, [{ num: 1, where: { kind: 'at', offset: at(1) }, fp: 'd:F,S|S=Launch|T=' }])).toMatch(/objeto 1 con otra forma/);
    expect(compareWithReader(pdf, definitions, [{ num: 9, where: { kind: 'stm', stm: 20, index: 0 }, fp: 'v' }])).toMatch(/objeto 9/);
  });
});

const notOk = (content: Buffer) => {
  const verdict = inspectPdfStructure(content, STRICT);
  return verdict.ok ? 'pasa' : verdict.cause;
};
const PAYLOADS = ['js', 'launch'] as const;
const TRIGGERS = ['openaction', 'link'] as const;
const COMBINATIONS = PAYLOADS.flatMap((p) => TRIGGERS.map((t) => [p, t] as const));

describe('CP-3420 — la cabecera de un flujo de objetos se lee como pdf.js (T1)', () => {
  it.each(COMBINATIONS)('un comentario en la cabecera no esconde el objeto (%s, %s)', (payload, trigger) => {
    expect(['actions', 'unverifiable']).toContain(notOk(headerCommentPdf(payload, trigger)));
  });

  it('una cabecera que no es exactamente N pares de enteros no se puede verificar', () => {
    const top: Array<[number, string]> = [[1, '<< /Type /Catalog /Pages 2 0 R >>'], [2, '<< /Type /Pages /Kids [] /Count 0 >>']];
    const make = (header: string, n: number) => reviewerObjectStreamPdf({ top, content: `${header}<< /K 1 >> << /L 2 >>`, first: header.length, n, entries: [] });
    expect(notOk(make('7 0 8 10 ', 2))).toBe('pasa');
    expect(notOk(make('7 0 8 10 9 ', 2))).toBe('unverifiable');
    expect(notOk(make('7 0 8 ', 2))).toBe('unverifiable');
    expect(notOk(make('7 0 x 10 ', 2))).toBe('unverifiable');
    expect(notOk(make('7 0 8 1.5 ', 2))).toBe('unverifiable');
    // Posiciones que bajan: pdf.js no lee ese flujo.
    expect(notOk(make('7 10 8 0 ', 2))).toBe('unverifiable');
  });

  it('cada objeto se lee en su propio tramo, como pdf.js', () => {
    const top: Array<[number, string]> = [[1, '<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>'], [2, '<< /Type /Pages /Kids [] /Count 0 >>']];
    const body = '<< /S /GoTo /D [2 0 R] >> << /S /Launch /F (calc.exe) >>';
    const header = `5 0 6 ${body.indexOf('<< /S /Launch')} `;
    expect(notOk(reviewerObjectStreamPdf({ top, content: header + body, first: header.length, n: 2, entries: [[5, 0], [6, 1]] }))).toBe('actions');
  });
});

describe('CP-3421 — las entradas indirectas del diccionario de un flujo de objetos se resuelven (T2)', () => {
  it.each(COMBINATIONS)('un /DecodeParms por referencia se aplica (%s, %s)', (payload, trigger) => {
    expect(notOk(decodeParmsByReferencePdf(payload, trigger))).toBe('actions');
  });

  it('un GoTo con /Next hacia un Launch escondido detrás de un /DecodeParms por referencia se rechaza', () => {
    const pdf = reviewerObjectStreamPdf({
      top: [
        [1, '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /GoTo /D [3 0 R /Fit] /Next 5 0 R >> >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'],
      ],
      content: '5 0 << /S /Launch /F (calc.exe) >>',
      first: 4,
      n: 1,
      entries: [[5, 0]],
      predictorByReference: true,
    });
    expect(notOk(pdf)).toBe('actions');
  });

  it('una referencia que no se puede resolver sin ambigüedad no se puede verificar; /N y /First por referencia se resuelven', () => {
    const base = decodeParmsByReferencePdf('launch', 'openaction').toString('latin1');
    // El objeto 21 no existe.
    expect(notOk(Buffer.from(base.replace('21 0 obj\n', '22 0 obj\n'), 'latin1'))).toBe('unverifiable');
    // El objeto 21 está dos veces con valores distintos (una actualización que lo cambia).
    const twice = Buffer.concat([Buffer.from(base, 'latin1'), Buffer.from('21 0 obj\n<< /Predictor 12 /Columns 8 >>\nendobj\n', 'latin1')]);
    expect(notOk(twice)).toBe('unverifiable');
    const nByRef = Buffer.from(base.replace('/N 1 /First 4', '/N 23 0 R /First 24 0 R'), 'latin1');
    expect(notOk(Buffer.concat([nByRef, Buffer.from('23 0 obj\n1\nendobj\n24 0 obj\n4\nendobj\n', 'latin1')]))).toBe('actions');
  });
});

describe('CP-3422 — una clave repetida en un diccionario no se puede verificar (T3)', () => {
  it('/S dos veces en una acción escondida, y cualquier clave repetida en cualquier diccionario', () => {
    expect(notOk(hiddenActionPdf('<< /S /Launch /F (calc.exe) /S /GoTo /D [3 0 R /Fit] >>'))).toBe('unverifiable');
    expect(notOk(textPdf('<< /Type /Catalog /Pages 2 0 R /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>'))).toBe('unverifiable');
    expect(notOk(textPdf('<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 /Count 0 >>'))).toBe('unverifiable');
    expect(notOk(textPdf('<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>', '<< /Length 0 /Length 4 >>\nstream\n\nendstream'))).toBe('unverifiable');
    expect(notOk(linkActionPdf('<< /S /GoTo /D [3 0 R] /D [3 0 R /Fit] >>'))).toBe('unverifiable');
  });

  it('un diccionario de nombres a destinos con un nombre repetido (como los de Google Docs) se lee como pdf.js: el último', () => {
    const dests = '<< /h.abc [3 0 R /Fit] /h.abc [3 0 R /XYZ 0 0 0] >>';
    expect(notOk(textPdf('<< /Type /Catalog /Pages 2 0 R /Dests 3 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>', dests))).toBe('pasa');
  });

  it('el /Next de un marcador es el hermano siguiente, no una acción', () => {
    const outline = textPdf(
      '<< /Type /Catalog /Pages 2 0 R /Outlines 3 0 R >>',
      '<< /Type /Pages /Kids [] /Count 0 >>',
      '<< /Type /Outlines /First 4 0 R /Last 5 0 R /Count 2 >>',
      '<< /Title (a) /Parent 3 0 R /Next 5 0 R /Dest [2 0 R /Fit] >>',
      '<< /Title (b) /Parent 3 0 R /Prev 4 0 R /A << /S /GoTo /D [2 0 R /Fit] >> >>',
    );
    expect(notOk(outline)).toBe('pasa');
  });
});

describe('CP-3423 — lista blanca de acciones en todo lugar donde va una acción (T4)', () => {
  it('un nombre con un byte de control no se puede verificar', () => {
    expect(notOk(hiddenActionPdf('<< /S /Launch#00 /F (calc.exe) >>'))).toBe('unverifiable');
    expect(notOk(textPdf('<< /Type /Catalog /Pages 2 0 R /Foo#1F 1 >>', '<< /Type /Pages /Kids [] /Count 0 >>'))).toBe('unverifiable');
  });

  it('un tipo desconocido o ausente en /A, /PA, /Next, un campo, un marcador o un /Type /Action se rechaza', () => {
    expect(notOk(linkActionPdf('<< /S /Foo /F (x) >>'))).toBe('actions');
    expect(notOk(linkActionPdf('<< /F (x) >>'))).toBe('actions');
    expect(notOk(linkActionPdf('<< /S /GoTo /D [3 0 R /Fit] /Next << /S /Foo >> >>'))).toBe('actions');
    expect(notOk(linkActionPdf('<< /S /GoTo /D [3 0 R /Fit] /Next [<< /S /GoTo /D [3 0 R] >> << /S /Foo >>] >>'))).toBe('actions');
    const catalog = (extra: string) => `<< /Type /Catalog /Pages 2 0 R ${extra} >>`;
    const pages = '<< /Type /Pages /Kids [] /Count 0 >>';
    expect(notOk(textPdf(catalog('/Outlines 3 0 R'), pages, '<< /Type /Outlines /First 4 0 R /Count 1 >>', '<< /Title (a) /Parent 3 0 R /A << /S /Foo >> >>'))).toBe('actions');
    expect(notOk(textPdf(catalog('/AcroForm << /Fields [3 0 R] >>'), pages, '<< /FT /Btn /T (b) /A 4 0 R >>', '<< /S /Foo >>'))).toBe('actions');
    expect(notOk(textPdf(catalog(''), pages, '<< /Type /Action /S /Foo >>'))).toBe('actions');
    expect(notOk(textPdf(catalog(''), pages, '<< /Type /Annot /Subtype /Link /Rect [0 0 1 1] /PA << /S /Foo >> >>'))).toBe('actions');
    // Por referencia a un objeto sin tipo de acción, o que no está.
    expect(notOk(linkActionPdf('<< /S /GoTo /D [3 0 R] /Next 9 0 R >>'))).toBe('actions');
    expect(notOk(linkActionPdf('<< /S /GoTo /D [3 0 R] /Next 7 0 R >>'))).toBe('unverifiable');
  });

  it('lo admitido sigue pasando: GoTo, un enlace https, y los /S que no son acciones (estructura, grupo, borde, etiquetas de página)', () => {
    expect(notOk(linkActionPdf('<< /S /GoTo /D [3 0 R /Fit] /Next << /S /URI /URI (https://example.com/) >> >>'))).toBe('pasa');
    expect(notOk(linkActionPdf('<< /S /URI /URI (https://example.com/) >>'))).toBe('pasa');
    const pdf = textPdf(
      '<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [0 << /S /D >>] >> /StructTreeRoot 3 0 R >>',
      '<< /Type /Pages /Kids [] /Count 0 /Group << /S /Transparency >> >>',
      '<< /Type /StructTreeRoot /K [4 0 R] >>',
      '<< /Type /StructElem /S /Figure /BS << /S /D >> >>',
    );
    expect(notOk(pdf)).toBe('pasa');
  });
});
