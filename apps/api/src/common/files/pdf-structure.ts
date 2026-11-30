import { constants as zlibConstants, inflateSync } from 'node:zlib';

/**
 * Revisión de la estructura de un PDF (ADR-0024; N2 y N3 de la segunda pasada del revisor del PR #284).
 *
 * pdf.js no expone las acciones que no son JavaScript (un `Launch` o un `SubmitForm` en el `/OpenAction`, en un `/AA`
 * o en un botón), así que esta es la revisión que decide. Recorre el archivo una sola vez, como un lector: separa
 * los objetos, salta los datos de los flujos y descomprime los flujos de objetos (los que tienen `/N` y `/First`,
 * que es lo que pdf.js exige para leerlos, sin importar `/Subtype` ni lo que haya entre `>>` y `stream`). Cada
 * diccionario de cada objeto se revisa, también los de las actualizaciones incrementales y los que una tabla rota
 * dejaría sin referencia, porque un lector que repara el archivo los encuentra.
 *
 * Se rechaza:
 * - `encrypted`: un diccionario con `/Encrypt` (si la regla lo pide);
 * - `actions`: toda acción que no sea `GoTo` (un destino del documento) o un `URI` http(s) en un enlace (si el
 *   propósito admite enlaces); `/JS` y `/JavaScript`; un `/OpenAction` o un `/AA` con cualquier acción que no sea
 *   `GoTo`;
 * - `attachments`: archivos adjuntos (`/EmbeddedFiles`, `/EF`, `/EmbeddedFile`, `FileAttachment`, `RichMedia`);
 * - `xfa`: un formulario XFA.
 *
 * Y es `unverifiable` lo que no se puede interpretar con certeza: un flujo de objetos con un filtro que no se sabe
 * deshacer o que no descomprime, un predictor TIFF, la palabra `stream` sin un diccionario antes, un tipo de acción
 * (`/S`) o un `URI` escritos como referencia, un `/OpenAction` o un `/AA` que apuntan a un objeto que no se encuentra,
 * y pasar cualquier tope de trabajo.
 *
 * No copia el archivo entero ni lo pasa a texto: trabaja sobre el `Buffer`, con topes de símbolos, de largo de cada
 * símbolo, de profundidad, de flujos y de bytes descomprimidos.
 */
export interface PdfStructureRules {
  rejectEncrypted: boolean;
  rejectActive: boolean;
  /** Si un enlace a una dirección http(s) se admite (en una anotación de enlace; nunca en `/OpenAction` ni `/AA`). */
  allowWebLinks: boolean;
}

export type PdfStructureCause = 'encrypted' | 'actions' | 'attachments' | 'xfa' | 'unverifiable';
/** `detail` dice qué se encontró (sin nada del contenido): va al registro de la API, no al usuario. */
export type PdfStructureVerdict = { ok: true } | { ok: false; cause: PdfStructureCause; detail?: string };

const MAX_TOKENS = 4_000_000;
const MAX_TOKEN_BYTES = 64 * 1024;
const MAX_STORED_STRING = 4096;
const MAX_DEPTH = 100;
const MAX_STORED_ARRAY_ITEMS = 32;
const MAX_STREAMS = 20_000;
const MAX_OBJECT_STREAMS = 5_000;
const MAX_STREAM_INFLATED_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_DECODED_BYTES = 48 * 1024 * 1024;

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

/** Resumen de un objeto con número, para resolver un `/OpenAction` o un `/AA` que lo referencian. */
type ObjectSummary = { kind: 'action'; type: string } | { kind: 'dest' } | { kind: 'other' };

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

