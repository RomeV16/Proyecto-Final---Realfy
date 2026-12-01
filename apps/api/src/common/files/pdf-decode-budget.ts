import { constants as zlibConstants, createInflate, inflateSync } from 'node:zlib';
import { decodeAscii85, decodeAsciiHex } from './pdf-structure';

/** Bytes que un PDF puede ocupar descomprimido, sumando todos sus flujos: una boleta real queda muy por debajo. */
export const MAX_DECODED_PDF_BYTES = 128 * 1024 * 1024;

/** Cuánto hacia atrás se mira para encontrar el diccionario de un flujo. */
const DICT_LOOKBACK_BYTES = 4096;

/** La descompresión de un PDF superó el tope: el archivo se rechaza sin leerlo más. */
export class DecodedBudgetExceededError extends Error {
  constructor(readonly limit: number) {
    super('PDF decoded size over the limit');
    this.name = 'DecodedBudgetExceededError';
  }
}

const unescapeName = (raw: string): string => raw.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));

const ABBREVIATIONS: Record<string, string> = { Fl: 'FlateDecode', A85: 'ASCII85Decode', AHx: 'ASCIIHexDecode', LZW: 'LZWDecode', RL: 'RunLengthDecode' };

/** Los filtros del diccionario del flujo, en orden y con los nombres abreviados ya resueltos. Sin `/Filter`: vacío. */
function filtersOf(dict: string): string[] {
  const at = dict.search(/\/F(?:ilter|#[0-9a-fA-F]{2}[A-Za-z#0-9]*)?(?![A-Za-z#0-9])/);
  if (at < 0) return [];
  const match = /^\/[^\s/<>[\]()]*\s*(\[[^\]]*\]|\/[^\s/<>[\]()]+)/.exec(dict.slice(at));
  if (!match) return [];
  return [...match[1].matchAll(/\/([^\s/<>[\]()]+)/g)].map((m) => {
    const name = unescapeName(m[1]);
    return ABBREVIATIONS[name] ?? name;
  });
}

/** Cuenta los bytes de un flujo comprimido a medida que salen, sin guardarlos, y corta al pasar `left`. Datos ilegibles: cuenta lo que dio. */
function countInflated(data: Buffer, left: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const inflate = createInflate({ finishFlush: zlibConstants.Z_SYNC_FLUSH });
    let n = 0;
    inflate.on('data', (chunk: Buffer) => {
      n += chunk.length;
      if (n > left) {
        inflate.destroy();
        reject(new DecodedBudgetExceededError(left));
      }
    });
    inflate.on('error', () => resolve(n));
    inflate.on('end', () => resolve(n));
    inflate.end(data);
  });
}

/**
 * Los datos de cada flujo del archivo (los que van entre `stream` y `endstream`), buscados por el texto y sin mirar
 * la estructura: lo que importa es que ningún flujo, esté o no declarado bien, se descomprima sin tope.
 */
function* streamsOf(content: Buffer): Generator<{ dict: string; data: Buffer }> {
  let pos = 0;
  for (;;) {
    const at = content.indexOf('stream', pos, 'latin1');
    if (at < 0) return;
    pos = at + 6;
    if (at >= 3 && content.toString('latin1', at - 3, at) === 'end') continue;
    let start = at + 6;
    if (content[start] === 0x0d) start++;
    if (content[start] === 0x0a) start++;
    let end = content.indexOf('endstream', start, 'latin1');
    if (end < 0) end = content.length;
    const before = content.toString('latin1', Math.max(0, at - DICT_LOOKBACK_BYTES), at);
    const dict = before.slice(Math.max(0, before.lastIndexOf('obj')));
    yield { dict, data: content.subarray(start, end) };
    pos = Math.max(pos, end);
  }
}

/**
 * Suma lo que daría descomprimir todos los flujos del PDF (`FlateDecode`, también tras ASCII85 o ASCIIHex, y con los
 * nombres escritos con `#xx`) y corta apenas pasa `max`: el flujo se descomprime de a pedazos y se descarta, así que la
 * memoria no depende de cuánto expanda el archivo. Devuelve los bytes contados; si pasa el tope, lanza
 * `DecodedBudgetExceededError`. Un flujo ilegible no cuenta (el lector tampoco lo va a poder descomprimir).
 */
export async function assertDecodedWithinBudget(content: Buffer, max: number = MAX_DECODED_PDF_BYTES): Promise<number> {
  let total = 0;
  for (const { dict, data } of streamsOf(content)) {
    const declared = filtersOf(dict);
    // Sin `/Filter` legible se prueba igual como Flate: un diccionario ofuscado no escapa del tope.
    const filters = declared.length > 0 ? declared : ['FlateDecode'];
    // PDF.js también decodifica LZW y RunLength y no se pueden medir con el mismo tope: no se admiten (ninguna boleta los usa hoy).
    if (filters.some((f) => f === 'LZWDecode' || f === 'RunLengthDecode')) throw new DecodedBudgetExceededError(max);
    let bytes = data;
    for (let i = 0; i < filters.length; i++) {
      const name = filters[i];
      const last = i === filters.length - 1;
      if (name === 'ASCIIHexDecode') bytes = decodeAsciiHex(bytes);
      else if (name === 'ASCII85Decode') bytes = decodeAscii85(bytes);
      else if (name === 'FlateDecode' && last) total += await countInflated(bytes, max - total);
      else if (name === 'FlateDecode') {
        try {
          bytes = inflateSync(bytes, { maxOutputLength: max - total + 1, finishFlush: zlibConstants.Z_SYNC_FLUSH });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new DecodedBudgetExceededError(max);
          break;
        }
        total += bytes.length;
      } else break;
      if (total > max) throw new DecodedBudgetExceededError(max);
    }
  }
  return total;
}
