import { constants as zlibConstants, inflateSync } from 'node:zlib';
import { byCode } from '../compare';
import { isAllowedLink } from './pdf-links';

/**
 * Revisión de la estructura de un PDF (ADR-0024). Es una reducción de riesgo con lista blanca y rechazo ante la duda,
 * no una garantía sobre lo que haga cualquier lector.
 *
 * pdf.js no expone las acciones que no son JavaScript (un `Launch` o un `SubmitForm` en el `/OpenAction`, en un `/AA`
 * o en un botón), así que esta revisión decide. Recorre el archivo una vez, como un lector: separa los objetos, salta
 * los datos de los flujos y, al terminar, lee los flujos de objetos (todo flujo con `/First`, sin importar `/Type`,
 * `/Subtype` ni lo que haya antes de `stream`) como pdf.js: su cabecera con el mismo análisis léxico (comentarios
 * incluidos), exactamente N pares de enteros, y cada objeto en su propio tramo; las entradas indirectas de su
 * diccionario se resuelven, y lo ambiguo no se puede verificar. Cada diccionario de cada objeto se revisa.
 *
 * Se rechaza:
 * - `encrypted`: un diccionario con `/Encrypt` (si la regla lo pide);
 * - `actions`: en todo lugar donde va una acción (`/A`, `/PA`, `/Next`, `/OpenAction`, `/AA` y todo `/Type /Action`,
 *   también por referencia), lo que no sea `GoTo` o un `URI` http(s) (si el propósito admite enlaces; nunca en
 *   `/OpenAction` ni `/AA`, que solo admiten un destino o `GoTo`); en cualquier diccionario, un `/S` de los tipos de
 *   acción del estándar que no sean esos dos; `/JS`, `/JavaScript` y el guion de una vista 3D; las anotaciones 3D, de
 *   película y de sonido;
 * - `attachments`: archivos adjuntos (`/EmbeddedFiles`, `/EF`, `/EmbeddedFile`, `FileAttachment`, `RichMedia`);
 * - `xfa`: un formulario XFA.
 *
 * Y es `unverifiable` lo que no se puede interpretar con certeza: una clave repetida en un diccionario, un nombre con un
 * byte de control, un flujo de objetos con un filtro que no se sabe deshacer o que no descomprime, un predictor TIFF,
 * una cabecera de flujo de objetos que no es exactamente N pares de enteros, una referencia del diccionario de un flujo
 * de objetos que no se resuelve sin ambigüedad, la palabra `stream` sin un diccionario antes, un tipo de acción o un
 * `URI` escritos como referencia, una acción por referencia que no se encuentra, y pasar cualquier tope de trabajo.
 *
 * Además deja, por cada objeto, de dónde lo leyó y su forma (`definitions`): el hilo de revisión los compara con lo que
 * leyó pdf.js del mismo documento (`compareWithReader`), y cualquier diferencia no se puede verificar.
 *
 * No copia el archivo entero ni lo pasa a texto: trabaja sobre el `Buffer`, con topes de símbolos, de largo de cada
 * símbolo, de profundidad, de flujos y de bytes descomprimidos.
 */
export interface PdfStructureRules {
  rejectEncrypted: boolean;
  rejectActive: boolean;
  /** Si un enlace a una dirección http(s) se admite (en un enlace; nunca en `/OpenAction` ni `/AA`). */
  allowWebLinks: boolean;
  /** Tope de bytes descomprimidos de todo el archivo (ver `assertDecodedWithinBudget`); sin valor, sin tope. */
  maxDecodedBytes?: number;
  /** Si un enlace `mailto:` se admite, con las condiciones de `pdf-links.ts` (solo en un enlace y sin parámetros peligrosos). */
  allowMailto?: boolean;
}

export type PdfStructureCause = 'encrypted' | 'actions' | 'attachments' | 'xfa' | 'unverifiable';
/** `detail` dice qué se encontró (sin nada del contenido): va al registro de la API, no al usuario. */
export type PdfStructureVerdict = { ok: true } | { ok: false; cause: PdfStructureCause; detail?: string };

/**
 * Solo para las pruebas: lee como lo hacía la versión revisada en la tercera pasada (la cabecera de un flujo de objetos
 * con una expresión regular, o sin resolver un `/DecodeParms` por referencia) o la de la cuarta (salteando un `{`, `}`,
 * `)` o `>` suelto), para comprobar que la comparación con pdf.js detecta esas diferencias por sí sola.
 */
export type PdfStructureSimulation = 'header-regex' | 'decode-parms-ignored' | 'loose-delimiters';

/** De dónde se leyó un objeto y su forma (ver `fingerprint`). */
export interface ObjectDefinition {
  loc: string;
  fp: string;
}

const MAX_TOKENS = 4_000_000;
const MAX_TOKEN_BYTES = 64 * 1024;
const MAX_STORED_STRING = 4096;
const MAX_DEPTH = 100;
const MAX_STORED_ARRAY_ITEMS = 32;
const MAX_STREAMS = 20_000;
const MAX_OBJECT_STREAMS = 5_000;
const MAX_STREAM_INFLATED_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_DECODED_BYTES = 48 * 1024 * 1024;
/** Valores que se guardan para resolver referencias: solo los chicos (números, nombres, arreglos y diccionarios cortos). */
const MAX_STORED_ENTRIES = 8;
/**
 * Claves de diccionario y objetos en todo el archivo (U3 de la cuarta pasada): un documento real queda muy lejos; uno
 * armado con miles de diccionarios llegaría al tope de memoria del hilo antes que al de símbolos.
 */
const MAX_KEYS = 1_000_000;
const MAX_DEFINITIONS = 150_000;

/** Tipos de acción del estándar. `GoTo` y `URI` se deciden aparte; cualquier otro es una acción que se rechaza. */
const ACTION_TYPES = new Set([
  'GoTo',
  'GoToR',
  'GoToE',
  'GoToDp',
  'Launch',
  'Thread',
  'URI',
  'Sound',
  'Movie',
  'Hide',
  'Named',
  'SubmitForm',
  'ResetForm',
  'ImportData',
  'SetOCGState',
  'Rendition',
  'Trans',
  'GoTo3DView',
  'JavaScript',
  'RichMediaExecute',
]);

const MULTIMEDIA_ANNOTATIONS = new Set(['3D', 'Movie', 'Sound']);

/** Claves que hacen que un diccionario importe para la revisión: acción, anotación, catálogo, flujo, referencias. */
const WEIGHTY_KEYS = new Set([
  'S',
  'Type',
  'Subtype',
  'A',
  'AA',
  'PA',
  'OpenAction',
  'Next',
  'URI',
  'JS',
  'JavaScript',
  'D',
  'F',
  'Names',
  'AcroForm',
  'XFA',
  'EmbeddedFiles',
  'EF',
  'Root',
  'Encrypt',
  'Length',
  'Filter',
  'DecodeParms',
  'DP',
  'N',
  'First',
  'W',
  'Index',
  'Prev',
  'XRefStm',
  'Kids',
  'Annots',
  'Parent',
]);

