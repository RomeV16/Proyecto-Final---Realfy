import { deflateSync } from 'node:zlib';

/**
 * PDF armados para las pruebas del almacén (revisión del PR #284). Se generan en la prueba: no hay binarios en el
 * repositorio. Todos abren en pdf.js con la acción intacta; cada variante esconde el catálogo con
 * `/OpenAction << /S /JavaScript … >>` de una forma distinta dentro de un flujo de objetos comprimido.
 *
 * - `normal`: flujo de objetos con `/Type /ObjStm`.
 * - `objkey`: una clave extra cuyo nombre contiene `obj` en el diccionario del flujo.
 * - `cr`: la palabra `stream` seguida solo de CR.
 * - `notype`: el flujo de objetos sin `/Type /ObjStm` (pdf.js no lo exige).
 * - `predictor`: comprimido con el predictor PNG «Up» (`/DecodeParms << /Predictor 12 /Columns 8 >>`).
 */
export type PdfVariant = 'normal' | 'objkey' | 'cr' | 'notype' | 'predictor' | 'hexflate';
/** Las cuatro evasiones del revisor y la normal. */
export const PDF_VARIANTS: readonly PdfVariant[] = ['normal', 'objkey', 'cr', 'notype', 'predictor'];
/**
 * `hexflate`: el flujo de objetos con dos filtros encadenados (`[/ASCIIHexDecode /FlateDecode]`). El escaneo de bytes
 * no descomprime cadenas de filtros: solo la ve la revisión estructural con pdf.js.
 */

const CATALOG_WITH_JS = '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >> >>';
const CATALOG_PLAIN = '<< /Type /Catalog /Pages 2 0 R >>';

function pngUp(raw: Buffer, columns: number): Buffer {
  const rows = Math.ceil(raw.length / columns);
  const padded = Buffer.alloc(rows * columns, 0x20);
  raw.copy(padded);
  const out: Buffer[] = [];
  let prev = Buffer.alloc(columns);
  for (let r = 0; r < rows; r++) {
    const row = padded.subarray(r * columns, (r + 1) * columns);
    const filtered = Buffer.alloc(columns);
    for (let i = 0; i < columns; i++) filtered[i] = (row[i] - prev[i]) & 0xff;
    out.push(Buffer.from([2]), filtered);
    prev = row;
  }
  return Buffer.concat(out);
}

/** PDF 1.7 con tabla de referencias en flujo y el catálogo dentro de un flujo de objetos. */
export function objectStreamPdf(variant: PdfVariant, options: { active?: boolean } = {}): Buffer {
  const inner: Array<[number, string]> = [
    [1, options.active === false ? CATALOG_PLAIN : CATALOG_WITH_JS],
    [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'],
  ];
  let header = '';
  let body = '';
  const offsets: number[] = [];
  for (const [, text] of inner) {
    offsets.push(body.length);
    body += `${text}\n`;
  }
  inner.forEach(([n], i) => {
    header += `${n} ${offsets[i]} `;
  });
  header += '\n';
  let raw: Buffer = Buffer.from(header + body, 'latin1');
  let decodeParms = '';
  if (variant === 'predictor') {
    raw = pngUp(raw, 8);
    decodeParms = ' /DecodeParms << /Predictor 12 /Columns 8 >>';
  }
  const deflated = deflateSync(raw);
  const packed = variant === 'hexflate' ? Buffer.from(`${deflated.toString('hex')}>`, 'latin1') : deflated;
  const filter = variant === 'hexflate' ? '[/ASCIIHexDecode /FlateDecode]' : '/FlateDecode';
  const first = Buffer.byteLength(header, 'latin1');
  const typePart = variant === 'notype' ? '' : '/Type /ObjStm ';
  const extra = variant === 'objkey' ? ' /Xobj true' : '';
  const keyword = variant === 'cr' ? 'stream\r' : 'stream\n';
  let pdf: Buffer = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1');
  const off4 = pdf.length;
  pdf = Buffer.concat([
    pdf,
    Buffer.from(`4 0 obj\n<< ${typePart}/N 3 /First ${first} /Length ${packed.length} /Filter ${filter}${decodeParms}${extra} >>\n${keyword}`, 'latin1'),
    packed,
    Buffer.from('\nendstream\nendobj\n', 'latin1'),
  ]);
  const off5 = pdf.length;
  const entry = (type: number, a: number, b: number) => {
    const e = Buffer.alloc(7);
    e[0] = type;
    e.writeUInt32BE(a, 1);
    e.writeUInt16BE(b, 5);
    return e;
  };
  const xref = Buffer.concat([entry(0, 0, 65535), entry(2, 4, 0), entry(2, 4, 1), entry(2, 4, 2), entry(1, off4, 0), entry(1, off5, 0)]);
  return Buffer.concat([
    pdf,
    Buffer.from(`5 0 obj\n<< /Type /XRef /Size 6 /W [1 4 2] /Root 1 0 R /Length ${xref.length} >>\nstream\n`, 'latin1'),
    xref,
    Buffer.from(`\nendstream\nendobj\nstartxref\n${off5}\n%%EOF\n`, 'latin1'),
  ]);
}

/** PDF clásico (tabla de referencias en texto) con los objetos dados; el 1 es el catálogo y el 2, las páginas. */
export function classicPdf(objects: string[]): Buffer {
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((text, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${text}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** Un PDF de una página sin nada activo. */
export const plainPdf = (): Buffer =>
  classicPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ]);

/** Una página con una anotación de enlace cuya acción es la dada (`<< /S /Launch /F (cmd.exe) >>`, por ejemplo). */
export const pdfWithLinkAction = (action: string): Buffer =>
  classicPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>',
    `<< /Type /Annot /Subtype /Link /Rect [0 0 100 100] /A ${action} >>`,
  ]);

/** El archivo del revisor de H1: `stream\nendstream ` repetido sin ningún `obj`, del tamaño pedido. */
export function manyBareStreams(bytes: number): Buffer {
  const unit = 'stream\nendstream ';
  return Buffer.from(`%PDF-1.4\n${unit.repeat(Math.max(1, Math.floor(bytes / unit.length)))}`, 'latin1');
}

/** Un PDF con `count` objetos, cada uno con un flujo comprimido inocuo de unos `size` bytes de contenido. */
export function manyFlateStreams(count: number, size: number): Buffer {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const content = Buffer.from('BT /F1 12 Tf 10 10 Td (hola) Tj ET\n'.repeat(Math.ceil(size / 36)).slice(0, size), 'latin1');
  for (let i = 0; i < count; i++) {
    const packed = deflateSync(Buffer.concat([content, Buffer.from(String(i))]));
    parts.push(
      Buffer.from(`${i + 1} 0 obj\n<< /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
      packed,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    );
  }
  parts.push(Buffer.from('trailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}