/** Estado de una revisión: los topes se cuentan sobre todo el archivo, también sobre los flujos descomprimidos. */
class Analysis {
  tokens = 0;
  streams = 0;
  objectStreams = 0;
  decodedBytes = 0;
  /** Se vio un `/Encrypt`: los textos y los flujos están cifrados y no se pueden revisar. */
  encrypted = false;
  readonly objects = new Map<number, ObjectSummary[]>();
  /** Referencias de `/OpenAction` y `/AA` que se resuelven al terminar, cuando ya se vieron todos los objetos. */
  readonly pendingTriggers: number[] = [];
  /** Posiciones de `obj` que se leyeron como encabezado de un objeto, y de `xref` y `trailer` del nivel de arriba. */
  readonly headers = new Set<number>();
  readonly xrefKeywords = new Set<number>();
  readonly trailerKeywords = new Set<number>();
  /** Posiciones a las que pdf.js puede saltar: entradas de las tablas, `startxref`, `/Prev`, `/XRefStm`. */
  readonly jumps = new Set<number>();
  /** Bytes que se pueden recorrer para leer posiciones (de la tabla y de los flujos de objetos). */
  readonly scanBudget = { left: MAX_JUMP_SCAN_BYTES };

  constructor(readonly rules: PdfStructureRules) {}

  record(num: number, value: Value): void {
    const list = this.objects.get(num) ?? [];
    list.push(summarize(value));
    this.objects.set(num, list);
  }
}

function summarize(value: Value): ObjectSummary {
  if (value.k === 'arr') return { kind: 'dest' };
  if (value.k === 'dict') {
    const s = value.e.get('S');
    if (s?.k === 'name' && ACTION_TYPES.has(s.v)) return { kind: 'action', type: s.v };
    if (s && s.k !== 'name') return { kind: 'action', type: '?' };
  }
  return { kind: 'other' };
}

/** Lexer y analizador de una región del archivo (el archivo entero o el contenido de un flujo de objetos). */
class Parser {
  private pos: number;
  private readonly stack: Frame[] = [];
  /** Últimos valores completos del nivel de arriba: alcanzan para `n g obj`, `n g R` y el diccionario de un flujo. */
  private recent: Value[] = [];
  private currentObject: number | null = null;
  private objectPending = false;
  /** En un flujo de objetos: posición (relativa a la región) donde empieza cada objeto, según su cabecera. */
  private readonly objectAt: Map<number, number> | null;
  /** En un flujo de objetos: dónde empieza cada símbolo del nivel de arriba. */
  readonly valueStarts = new Set<number>();
  private valueStart = -1;

  constructor(
    private readonly a: Analysis,
    private readonly buf: Buffer,
    private readonly inObjectStream: boolean,
    objectAt: Map<number, number> | null = null,
  ) {
    this.pos = 0;
    this.objectAt = objectAt;
  }