class Unverifiable extends Error {}
class Rejected extends Error {
  constructor(
    readonly cause: PdfStructureCause,
    readonly detail: string,
  ) {
    super(cause);
  }
}

type Value =
  | { k: 'name'; v: string }
  | { k: 'str'; v: string | null }
  | { k: 'num'; v: number }
  | { k: 'ref'; n: number }
  | { k: 'dict'; e: Map<string, Value> }
  | { k: 'arr'; items: Value[] }
  | { k: 'kw'; v: string };

/** Resumen de un objeto con número, para resolver una acción por referencia. Todo diccionario con `/S` es una acción. */
type ObjectSummary = { kind: 'action'; type: string } | { kind: 'dest' } | { kind: 'other' };

/** Qué se admite en una acción por referencia: un disparador (destino o `GoTo`) o un enlace (`GoTo` o `URI`). */
type ActionPlace = 'trigger' | 'link';

const isSpace = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00;
const isDelimiter = (c: number) =>
  c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x2f || c === 0x25;
const hexValue = (c: number) => (c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 0x37 : c >= 0x61 && c <= 0x66 ? c - 0x57 : -1);
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

interface Frame {
  type: 'dict' | 'arr';
  items: Value[];
  /** Arreglos largos: solo se guardan los primeros elementos (lo que importa de un arreglo es corto). */
  count: number;
}

/** Un flujo de objetos, que se lee al terminar el recorrido (sus referencias pueden estar más adelante). */
interface PendingObjectStream {
  dict: Map<string, Value>;
  start: number;
  /** Fin según el primer `endstream` (o `/Length` directo). */
  end: number;
  /** Número de objeto del flujo, o `null` si no está dentro de un objeto. */
  stm: number | null;
}

/** Estado de una revisión: los topes se cuentan sobre todo el archivo, también sobre los flujos descomprimidos. */
class Analysis {
  tokens = 0;
  /** Pasos dados: bytes que recorre el cursor, bytes buscados, descomprimidos y leídos por posición (ver `work`). */
  work = 0;
  keys = 0;
  definitionCount = 0;
  streams = 0;
  objectStreams = 0;
  decodedBytes = 0;
  /** Se vio un `/Encrypt`: los textos y los flujos están cifrados y no se pueden revisar. */
  encrypted = false;
  readonly objects = new Map<number, ObjectSummary[]>();
  readonly definitions = new Map<number, ObjectDefinition[]>();
  /** Valores chicos de los objetos del nivel de arriba, para resolver referencias. */
  readonly stored = new Map<number, Value[]>();
  readonly pendingObjectStreams: PendingObjectStream[] = [];
  /** Acciones por referencia que se resuelven al terminar, cuando ya se vieron todos los objetos. */
  readonly pendingActions: Array<{ num: number; place: ActionPlace }> = [];
  /** Posiciones de `obj` que se leyeron como encabezado de un objeto, y de `xref` y `trailer` del nivel de arriba. */
  readonly headers = new Set<number>();
  readonly xrefKeywords = new Set<number>();
  readonly trailerKeywords = new Set<number>();
  /** Posiciones a las que pdf.js puede saltar: entradas de las tablas, `startxref`, `/Prev`, `/XRefStm`. */
  readonly jumps = new Set<number>();
  /** Bytes que se pueden recorrer para leer posiciones (de la tabla y de los flujos de objetos). */
  readonly scanBudget = { left: MAX_JUMP_SCAN_BYTES };

  constructor(
    readonly rules: PdfStructureRules,
    readonly simulate: PdfStructureSimulation | null = null,
  ) {}

  record(num: number, value: Value, loc: string, topLevel: boolean): void {
    if (++this.definitionCount > MAX_DEFINITIONS) throw new Unverifiable('demasiados objetos');
    const summaries = this.objects.get(num) ?? [];
    summaries.push(summarize(value));
    this.objects.set(num, summaries);
    const definitions = this.definitions.get(num) ?? [];
    definitions.push({ loc, fp: fingerprint(value) });
    this.definitions.set(num, definitions);
    if (topLevel && isSmall(value)) {
      const stored = this.stored.get(num) ?? [];
      stored.push(value);
      this.stored.set(num, stored);
    }
  }
}

const isSmall = (value: Value): boolean =>
  value.k === 'num' ||
  value.k === 'name' ||
  (value.k === 'arr' && value.items.length <= MAX_STORED_ENTRIES) ||
  (value.k === 'dict' && value.e.size <= MAX_STORED_ENTRIES);

function summarize(value: Value): ObjectSummary {
  if (value.k === 'arr') return { kind: 'dest' };
  if (value.k === 'dict') {
    const s = value.e.get('S');
    if (s?.k === 'name') return { kind: 'action', type: s.v };
    if (s) return { kind: 'action', type: '?' };
  }
  return { kind: 'other' };
}

const nameOf = (value: Value | undefined): string => (value === undefined ? '' : value.k === 'name' ? value.v : '·');

/**
 * La forma de un objeto, comparable con la que arma el hilo de revisión a partir de lo que leyó pdf.js
 * (`pdf-inspector.worker.ts`, `readerFingerprint`): las claves de un diccionario (o del diccionario de un flujo), su
 * `/S` y su `/Type`; el tipo de los demás valores. Un número y una referencia se confunden a propósito.
 */
/** Las claves cuyo diccionario (o arreglo de diccionarios) entra en la forma: donde van las acciones. */
const NESTED_KEYS = ['A', 'AA', 'Next', 'OpenAction', 'PA'];
/** Elementos de un arreglo de `/Next` que entran en la forma. */
const NESTED_ITEMS = 8;

function fingerprint(value: Value, depth = 2, everyEntry = false): string {
  switch (value.k) {
    case 'dict': {
      let out = `d:${[...value.e.keys()].sort(byCode).join(',')}|S=${nameOf(value.e.get('S'))}|T=${nameOf(value.e.get('Type'))}`;
      if (depth === 0) return out;
      // Los diccionarios de acciones anidados (U1 de la cuarta pasada); dentro de `/AA`, todos (son sus eventos).
      const keys = everyEntry ? [...value.e.keys()].sort(byCode) : NESTED_KEYS;
      for (const key of keys) {
        const nested = value.e.get(key);
        if (nested?.k === 'dict') out += `|${key}=(${fingerprint(nested, depth - 1, key === 'AA')})`;
        else if (nested?.k === 'arr' && key === 'Next') {
          out += `|${key}=[${nested.items
            .slice(0, NESTED_ITEMS)
            .map((item) => (item.k === 'dict' ? fingerprint(item, depth - 1) : fingerprint(item, 0)))
            .join(';')}]`;
        }
      }
      return out;
    }
    case 'arr':
      return 'a';
    case 'num':
    case 'ref':
      return 'v';
    case 'str':
      return 's';
    case 'name':
      return `N:${value.v}`;
    default:
      return value.v === 'true' || value.v === 'false' ? 'b' : value.v === 'null' ? 'z' : `c:${value.v}`;
  }
}

/** En qué parte del archivo lee un analizador: el archivo entero, o el tramo de un objeto de un flujo de objetos. */
type ParserMode = { kind: 'file' } | { kind: 'segment'; num: number; loc: string };

