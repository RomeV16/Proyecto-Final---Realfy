import { deflateSync } from 'node:zlib';
import { analyzePdfStructure, compareWithReader, explainPdfStructure, inspectPdfStructure, type PdfStructureRules } from './pdf-structure';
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
  manyKeysPdf,
  observeBufferUse,
  LOOSE_DELIMITER_ACTIONS,
  looseDelimiterPdf,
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

/**
 * Rendimiento sin reloj: `work` cuenta los pasos que da el analizador (bytes que recorre, búsquedas, bytes que
 * descomprime, lecturas de posiciones). Se comprueba que crece linealmente con el archivo y que queda bajo un tope por
 * byte; el reloj queda solo como red muy holgada (decenas de veces lo medido) contra un costo cuadrático.
 */
const LOOSE_CLOCK_MS = 10_000;
const MAX_WORK_PER_BYTE = 6;
const workOf = (content: Buffer) => analyzePdfStructure(content, STRICT).work;
const clocked = <T>(fn: () => T): T => {
  const started = Date.now();
  const result = fn();
  expect(Date.now() - started).toBeLessThan(LOOSE_CLOCK_MS);
  return result;
};

describe('CP-3408 — el análisis es lineal y acota trabajo y memoria (N3)', () => {
  it('15 MB de escapes #41 (el caso del revisor): se corta enseguida, sin pasar el archivo a texto', () => {
    const escapes = Buffer.from(`%PDF-1.4\n${'#41'.repeat(Math.floor((15 * 1024 * 1024) / 3) - 4)}`, 'latin1');
    const { result, largestText } = observeBufferUse(escapes, () => clocked(() => analyzePdfStructure(escapes, STRICT)));
    expect(result.verdict.ok).toBe(false);
    expect(result.work).toBeLessThan(MAX_WORK_PER_BYTE * escapes.length);
    expect(largestText).toBeLessThanOrEqual(64 * 1024);
  });

  it('el archivo de H1 de 2 MB: trabajo lineal y sin verificar', () => {
    const attack = manyBareStreams(2 * 1024 * 1024);
    const { verdict, work } = clocked(() => analyzePdfStructure(attack, STRICT));
    expect(verdict.ok).toBe(false);
    expect(work).toBeLessThan(MAX_WORK_PER_BYTE * attack.length);
  });

  it('el doble de flujos da a lo sumo el doble y medio de trabajo; un flujo de 8 MB, trabajo lineal', () => {
    const small = manyFlateStreams(1500, 1000);
    const large = manyFlateStreams(3000, 1000);
    const w1 = clocked(() => workOf(small));
    const w2 = clocked(() => workOf(large));
    expect(w2 / w1).toBeGreaterThan(1.5);
    expect(w2 / w1).toBeLessThan(2.5);
    expect(w2).toBeLessThan(MAX_WORK_PER_BYTE * large.length);
    const big = Buffer.concat([
      textPdf('<< /Type /Catalog >>'),
      Buffer.from('4 0 obj\n<< /Length 8388608 >>\nstream\n', 'latin1'),
      Buffer.alloc(8 * 1024 * 1024, 0x41),
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
    const { largestText, result } = observeBufferUse(big, () => clocked(() => workOf(big)));
    expect(result).toBeLessThan(MAX_WORK_PER_BYTE * big.length);
    expect(largestText).toBeLessThanOrEqual(64 * 1024);
  });

  it('el trabajo cuenta los pasos de verdad: dos archivos del mismo tamaño y distinta forma dan trabajos distintos', () => {
    const dense = manyKeysPdf(2000, 4);
    const flat = Buffer.concat([textPdf('<< /Type /Catalog >>'), Buffer.alloc(dense.length, 0x20)]);
    expect(workOf(dense)).toBeGreaterThan(workOf(flat));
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

describe('CP-3428 — un símbolo suelto que pdf.js toma como valor no se puede verificar (U1)', () => {
  it.each(Object.keys(LOOSE_DELIMITER_ACTIONS) as Array<keyof typeof LOOSE_DELIMITER_ACTIONS>)('%s, como /OpenAction y en un marcador', (key) => {
    for (const place of ['openaction', 'outline'] as const) {
      expect([key, place, explainPdfStructure(looseDelimiterPdf(LOOSE_DELIMITER_ACTIONS[key], place), STRICT)]).toEqual([
        key,
        place,
        { ok: false, cause: 'unverifiable', detail: expect.stringMatching(/^símbolo suelto|^cierre que no corresponde/) },
      ]);
    }
  });

  it('las llaves de una función PostScript dentro de los datos de un flujo no molestan', () => {
    const fn = '{ 360 mul sin 2 div exch 360 mul sin 2 div add }';
    const pdf = textPdf('<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>', `<< /FunctionType 4 /Domain [-1 1 -1 1] /Range [-1 1] /Length ${fn.length} >>\nstream\n${fn}\nendstream`);
    expect(inspectPdfStructure(pdf, STRICT)).toEqual({ ok: true });
  });
});

describe('CP-3431 — miles de diccionarios no llevan el hilo al tope de memoria (U3)', () => {
  it('99 000 objetos de 16 claves (el caso del revisor): no se puede verificar por el tope de claves, con poco trabajo', () => {
    const pdf = manyKeysPdf(99_000);
    const { verdict, work } = analyzePdfStructure(pdf, STRICT);
    expect(verdict).toEqual({ ok: false, cause: 'unverifiable', detail: 'demasiadas claves' });
    expect(work).toBeLessThan(MAX_WORK_PER_BYTE * pdf.length);
  });

  it('un documento grande común (5000 objetos de 8 claves) pasa', () => {
    expect(inspectPdfStructure(manyKeysPdf(5_000, 8), STRICT)).toEqual({ ok: true });
  });
});

describe('CP-3975 — mailto: solo en un enlace, solo con los parámetros permitidos y solo si el propósito lo admite', () => {
  const MAIL: PdfStructureRules = { ...STRICT, allowMailto: true };
  const withLink = (uri: string) => [...INERT_CASES.link_https.slice(0, -1), [4, `<< /Type /Annot /Subtype /Link /Rect [0 0 100 100] /A << /S /URI /URI (${uri}) >> >>`] as [number, string]];
  const inCatalog = (uri: string) => [[1, `<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /URI /URI (${uri}) >> >>`] as [number, string], ...INERT_CASES.plain.slice(1)];

  it.each(['mailto:atencion@proveedor.example', 'MAILTO:atencion@proveedor.example?subject=Consulta%20de%20boleta&cc=a@b.example'])(
    'un enlace %s pasa si el propósito lo admite y se rechaza si no',
    (uri) => {
      for (const mode of OBJECT_STREAM_MODES) {
        expect([mode, inspectPdfStructure(objectStreamDocument(withLink(uri), mode), MAIL)]).toEqual([mode, { ok: true }]);
        expect([mode, inspectPdfStructure(objectStreamDocument(withLink(uri), mode), STRICT)]).toEqual([mode, { ok: false, cause: 'actions' }]);
      }
    },
  );

  it.each([
    'mailto:a@b.example?attach=/etc/passwd',
    'mailto:a@b.example?subject=x&attachment=C:/secreto.txt',
    'mailto:a@b.example?%61ttach=/etc/passwd',
    'mailto:a@b.example?subject=x%0Abcc=otro@b.example',
    'file:///C:/Windows/calc.exe',
    'javascript:alert(1)',
    '/relativo/boleta.pdf',
  ])('%s se rechaza aunque el propósito admita mailto', (uri) => {
    expect(inspectPdfStructure(objectStreamDocument(withLink(uri), 'flate'), MAIL)).toEqual({ ok: false, cause: 'actions' });
  });

  it('un mailto en un disparador (al abrir el documento) se rechaza siempre', () => {
    expect(inspectPdfStructure(objectStreamDocument(inCatalog('mailto:a@b.example'), 'flate'), MAIL)).toEqual({ ok: false, cause: 'actions' });
  });

  it('con mailto admitido pero sin enlaces web, un enlace https se rechaza', () => {
    expect(inspectPdfStructure(objectStreamDocument(INERT_CASES.link_https, 'flate'), { ...STRICT, allowWebLinks: false, allowMailto: true })).toEqual({ ok: false, cause: 'actions' });
  });
});