  run(): void {
    const { buf } = this;
    while (this.pos < buf.length) {
      const c = buf[this.pos];
      if (isSpace(c)) {
        this.pos++;
        continue;
      }
      if (c === 0x25) {
        while (this.pos < buf.length && buf[this.pos] !== 0x0a && buf[this.pos] !== 0x0d) this.pos++;
        continue;
      }
      if (++this.a.tokens > MAX_TOKENS) throw new Unverifiable('demasiados símbolos');
      if (this.stack.length === 0) {
        this.valueStart = this.pos;
        if (this.objectAt) this.valueStarts.add(this.pos);
      }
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
    return this.buf.toString('latin1', start, this.pos);
  }

  /** Un nombre, con los escapes `#xx` deshechos (como los lee pdf.js). */
  private readName(): Value {
    this.pos++;
    const start = this.pos;
    let out = '';
    while (this.pos < this.buf.length && !isSpace(this.buf[this.pos]) && !isDelimiter(this.buf[this.pos])) {
      const c = this.buf[this.pos];
      if (c === 0x23 && hexValue(this.buf[this.pos + 1]) >= 0 && hexValue(this.buf[this.pos + 2]) >= 0) {
        out += String.fromCharCode(hexValue(this.buf[this.pos + 1]) * 16 + hexValue(this.buf[this.pos + 2]));
        this.pos += 3;
      } else {
        out += String.fromCharCode(c);
        this.pos++;
      }
      if (this.pos - start > MAX_TOKEN_BYTES) throw new Unverifiable('nombre demasiado largo');
    }
    return { k: 'name', v: out };
  }

  private readLiteralString(): string | null {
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
    if (!frame || frame.type !== type) return; // un cierre suelto: pdf.js lo ignora
    this.stack.pop();
    if (type === 'arr') {
      this.emit({ k: 'arr', items: frame.items });
      return;
    }
    const entries = new Map<string, Value>();
    for (let i = 0; i + 1 < frame.items.length; i += 2) {
      const key = frame.items[i];
      if (key.k === 'name') entries.set(key.v, frame.items[i + 1]);
      else i--; // un elemento que no es una clave: se saltea, como hace pdf.js
    }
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
    this.recent.push(value);
    if (this.recent.length > 3) this.recent.shift();
    if (this.objectPending && this.currentObject !== null) {
      this.a.record(this.currentObject, value);
      this.objectPending = false;
    } else if (this.objectAt) {
      const num = this.objectAt.get(this.valueStart);
      if (num !== undefined) this.a.record(num, value);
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
        return;
      }
    }
    if (this.stack.length > 0) {
      this.emit({ k: 'kw', v: word });
      return;
    }
    if (word === 'obj') {
      const gen = this.recent[this.recent.length - 1];
      const num = this.recent[this.recent.length - 2];
      if (gen?.k === 'num' && num?.k === 'num') {
        this.currentObject = num.v;
        this.objectPending = true;
      }
    } else if (word === 'endobj') {
      this.currentObject = null;
      this.objectPending = false;
    } else if (word === 'stream') {
      this.stream();
    }
    this.recent.push({ k: 'kw', v: word });
    if (this.recent.length > 3) this.recent.shift();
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

  /** Un flujo: su diccionario es el último valor; los datos se saltan, salvo los de un flujo de objetos. */
  private stream(): void {
    if (this.inObjectStream) throw new Unverifiable('flujo dentro de un flujo de objetos');
    if (++this.a.streams > MAX_STREAMS) throw new Unverifiable('demasiados flujos');
    const last = this.recent[this.recent.length - 1];
    if (last?.k !== 'dict') throw new Unverifiable('flujo sin diccionario');
    const { buf } = this;
    // Como pdf.js: los datos empiezan en la línea siguiente.
    while (this.pos < buf.length && buf[this.pos] !== 0x0a && buf[this.pos] !== 0x0d) this.pos++;
    if (buf[this.pos] === 0x0d) this.pos++;
    if (buf[this.pos] === 0x0a) this.pos++;
    const start = this.pos;
    const length = last.e.get('Length');
    let end = -1;
    if (length?.k === 'num' && Number.isInteger(length.v) && length.v >= 0 && start + length.v <= buf.length) {
      let after = start + length.v;
      while (after < buf.length && isSpace(buf[after])) after++;
      if (buf.toString('latin1', after, after + 9) === 'endstream') end = start + length.v;
    }
    if (end < 0) end = buf.indexOf('endstream', start, 'latin1');
    if (end < 0) throw new Unverifiable('flujo sin cierre');
    // pdf.js lee como flujo de objetos todo flujo con `/First` y `/N`, sin mirar `/Type` (un perfil de color ICC tiene
    // `/N` y no `/First`).
    if (last.e.has('First')) this.objectStream(last.e, buf.subarray(start, end));
    if (last.e.has('W')) this.xrefStream(last.e, buf.subarray(start, end));
    this.pos = buf.indexOf('endstream', end, 'latin1') + 9;
    if (this.pos < 9) throw new Unverifiable('flujo sin cierre');
  }

  private objectStream(dict: Map<string, Value>, data: Buffer): void {
    if (++this.a.objectStreams > MAX_OBJECT_STREAMS) throw new Unverifiable('demasiados flujos de objetos');
    const n = dict.get('N');
    const first = dict.get('First');
    if (n?.k !== 'num' || first?.k !== 'num' || !Number.isInteger(n.v) || !Number.isInteger(first.v) || n.v < 0 || first.v < 0) {
      throw new Unverifiable('flujo de objetos sin N o First directos');
    }
    const decoded = decodeStream(this.a, dict, data);
    if (first.v > decoded.length || first.v > MAX_TOKEN_BYTES * 16) throw new Unverifiable('cabecera del flujo de objetos fuera de rango');
    // La cabecera: N pares «número posición»; pdf.js lee cada objeto desde First + posición, salteando espacios y
    // comentarios. Ese lugar tiene que ser el comienzo de un valor que el analizador leyó: si cae dentro de otro (en un
    // texto, por ejemplo), pdf.js leería un objeto que el analizador no vio.
    const numbers = [...decoded.toString('latin1', 0, first.v).matchAll(/[+-]?\d+/g)].map((m) => Number(m[0]));
    const objectAt = new Map<number, number>();
    for (let i = 0; i + 1 < numbers.length && i / 2 < n.v; i += 2) {
      const at = tokenAt(decoded, first.v + numbers[i + 1], this.a.scanBudget);
      if (at) objectAt.set(at.start, numbers[i]);
    }
    const body = new Parser(this.a, decoded, true, objectAt);
    body.pos = Math.min(first.v, decoded.length);
    body.run();
    for (const at of objectAt.keys()) {
      if (!body.valueStarts.has(at)) throw new Unverifiable('objeto de un flujo de objetos que empieza dentro de otro');
    }
  }

  /** Un flujo de referencias (`/W`): las posiciones de sus entradas de tipo 1 son saltos de pdf.js. */
  private xrefStream(dict: Map<string, Value>, data: Buffer): void {
    const w = dict.get('W');
    const widths = w?.k === 'arr' ? w.items.map((v) => (v.k === 'num' && Number.isInteger(v.v) && v.v >= 0 && v.v <= 8 ? v.v : -1)) : [];
    if (widths.length < 3 || widths.slice(0, 3).some((v) => v < 0)) throw new Unverifiable('flujo de referencias con /W inválido');
    const [typeWidth, offsetWidth, genWidth] = widths;
    const row = typeWidth + offsetWidth + genWidth;
    if (row === 0) throw new Unverifiable('flujo de referencias con /W vacío');
    const decoded = decodeStream(this.a, dict, data);
    const read = (at: number, width: number): number => {
      let value = 0;
      for (let i = 0; i < width; i++) value = value * 256 + decoded[at + i];
      return value;
    };
    for (let at = 0; at + row <= decoded.length; at += row) {
      const type = typeWidth === 0 ? 1 : read(at, typeWidth);
      if (type === 1) this.a.jumps.add(read(at + typeWidth, offsetWidth));
    }
  }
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
  // Lo que se dispara solo: al abrir el documento o con un evento. Solo un destino interno.
  const open = e.get('OpenAction');
  if (open) checkTrigger(a, open);
  const aa = e.get('AA');
  if (aa) {
    if (aa.k === 'dict') for (const action of aa.e.values()) checkTrigger(a, action);
    else if (aa.k === 'ref') a.pendingTriggers.push(aa.n);
    else throw new Rejected('actions', 'AA ilegible');
  }
}

function checkUri(a: Analysis, uri: Value | undefined): void {
  if (!a.rules.allowWebLinks) throw new Rejected('actions', 'enlace web no admitido');
  if (uri?.k === 'ref') throw new Unverifiable('dirección por referencia');
  if (uri?.k !== 'str' || uri.v === null || !/^\s*https?:\/\//i.test(uri.v)) {
    throw new Rejected('actions', `enlace ${uri?.k === 'str' && uri.v !== null ? (/^\s*([a-z][a-z0-9+.-]{0,15}):/i.exec(uri.v)?.[1] ?? 'relativo') : 'ilegible'}`);
  }
}

function checkTrigger(a: Analysis, value: Value): void {
  if (value.k === 'arr') return; // un destino explícito
  if (value.k === 'ref') {
    a.pendingTriggers.push(value.n);
    return;
  }
  if (value.k === 'dict') {
    const s = value.e.get('S');
    if (s?.k === 'name' && s.v === 'GoTo') return;
    throw new Rejected('actions', `disparador ${s?.k === 'name' ? s.v : 'ilegible'}`);
  }
  throw new Rejected('actions', 'disparador ilegible');
}

/** Un `/OpenAction` o un `/AA` por referencia: cada definición del objeto tiene que ser un destino o un `GoTo`. */
function resolveTriggers(a: Analysis): void {
  for (const num of a.pendingTriggers) {
    const found = a.objects.get(num);
    if (!found || found.length === 0) throw new Unverifiable('disparador que apunta a un objeto que no se encuentra');
    for (const summary of found) {
      if (summary.kind === 'action' && summary.type !== 'GoTo') throw new Rejected('actions', `disparador ${summary.type}`);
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
function headerBefore(buf: Buffer, at: number): boolean {
  let i = at - 1;
  const limit = Math.max(-1, at - MAX_HEADER_WALK);
  for (const run of [JS_SPACE.has.bind(JS_SPACE), isDigit, JS_SPACE.has.bind(JS_SPACE), isDigit]) {
    const from = i;
    while (i > limit && run(buf[i])) i--;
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
  for (let at = buf.indexOf(OBJ); at >= 0; at = buf.indexOf(OBJ, at + OBJ.length)) {
    if (at + 3 < buf.length && isWordChar(buf[at + 3])) continue;
    if (headerBefore(buf, at) && !a.headers.has(at)) throw new Unverifiable('encabezado de objeto fuera de lo que se lee');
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

function filtersOf(dict: Map<string, Value>): Array<{ name: string; parms: Map<string, Value> | null }> {
  const filter = dict.get('Filter');
  const parms = dict.get('DecodeParms') ?? dict.get('DP');
  const names = filter?.k === 'name' ? [filter.v] : filter?.k === 'arr' ? filter.items.map((v) => (v.k === 'name' ? v.v : '?')) : filter ? ['?'] : [];
  const parmList = parms?.k === 'dict' ? [parms] : parms?.k === 'arr' ? parms.items : [];
  return names.map((name, i) => {
    const p = parmList[i];
    return { name, parms: p?.k === 'dict' ? p.e : null };
  });
}

function decodeStream(a: Analysis, dict: Map<string, Value>, data: Buffer): Buffer {
  let out = data;
  for (const { name, parms } of filtersOf(dict)) {
    if (name === 'FlateDecode' || name === 'Fl') out = undoPredictor(inflate(a, out), parms);
    else if (name === 'ASCIIHexDecode' || name === 'AHx') out = decodeAsciiHex(out);
    else if (name === 'ASCII85Decode' || name === 'A85') out = decodeAscii85(out);
    else throw new Unverifiable('filtro no admitido en un flujo de objetos');
    a.decodedBytes += out.length;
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

function decodeAsciiHex(data: Buffer): Buffer {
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

function decodeAscii85(data: Buffer): Buffer {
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

/** Revisa la estructura completa del PDF. Nunca lanza: cualquier problema es un veredicto. */
export function inspectPdfStructure(content: Buffer, rules: PdfStructureRules): PdfStructureVerdict {
  const verdict = explainPdfStructure(content, rules);
  return verdict.ok ? verdict : { ok: false, cause: verdict.cause };
}

/** Lo mismo, con `detail`: qué se encontró, para el registro de la API (nunca nada del contenido). */
export function explainPdfStructure(content: Buffer, rules: PdfStructureRules): PdfStructureVerdict {
  const analysis = new Analysis(rules);
  try {
    new Parser(analysis, content, false).run();
    checkReachability(content, analysis);
    if (rules.rejectActive) {
      resolveTriggers(analysis);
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