/** Lexer y analizador de una región del archivo. */
class Parser {
  pos = 0;
  private readonly stack: Frame[] = [];
  /** Últimos valores completos del nivel de arriba (y dónde empieza cada uno): alcanzan para `n g obj`, `n g R` y el
   * diccionario de un flujo. */
  private readonly recent: Value[] = [];
  private readonly recentStarts: number[] = [];
  private currentObject: number | null = null;
  private currentHeaderStart = -1;
  private objectPending = false;
  private valueStart = -1;

  constructor(
    private readonly a: Analysis,
    private readonly buf: Buffer,
    private readonly mode: ParserMode,
  ) {
    this.objectPending = mode.kind === 'segment';
  }

  private get inObjectStream(): boolean {
    return this.mode.kind === 'segment';
  }

  run(): void {
    const { buf } = this;
    while (this.pos < buf.length) {
      const c = buf[this.pos];
      this.a.work++;
      if (isSpace(c)) {
        this.pos++;
        continue;
      }
      if (c === 0x25) {
        const from = this.pos;
        while (this.pos < buf.length && buf[this.pos] !== 0x0a && buf[this.pos] !== 0x0d) this.pos++;
        this.a.work += this.pos - from;
        continue;
      }
      if (++this.a.tokens > MAX_TOKENS) throw new Unverifiable('demasiados símbolos');
      if (this.stack.length === 0) this.valueStart = this.pos;
      if (c === 0x2f) this.emit(this.readName());
      else if (c === 0x28) this.emit({ k: 'str', v: this.readLiteralString() });
      else if (c === 0x3c && buf[this.pos + 1] === 0x3c) {
        this.pos += 2;
        this.push('dict');
      } else if (c === 0x3c) this.emit({ k: 'str', v: this.readHexString() });
      else if (c === 0x3e && buf[this.pos + 1] === 0x3e) {
        this.pos += 2;
        this.pop('dict');
      } else if (c === 0x5b) {
        this.pos++;
        this.push('arr');
      } else if (c === 0x5d) {
        this.pos++;
        this.pop('arr');
      } else if (c === 0x29 || c === 0x3e || c === 0x7b || c === 0x7d) {
        // pdf.js toma un `{`, `}`, `)` o `>` suelto como un valor (puede ser el de una clave): leerlo distinto corre las
        // claves que siguen (U1 de la cuarta pasada). Las llaves de una función PostScript van en los datos de un flujo.
        if (this.a.simulate !== 'loose-delimiters') throw new Unverifiable('símbolo suelto');
        this.pos++;
      } else {
        this.keyword(this.readRegular());
      }
    }
  }

  private readRegular(): string {
    const start = this.pos;
    while (this.pos < this.buf.length && !isSpace(this.buf[this.pos]) && !isDelimiter(this.buf[this.pos])) {
      this.pos++;
      if (this.pos - start > MAX_TOKEN_BYTES) throw new Unverifiable('símbolo demasiado largo');
    }
    this.a.work += this.pos - start;
    return this.buf.toString('latin1', start, this.pos);
  }

  /** Un nombre, con los escapes `#xx` deshechos (como los lee pdf.js). Un byte de control no se puede verificar. */
  private readName(): Value {
    this.pos++;
    const start = this.pos;
    let out = '';
    while (this.pos < this.buf.length && !isSpace(this.buf[this.pos]) && !isDelimiter(this.buf[this.pos])) {
      const c = this.buf[this.pos];
      let code = c;
      if (c === 0x23 && hexValue(this.buf[this.pos + 1]) >= 0 && hexValue(this.buf[this.pos + 2]) >= 0) {
        code = hexValue(this.buf[this.pos + 1]) * 16 + hexValue(this.buf[this.pos + 2]);
        this.pos += 3;
      } else {
        this.pos++;
      }
      if (code < 0x20 || code === 0x7f) throw new Unverifiable('nombre con un byte de control');
      out += String.fromCharCode(code);
      if (this.pos - start > MAX_TOKEN_BYTES) throw new Unverifiable('nombre demasiado largo');
    }
    this.a.work += this.pos - start;
    return { k: 'name', v: out };
  }

  private readLiteralString(): string | null {
    const from = this.pos;
    try {
      return this.literalString();
    } finally {
      this.a.work += this.pos - from;
    }
  }

  private literalString(): string | null {
    const { buf } = this;
    this.pos++;
    let depth = 1;
    const bytes: number[] = [];
    let stored = true;
    while (this.pos < buf.length) {
      let c = buf[this.pos++];
      if (c === 0x5c) {
        const e = buf[this.pos++];
        const map: Record<number, number> = { 0x6e: 0x0a, 0x72: 0x0d, 0x74: 0x09, 0x62: 0x08, 0x66: 0x0c };
        if (e >= 0x30 && e <= 0x37) {
          let v = e - 0x30;
          for (let i = 0; i < 2 && buf[this.pos] >= 0x30 && buf[this.pos] <= 0x37; i++) v = v * 8 + (buf[this.pos++] - 0x30);
          c = v & 0xff;
        } else if (e === 0x0d || e === 0x0a) {
          if (e === 0x0d && buf[this.pos] === 0x0a) this.pos++;
          continue;
        } else c = map[e] ?? e;
      } else if (c === 0x28) depth++;
      else if (c === 0x29 && --depth === 0) return stored ? Buffer.from(bytes).toString('latin1') : null;
      if (stored) {
        if (bytes.length >= MAX_STORED_STRING) stored = false;
        else bytes.push(c);
      }
    }
    throw new Unverifiable('texto sin cerrar');
  }

  private readHexString(): string | null {
    const from = this.pos;
    try {
      return this.hexString();
    } finally {
      this.a.work += this.pos - from;
    }
  }

  private hexString(): string | null {
    const { buf } = this;
    this.pos++;
    const bytes: number[] = [];
    let high = -1;
    while (this.pos < buf.length && buf[this.pos] !== 0x3e) {
      const v = hexValue(buf[this.pos++]);
      if (v < 0 || bytes.length > MAX_STORED_STRING) continue;
      if (high < 0) high = v;
      else {
        bytes.push(high * 16 + v);
        high = -1;
      }
    }
    if (this.pos >= buf.length) throw new Unverifiable('texto hexadecimal sin cerrar');
    this.pos++;
    if (high >= 0) bytes.push(high * 16);
    return bytes.length > MAX_STORED_STRING ? null : Buffer.from(bytes).toString('latin1');
  }

  private push(type: Frame['type']): void {
    if (this.stack.length >= MAX_DEPTH) throw new Unverifiable('demasiada profundidad');
    this.stack.push({ type, items: [], count: 0 });
  }

  private pop(type: Frame['type']): void {
    const frame = this.stack[this.stack.length - 1];
    if (!frame || frame.type !== type) {
      // pdf.js toma un cierre que no corresponde como un valor, igual que un símbolo suelto.
      if (this.a.simulate !== 'loose-delimiters') throw new Unverifiable('cierre que no corresponde');
      return;
    }
    this.stack.pop();
    if (type === 'arr') {
      this.emit({ k: 'arr', items: frame.items });
      return;
    }
    const entries = new Map<string, Value>();
    let repeated: string | null = null;
    for (let i = 0; i + 1 < frame.items.length; i += 2) {
      const key = frame.items[i];
      if (key.k !== 'name') {
        i--; // un elemento que no es una clave: se saltea, como hace pdf.js
        continue;
      }
      if (entries.has(key.v)) repeated ??= key.v;
      entries.set(key.v, frame.items[i + 1]); // pdf.js se queda con la última
    }
    // Otro lector puede quedarse con la primera: donde una clave pesa (una acción, una anotación, el catálogo, un flujo
    // o una clave que la revisión mira), no se puede verificar. Un diccionario de nombres a destinos repetidos (los
    // genera Google Docs) se lee como pdf.js.
    if (repeated !== null && (WEIGHTY_KEYS.has(repeated) || [...entries.keys()].some((k) => WEIGHTY_KEYS.has(k)))) {
      throw new Unverifiable(`clave repetida ${repeated}`);
    }
    this.a.keys += entries.size;
    if (this.a.keys > MAX_KEYS) throw new Unverifiable('demasiadas claves');
    const dict: Value = { k: 'dict', e: entries };
    checkDictionary(this.a, entries);
    this.emit(dict);
  }

  /** Un valor completo: va al contenedor abierto o al nivel de arriba. */
  private emit(value: Value): void {
    const frame = this.stack[this.stack.length - 1];
    if (frame) {
      frame.count++;
      if (frame.type === 'dict' || frame.items.length < MAX_STORED_ARRAY_ITEMS) frame.items.push(value);
      return;
    }
    this.remember(value);
    if (!this.objectPending) return;
    this.objectPending = false;
    if (this.mode.kind === 'segment') this.a.record(this.mode.num, value, this.mode.loc, false);
    else if (this.currentObject !== null) this.a.record(this.currentObject, value, `at:${this.currentHeaderStart}`, true);
  }

  private remember(value: Value): void {
    this.recent.push(value);
    this.recentStarts.push(this.valueStart);
    if (this.recent.length > 3) {
      this.recent.shift();
      this.recentStarts.shift();
    }
  }

  private keyword(word: string): void {
    const topLevel = this.stack.length === 0 && !this.inObjectStream;
    if (NUMBER.test(word)) {
      const previous = this.recent[this.recent.length - 1];
      if (topLevel && previous?.k === 'kw' && previous.v === 'startxref') this.a.jumps.add(Number(word));
      this.emit({ k: 'num', v: Number(word) });
      return;
    }
    if (topLevel) this.landmark(word);
    const open = this.stack[this.stack.length - 1];
    if (word === 'R' && !(open?.type === 'arr' && open.count > open.items.length)) {
      const target = open?.items ?? this.recent;
      const gen = target[target.length - 1];
      const num = target[target.length - 2];
      if (gen?.k === 'num' && num?.k === 'num') {
        target.splice(target.length - 2, 2, { k: 'ref', n: num.v });
        if (!open) this.recentStarts.splice(this.recentStarts.length - 2, 2, this.recentStarts[this.recentStarts.length - 2]);
        return;
      }
    }
    if (this.inObjectStream && word === 'stream') throw new Unverifiable('flujo dentro de un flujo de objetos');
    if (this.stack.length > 0 || this.inObjectStream) {
      this.emit({ k: 'kw', v: word });
      return;
    }
    if (word === 'obj') {
      const gen = this.recent[this.recent.length - 1];
      const num = this.recent[this.recent.length - 2];
      if (gen?.k === 'num' && num?.k === 'num') {
        this.currentObject = num.v;
        this.currentHeaderStart = this.recentStarts[this.recentStarts.length - 2];
        this.objectPending = true;
      }
    } else if (word === 'endobj') {
      this.currentObject = null;
      this.objectPending = false;
    } else if (word === 'stream') {
      this.stream();
    }
    this.remember({ k: 'kw', v: word });
  }

  /**
   * Lo que pdf.js usa para ubicar los objetos, en el nivel de arriba del archivo: los encabezados `n g obj`, `xref`,
   * `trailer` y las entradas `posición generación n` de una tabla de referencias.
   */
  private landmark(word: string): void {
    const gen = this.recent[this.recent.length - 1];
    const num = this.recent[this.recent.length - 2];
    const afterTwoNumbers = gen?.k === 'num' && num?.k === 'num';
    if (word === 'obj' && afterTwoNumbers) this.a.headers.add(this.valueStart);
    else if (word === 'xref') this.a.xrefKeywords.add(this.valueStart);
    else if (word === 'trailer') this.a.trailerKeywords.add(this.valueStart);
    else if (word === 'n' && afterTwoNumbers) this.a.jumps.add(num.v);
  }

  /** Un flujo: su diccionario es el último valor; los datos se saltan, salvo los de un flujo de objetos o de referencias. */
  private stream(): void {
    if (++this.a.streams > MAX_STREAMS) throw new Unverifiable('demasiados flujos');
    const last = this.recent[this.recent.length - 1];
    if (last?.k !== 'dict') throw new Unverifiable('flujo sin diccionario');
    const { buf } = this;
    // Como pdf.js: los datos empiezan en la línea siguiente.
    while (this.pos < buf.length && buf[this.pos] !== 0x0a && buf[this.pos] !== 0x0d) this.pos++;
    if (buf[this.pos] === 0x0d) this.pos++;
    if (buf[this.pos] === 0x0a) this.pos++;
    const start = this.pos;
    let end = streamEndByLength(buf, start, last.e.get('Length'));
    if (end < 0) {
      end = buf.indexOf('endstream', start, 'latin1');
      this.a.work += (end < 0 ? buf.length : end) - start;
    }
    if (end < 0) throw new Unverifiable('flujo sin cierre');
    // pdf.js lee como flujo de objetos todo flujo con `/First` y `/N`, sin mirar `/Type` (un perfil de color ICC tiene
    // `/N` y no `/First`). Se lee al terminar el recorrido, cuando ya se pueden resolver sus referencias.
    if (last.e.has('First')) {
      if (++this.a.objectStreams > MAX_OBJECT_STREAMS) throw new Unverifiable('demasiados flujos de objetos');
      this.a.pendingObjectStreams.push({ dict: last.e, start, end, stm: this.currentObject });
    }
    if (last.e.has('W')) xrefStream(this.a, last.e, buf.subarray(start, end));
    this.pos = buf.indexOf('endstream', end, 'latin1') + 9;
    if (this.pos < 9) throw new Unverifiable('flujo sin cierre');
  }
}

/** El fin de los datos según `/Length`, si es un número y después viene `endstream` (como pdf.js); si no, -1. */
function streamEndByLength(buf: Buffer, start: number, length: Value | undefined): number {
  if (length?.k !== 'num' || !Number.isInteger(length.v) || length.v < 0 || start + length.v > buf.length) return -1;
  let after = start + length.v;
  while (after < buf.length && isSpace(buf[after])) after++;
  return buf.toString('latin1', after, after + 9) === 'endstream' ? start + length.v : -1;
}

/** Una entrada del diccionario de un flujo de referencias que es una referencia (o la contiene) no se puede verificar. */
function direct(value: Value | undefined): Value | undefined {
  if (value?.k === 'ref' || (value?.k === 'arr' && value.items.some((v) => v.k === 'ref'))) {
    throw new Unverifiable('entrada indirecta en el diccionario de un flujo de referencias');
  }
  return value;
}

/** Un flujo de referencias (`/W`): las posiciones de sus entradas de tipo 1 son saltos de pdf.js. */
function xrefStream(a: Analysis, dict: Map<string, Value>, data: Buffer): void {
  for (const key of ['W', 'Index', 'Filter', 'DecodeParms', 'DP', 'Size']) direct(dict.get(key));
  const w = dict.get('W');
  const widths = w?.k === 'arr' ? w.items.map((v) => (v.k === 'num' && Number.isInteger(v.v) && v.v >= 0 && v.v <= 8 ? v.v : -1)) : [];
  if (widths.length < 3 || widths.slice(0, 3).some((v) => v < 0)) throw new Unverifiable('flujo de referencias con /W inválido');
  const [typeWidth, offsetWidth, genWidth] = widths;
  const row = typeWidth + offsetWidth + genWidth;
  if (row === 0) throw new Unverifiable('flujo de referencias con /W vacío');
  const decoded = decodeStream(a, filtersOf(dict, (v) => v), data);
  const read = (at: number, width: number): number => {
    let value = 0;
    for (let i = 0; i < width; i++) value = value * 256 + decoded[at + i];
    return value;
  };
  for (let at = 0; at + row <= decoded.length; at += row) {
    const type = typeWidth === 0 ? 1 : read(at, typeWidth);
    if (type === 1) a.jumps.add(read(at + typeWidth, offsetWidth));
  }
}

/**
 * Una referencia del diccionario de un flujo de objetos: el valor del objeto del nivel de arriba con ese número. Si no
 * está, si es grande, si tiene más de una definición distinta o si es otra referencia, no se puede verificar.
 */
function resolve(a: Analysis, value: Value | undefined): Value | undefined {
  if (value?.k === 'arr') return { k: 'arr', items: value.items.map((item) => resolve(a, item) as Value) };
  if (value?.k !== 'ref') return value;
  const definitions = a.stored.get(value.n);
  if (!definitions || definitions.length === 0) throw new Unverifiable('referencia del flujo de objetos que no se encuentra');
  const shapes = new Set(definitions.map(canonical));
  if (shapes.size > 1) throw new Unverifiable('referencia del flujo de objetos ambigua');
  const found = definitions[0];
  if (found.k === 'ref' || (found.k === 'arr' && found.items.some((v) => v.k === 'ref'))) {
    throw new Unverifiable('referencia del flujo de objetos a otra referencia');
  }
  return found;
}

/** Un valor chico entero como texto, para comparar dos definiciones. */
function canonical(value: Value): string {
  switch (value.k) {
    case 'dict':
      return `<<${[...value.e.entries()]
        .sort((x, y) => byCode(x[0], y[0]))
        .map(([k, v]) => `/${k} ${canonical(v)}`)
        .join(' ')}>>`;
    case 'arr':
      return `[${value.items.map(canonical).join(' ')}]`;
    case 'ref':
      return `${value.n} R`;
    case 'name':
      return `/${value.v}`;
    case 'str':
      return `(${value.v ?? ''})`;
    default:
      return String(value.v);
  }
}

/**
 * Lee un flujo de objetos como pdf.js (`XRef.fetchCompressed`): resuelve `/Length`, `/N`, `/First`, `/Filter` y
 * `/DecodeParms`; lee la cabecera con el mismo análisis léxico (comentarios y espacios PDF) y exige exactamente N
 * pares de enteros antes de `/First`, con posiciones que no bajan; y lee cada objeto en su propio tramo
 * `[First + posición_i, First + posición_i+1)`.
 */
function readObjectStream(a: Analysis, content: Buffer, pending: PendingObjectStream): void {
  const ignoreParms = a.simulate === 'decode-parms-ignored';
  const get = (key: string) => resolve(a, pending.dict.get(key));
  const lengthValue = get('Length');
  const end = streamEndByLength(content, pending.start, lengthValue);
  const data = content.subarray(pending.start, end >= 0 ? end : pending.end);
  const n = get('N');
  const first = get('First');
  if (n?.k !== 'num' || first?.k !== 'num' || !Number.isInteger(n.v) || !Number.isInteger(first.v) || n.v < 0 || first.v < 0) {
    throw new Unverifiable('flujo de objetos sin N o First enteros');
  }
  const filters = filtersOf(pending.dict, (v) => (ignoreParms && v?.k === 'ref' ? undefined : resolve(a, v)));
  const decoded = decodeStream(a, filters, data);
  if (first.v > decoded.length) throw new Unverifiable('cabecera del flujo de objetos fuera de rango');
  const pairs = a.simulate === 'header-regex' ? headerByRegex(decoded, first.v, n.v) : header(a, decoded, first.v, n.v);
  for (let i = 0; i < pairs.length; i++) {
    const [num, offset] = pairs[i];
    const from = first.v + offset;
    const to = i < pairs.length - 1 ? first.v + pairs[i + 1][1] : decoded.length;
    if (from > decoded.length || to < from) throw new Unverifiable('posición fuera del flujo de objetos');
    const loc = pending.stm === null ? 'stm:?' : `stm:${pending.stm}:${i}`;
    new Parser(a, decoded.subarray(from, to), { kind: 'segment', num, loc }).run();
  }
}

/** La cabecera de un flujo de objetos: exactamente N pares de enteros antes de `/First`, con posiciones que no bajan. */
function header(a: Analysis, decoded: Buffer, first: number, n: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  let pos = 0;
  for (let i = 0; i < n; i++) {
    const num = tokenAt(decoded, pos, a.scanBudget);
    const offset = num && tokenAt(decoded, num.end, a.scanBudget);
    if (!num || !offset || !isInteger(num.text) || !isInteger(offset.text) || offset.end > first) {
      throw new Unverifiable('cabecera del flujo de objetos que no son N pares de enteros');
    }
    const at = Number(offset.text);
    if (at < 0 || (i > 0 && at < pairs[i - 1][1])) throw new Unverifiable('posiciones del flujo de objetos que bajan');
    pairs.push([Number(num.text), at]);
    pos = offset.end;
  }
  const extra = tokenAt(decoded, pos, a.scanBudget);
  if (extra && extra.start < first) throw new Unverifiable('cabecera del flujo de objetos con más de N pares');
  return pairs;
}

/** La lectura revisada en la tercera pasada (solo para las pruebas de la comparación con pdf.js). */
function headerByRegex(decoded: Buffer, first: number, n: number): Array<[number, number]> {
  const numbers = [...decoded.toString('latin1', 0, first).matchAll(/[+-]?\d+/g)].map((m) => Number(m[0]));
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i + 1 < numbers.length && pairs.length < n; i += 2) pairs.push([numbers[i], numbers[i + 1]]);
  return pairs;
}

function checkDictionary(a: Analysis, e: Map<string, Value>): void {
  const { rules } = a;
  // Las tablas anteriores (`/Prev`) y la de un archivo híbrido (`/XRefStm`) también son saltos de pdf.js.
  for (const key of ['Prev', 'XRefStm']) {
    const offset = e.get(key);
    if (offset?.k === 'num') a.jumps.add(offset.v);
  }
  if (e.has('Encrypt')) {
    if (rules.rejectEncrypted) throw new Rejected('encrypted', 'Encrypt');
    a.encrypted = true;
  }
  if (!rules.rejectActive) return;
  // `/OnInstantiate` es el guion de una vista 3D, que un lector de escritorio corre sin pasar por una acción.
  for (const key of ['JS', 'JavaScript', 'OnInstantiate']) if (e.has(key)) throw new Rejected('actions', key);
  if (e.has('XFA')) throw new Rejected('xfa', 'XFA');
  for (const key of ['EmbeddedFiles', 'EF', 'RichMediaContent']) if (e.has(key)) throw new Rejected('attachments', key);
  const type = e.get('Type');
  const subtype = e.get('Subtype');
  if (type?.k === 'name' && type.v === 'EmbeddedFile') throw new Rejected('attachments', 'EmbeddedFile');
  if (subtype?.k === 'name' && (subtype.v === 'FileAttachment' || subtype.v === 'RichMedia')) throw new Rejected('attachments', subtype.v);
  // Anotaciones multimedia: el lector las reproduce o las corre al activarlas, sin una acción que se pueda revisar.
  if (subtype?.k === 'name' && MULTIMEDIA_ANNOTATIONS.has(subtype.v)) throw new Rejected('actions', `anotación ${subtype.v}`);
  const s = e.get('S');
  if (s) {
    if (s.k === 'ref') throw new Unverifiable('tipo de acción por referencia');
    if (s.k === 'name' && ACTION_TYPES.has(s.v)) {
      if (s.v === 'URI') checkUri(a, e.get('URI'));
      else if (s.v !== 'GoTo') throw new Rejected('actions', `acción ${s.v}`);
    }
  }
  // Una acción declarada como tal: solo `GoTo` o `URI`.
  if (type?.k === 'name' && type.v === 'Action') checkAction(a, { k: 'dict', e }, 'link');
  // Lo que va en lugar de una acción (un enlace, un campo, un marcador, la acción siguiente): `GoTo` o `URI`.
  // (Un `/A` arreglo no es una acción: son los formatos de área de un diccionario de medidas.)
  for (const key of ['A', 'PA']) {
    const action = e.get(key);
    if (action && action.k !== 'arr') checkAction(a, action, 'link');
  }
  // La acción siguiente (`/Next` de una acción; el de un marcador es su hermano, no una acción).
  const next = e.has('S') || (type?.k === 'name' && type.v === 'Action') ? e.get('Next') : undefined;
  if (next?.k === 'arr') for (const item of next.items) checkAction(a, item, 'link');
  else if (next) checkAction(a, next, 'link');
  // Lo que se dispara solo: al abrir el documento o con un evento. Solo un destino interno.
  const open = e.get('OpenAction');
  if (open) checkAction(a, open, 'trigger');
  const aa = e.get('AA');
  if (aa) {
    if (aa.k === 'dict') for (const action of aa.e.values()) checkAction(a, action, 'trigger');
    else if (aa.k === 'ref') a.pendingActions.push({ num: aa.n, place: 'trigger' });
    else throw new Rejected('actions', 'AA ilegible');
  }
}

function checkUri(a: Analysis, uri: Value | undefined): void {
  if (!a.rules.allowWebLinks && !a.rules.allowMailto) throw new Rejected('actions', 'enlace web no admitido');
  if (uri?.k === 'ref') throw new Unverifiable('dirección por referencia');
  if (uri?.k !== 'str' || uri.v === null || !isAllowedLink(uri.v, a.rules)) {
    throw new Rejected('actions', `enlace ${uri?.k === 'str' && uri.v !== null ? (/^\s*([a-z][a-z0-9+.-]{0,15}):/i.exec(uri.v)?.[1] ?? 'relativo') : 'ilegible'}`);
  }
}

/**
 * Lista blanca de lo que va en lugar de una acción: en un disparador (`/OpenAction`, `/AA`), un destino o `GoTo`; en
 * un enlace (`/A`, `/PA`, `/Next`, `/Type /Action`), `GoTo` o `URI` (que `checkUri` ya revisó en su diccionario).
 * Por referencia, se resuelve al terminar.
 */
function checkAction(a: Analysis, value: Value, place: ActionPlace): void {
  if (value.k === 'ref') {
    a.pendingActions.push({ num: value.n, place });
    return;
  }
  if (value.k === 'arr' && place === 'trigger') return; // un destino explícito en el `/OpenAction`
  if (value.k === 'dict') {
    const s = value.e.get('S');
    const type = s?.k === 'name' ? s.v : null;
    if (type === 'GoTo' || (type === 'URI' && place === 'link')) return;
    throw new Rejected('actions', `${place === 'trigger' ? 'disparador' : 'acción'} ${type ?? 'sin tipo'}`);
  }
  throw new Rejected('actions', `${place === 'trigger' ? 'disparador' : 'acción'} ilegible`);
}

/** Las acciones por referencia: cada definición del objeto tiene que ser una de las admitidas en su lugar. */
function resolveActions(a: Analysis): void {
  for (const { num, place } of a.pendingActions) {
    const found = a.objects.get(num);
    if (!found || found.length === 0) throw new Unverifiable('acción por referencia que no se encuentra');
    for (const summary of found) {
      const allowed =
        (summary.kind === 'action' && (summary.type === 'GoTo' || (summary.type === 'URI' && place === 'link'))) ||
        (summary.kind === 'dest' && place === 'trigger');
      if (!allowed) {
        const what = summary.kind === 'action' ? summary.type : summary.kind === 'dest' ? 'destino' : 'sin tipo';
        throw new Rejected('actions', `${place === 'trigger' ? 'disparador' : 'acción'} ${what}`);
      }
    }
  }
}

const JS_SPACE = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0]);
const isWordChar = (c: number) => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f;
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const OBJ = Buffer.from('obj', 'latin1');
const TRAILER = Buffer.from('trailer', 'latin1');
const STARTXREF = Buffer.from('startxref', 'latin1');
const ENDOBJ = Buffer.from('endobj', 'latin1');
/** Lo que más se recorre hacia atrás desde un `obj`, y en total para leer los saltos. */
const MAX_HEADER_WALK = 4096;
const MAX_JUMP_SCAN_BYTES = 32 * 1024 * 1024;

/**
 * Si antes de `obj` (en `at`) está lo que busca la reparación de pdf.js: `\b\d+\s+\d+\s+obj\b` sobre el texto del
 * archivo. Un recorrido demasiado largo cuenta como encabezado (y no se puede verificar).
 */
function headerBefore(buf: Buffer, at: number, a: Analysis): boolean {
  let i = at - 1;
  const limit = Math.max(-1, at - MAX_HEADER_WALK);
  for (const run of [JS_SPACE.has.bind(JS_SPACE), isDigit, JS_SPACE.has.bind(JS_SPACE), isDigit]) {
    const from = i;
    while (i > limit && run(buf[i])) i--;
    a.work += from - i + 1;
    if (i === from) return false;
    if (i === limit && limit >= 0) return true;
  }
  return i < 0 || !isWordChar(buf[i]);
}

/** El símbolo que lee el lector de pdf.js desde `pos` (salteando espacios y comentarios), o `null` al final. */
function tokenAt(buf: Buffer, pos: number, budget: { left: number }): { start: number; text: string; end: number } | null {
  let i = pos;
  for (;;) {
    if (--budget.left < 0) throw new Unverifiable('demasiado trabajo para leer las posiciones de la tabla');
    if (i >= buf.length) return null;
    if (isSpace(buf[i])) i++;
    else if (buf[i] === 0x25) {
      while (i < buf.length && buf[i] !== 0x0a && buf[i] !== 0x0d) {
        i++;
        budget.left--;
      }
    } else break;
  }
  const start = i;
  if (isDelimiter(buf[i])) return { start, text: String.fromCharCode(buf[i]), end: i + 1 };
  while (i < buf.length && !isSpace(buf[i]) && !isDelimiter(buf[i]) && i - start < 64) i++;
  budget.left -= i - start;
  return { start, text: buf.toString('latin1', start, i), end: i };
}

const isInteger = (text: string) => NUMBER.test(text) && Number.isInteger(Number(text));

/**
 * Que pdf.js no pueda leer un objeto donde el analizador no lee (los datos de un flujo, un texto, un comentario):
 * - cada `n g obj` que encontraría la reparación de pdf.js (que busca en todo el texto, y gana el último) tiene que
 *   ser un encabezado que el analizador leyó; lo mismo cada `trailer`;
 * - cada posición a la que pdf.js salta (entradas de las tablas y de los flujos de referencias, `startxref`, `/Prev`,
 *   `/XRefStm`, el lugar de la tabla de un archivo linealizado) tiene que caer en un `xref` o en un encabezado que el
 *   analizador leyó, o no formar ninguno de los dos (entonces pdf.js repara y vale lo anterior).
 */
function checkReachability(buf: Buffer, a: Analysis): void {
  // Tres búsquedas sobre todo el archivo (`obj`, `trailer`, el último `startxref`).
  a.work += 3 * buf.length;
  for (let at = buf.indexOf(OBJ); at >= 0; at = buf.indexOf(OBJ, at + OBJ.length)) {
    if (at + 3 < buf.length && isWordChar(buf[at + 3])) continue;
    if (headerBefore(buf, at, a) && !a.headers.has(at)) throw new Unverifiable('encabezado de objeto fuera de lo que se lee');
  }
  for (let at = buf.indexOf(TRAILER); at >= 0; at = buf.indexOf(TRAILER, at + TRAILER.length)) {
    const next = buf[at + TRAILER.length];
    if ((next === undefined || isSpace(next) || isDelimiter(next)) && !a.trailerKeywords.has(at)) {
      throw new Unverifiable('trailer fuera de lo que se lee');
    }
  }
  // pdf.js toma el último `startxref` del archivo, esté donde esté, y en un archivo linealizado, lo que sigue al
  // primer `endobj`.
  const lastStartxref = buf.lastIndexOf(STARTXREF);
  if (lastStartxref >= 0) {
    let i = lastStartxref + STARTXREF.length;
    while (i < buf.length && (buf[i] === 0x20 || buf[i] === 0x09 || buf[i] === 0x0a || buf[i] === 0x0d)) i++;
    const digits = /^\d+/.exec(buf.toString('latin1', i, Math.min(buf.length, i + 20)));
    if (digits) a.jumps.add(Number(digits[0]));
  }
  const firstEndobj = buf.indexOf(ENDOBJ);
  if (firstEndobj >= 0) a.jumps.add(firstEndobj + ENDOBJ.length);
  const budget = a.scanBudget;
  for (const offset of a.jumps) {
    if (!Number.isInteger(offset) || offset < 0 || offset >= buf.length) continue;
    const first = tokenAt(buf, offset, budget);
    if (!first) continue;
    if (first.text === 'xref') {
      if (!a.xrefKeywords.has(first.start)) throw new Unverifiable('tabla de referencias fuera de lo que se lee');
      continue;
    }
    if (!isInteger(first.text)) continue;
    const second = tokenAt(buf, first.end, budget);
    if (!second || !isInteger(second.text)) continue;
    const third = tokenAt(buf, second.end, budget);
    if (third?.text.startsWith('obj') && !(third.text === 'obj' && a.headers.has(third.start))) {
      throw new Unverifiable('una posición de la tabla apunta fuera de lo que se lee');
    }
  }
}

type Filter = { name: string; parms: Map<string, Value> | null };

/** Los filtros del diccionario, en orden, con cada entrada pasada por `get` (que resuelve o rechaza referencias). */
function filtersOf(dict: Map<string, Value>, get: (value: Value | undefined) => Value | undefined): Filter[] {
  const filter = get(dict.get('Filter'));
  const parms = get(dict.get('DecodeParms') ?? dict.get('DP'));
  const names = filter?.k === 'name' ? [filter.v] : filter?.k === 'arr' ? filter.items.map((v) => (v.k === 'name' ? v.v : '?')) : filter ? ['?'] : [];
  const parmList = parms?.k === 'dict' ? [parms] : parms?.k === 'arr' ? parms.items : [];
  return names.map((name, i) => {
    const p = parmList[i];
    if (p?.k === 'dict' && [...p.e.values()].some((v) => v.k === 'ref')) throw new Unverifiable('parámetros del filtro por referencia');
    return { name, parms: p?.k === 'dict' ? p.e : null };
  });
}

function decodeStream(a: Analysis, filters: Filter[], data: Buffer): Buffer {
  let out = data;
  for (const { name, parms } of filters) {
    if (name === 'FlateDecode' || name === 'Fl') out = undoPredictor(inflate(a, out), parms);
    else if (name === 'ASCIIHexDecode' || name === 'AHx') out = decodeAsciiHex(out);
    else if (name === 'ASCII85Decode' || name === 'A85') out = decodeAscii85(out);
    else throw new Unverifiable('filtro no admitido en un flujo de objetos');
    a.decodedBytes += out.length;
    a.work += out.length;
    if (a.decodedBytes > MAX_TOTAL_DECODED_BYTES) throw new Unverifiable('demasiados bytes descomprimidos');
  }
  return out;
}

function inflate(a: Analysis, data: Buffer): Buffer {
  try {
    return inflateSync(data, {
      maxOutputLength: Math.min(MAX_STREAM_INFLATED_BYTES, MAX_TOTAL_DECODED_BYTES - a.decodedBytes),
      finishFlush: zlibConstants.Z_SYNC_FLUSH,
    });
  } catch {
    throw new Unverifiable('flujo comprimido ilegible o fuera de tope');
  }
}

export function decodeAsciiHex(data: Buffer): Buffer {
  const out = Buffer.alloc(Math.ceil(data.length / 2));
  let n = 0;
  let high = -1;
  for (const c of data) {
    if (c === 0x3e) break;
    const v = hexValue(c);
    if (v < 0) continue;
    if (high < 0) high = v;
    else {
      out[n++] = high * 16 + v;
      high = -1;
    }
  }
  if (high >= 0) out[n++] = high * 16;
  return out.subarray(0, n);
}

export function decodeAscii85(data: Buffer): Buffer {
  const out = Buffer.alloc(Math.ceil(data.length * 0.8) + 4);
  let n = 0;
  const group: number[] = [];
  const flush = (count: number) => {
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const d of group) v = v * 85 + d;
    const bytes = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
    for (let i = 0; i < count; i++) out[n++] = bytes[i];
    group.length = 0;
  };
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === 0x7e) break;
    if (isSpace(c)) continue;
    if (c === 0x7a && group.length === 0) {
      out.fill(0, n, n + 4);
      n += 4;
      continue;
    }
    if (c < 0x21 || c > 0x75) throw new Unverifiable('ASCII85 inválido');
    group.push(c - 0x21);
    if (group.length === 5) flush(4);
  }
  if (group.length > 0) flush(group.length - 1);
  return out.subarray(0, n);
}

const numberIn = (e: Map<string, Value> | null, key: string, fallback: number): number => {
  const v = e?.get(key);
  return v?.k === 'num' && Number.isInteger(v.v) ? v.v : fallback;
};

/** Deshace un predictor PNG (10 a 15) fila por fila; el TIFF (2) no se admite. */
function undoPredictor(data: Buffer, parms: Map<string, Value> | null): Buffer {
  const predictor = numberIn(parms, 'Predictor', 1);
  if (predictor === 1) return data;
  if (predictor < 10) throw new Unverifiable('predictor no admitido');
  const colors = numberIn(parms, 'Colors', 1);
  const bits = numberIn(parms, 'BitsPerComponent', 8);
  const columns = numberIn(parms, 'Columns', 1);
  const bpp = Math.max(1, Math.ceil((colors * bits) / 8));
  const rowBytes = Math.ceil((colors * bits * columns) / 8);
  if (rowBytes < 1 || rowBytes > 1 << 20) throw new Unverifiable('predictor fuera de rango');
  const rows = Math.floor(data.length / (rowBytes + 1));
  const out = Buffer.alloc(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowBytes + 1)];
    const src = r * (rowBytes + 1) + 1;
    const dst = r * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const raw = data[src + i];
      const left = i >= bpp ? out[dst + i - bpp] : 0;
      const up = r > 0 ? out[dst - rowBytes + i] : 0;
      const upLeft = r > 0 && i >= bpp ? out[dst - rowBytes + i - bpp] : 0;
      let value: number;
      if (type === 0) value = raw;
      else if (type === 1) value = raw + left;
      else if (type === 2) value = raw + up;
      else if (type === 3) value = raw + Math.floor((left + up) / 2);
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      } else throw new Unverifiable('fila de predictor inválida');
      out[dst + i] = value & 0xff;
    }
  }
  return out;
}

/** El resultado de la revisión y, si pasó, de dónde y con qué forma leyó cada objeto (para comparar con pdf.js). */
export interface PdfStructureAnalysis {
  verdict: PdfStructureVerdict;
  definitions: ReadonlyMap<number, readonly ObjectDefinition[]>;
  /**
   * Pasos que dio el análisis: bytes que recorrió el cursor, bytes buscados y descomprimidos, búsquedas sobre todo el
   * archivo y lecturas por posición. Mide el trabajo sin el reloj: las pruebas comprueban que crece linealmente.
   */
  work: number;
}

/** Revisa la estructura completa del PDF. Nunca lanza: cualquier problema es un veredicto. */
export function inspectPdfStructure(content: Buffer, rules: PdfStructureRules): PdfStructureVerdict {
  const verdict = explainPdfStructure(content, rules);
  return verdict.ok ? verdict : { ok: false, cause: verdict.cause };
}

/** Lo mismo, con `detail`: qué se encontró, para el registro de la API (nunca nada del contenido). */
export function explainPdfStructure(content: Buffer, rules: PdfStructureRules): PdfStructureVerdict {
  return analyzePdfStructure(content, rules).verdict;
}

export function analyzePdfStructure(content: Buffer, rules: PdfStructureRules, simulate: PdfStructureSimulation | null = null): PdfStructureAnalysis {
  const analysis = new Analysis(rules, simulate);
  const verdict = run(content, analysis);
  return { verdict, definitions: analysis.definitions, work: analysis.work + (MAX_JUMP_SCAN_BYTES - analysis.scanBudget.left) };
}

function run(content: Buffer, analysis: Analysis): PdfStructureVerdict {
  try {
    new Parser(analysis, content, { kind: 'file' }).run();
    for (const pending of analysis.pendingObjectStreams) readObjectStream(analysis, content, pending);
    checkReachability(content, analysis);
    if (analysis.rules.rejectActive) {
      resolveActions(analysis);
      // Admitido el cifrado, lo cifrado no se puede revisar: no se puede afirmar que no tenga contenido activo.
      if (analysis.encrypted) return { ok: false, cause: 'unverifiable', detail: 'cifrado admitido' };
    }
    return { ok: true };
  } catch (err) {
    if (err instanceof Rejected) return { ok: false, cause: err.cause, detail: err.detail };
    if (err instanceof Unverifiable) return { ok: false, cause: 'unverifiable', detail: err.message };
    if (err instanceof RangeError) return { ok: false, cause: 'unverifiable', detail: 'RangeError' };
    throw err;
  }
}

/** Un objeto tal como lo leyó pdf.js: su número, de dónde (posición en el archivo o flujo de objetos e índice) y su forma. */
export interface ReaderObject {
  num: number;
  where: { kind: 'at'; offset: number } | { kind: 'stm'; stm: number; index: number };
  fp: string;
}

/**
 * La comparación con lo que leyó pdf.js del mismo documento: cada objeto que pdf.js leyó tiene que estar entre los que
 * leyó el analizador, del mismo lugar (la posición del encabezado, salteando espacios y comentarios como pdf.js, o el
 * mismo flujo de objetos e índice) y con la misma forma. Devuelve la primera diferencia, o `null`.
 */
export function compareWithReader(content: Buffer, definitions: ReadonlyMap<number, readonly ObjectDefinition[]>, reader: Iterable<ReaderObject>): string | null {
  const budget = { left: MAX_JUMP_SCAN_BYTES };
  for (const object of reader) {
    let loc: string;
    if (object.where.kind === 'stm') loc = `stm:${object.where.stm}:${object.where.index}`;
    else {
      const at = tokenAt(content, object.where.offset, budget);
      loc = at ? `at:${at.start}` : 'at:?';
    }
    const found = definitions.get(object.num) ?? [];
    if (!found.some((d) => d.loc === loc && d.fp === object.fp)) {
      const sameLoc = found.find((d) => d.loc === loc);
      return sameLoc ? `pdf.js leyó el objeto ${object.num} con otra forma` : `pdf.js leyó el objeto ${object.num} de un lugar que la revisión no leyó`;
    }
  }
  return null;
}
