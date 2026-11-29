/**
 * Interpretación de las respuestas SOAP de WSFEv1 con un parser de XML (no con expresiones sobre el texto).
 *
 * Regla de oro: una respuesta que no tiene la forma esperada es SIEMPRE un "resultado desconocido"
 * (`ArcaUnknownResultError`), nunca "no existe" ni "no se autorizó". "No existe" es únicamente el código 602
 * explícito de `FECompConsultar`. Los errores 500 y 501 de ARCA, un SOAP Fault, una página HTML o un XML mal
 * formado también son desconocidos: el comprobante pudo haberse autorizado.
 */
import { XMLParser, XMLValidator } from 'fast-xml-parser';

/** No se sabe cómo terminó la operación en ARCA: se reintenta y se concilia, no se libera el número. */
export class ArcaUnknownResultError extends Error {
  readonly arcaUnknown = true;
  constructor(message: string) {
    super(`ARCA result unknown: ${message}`);
    this.name = 'ArcaUnknownResultError';
  }
}

/** Errores de ARCA que son del servicio (aplicación y base de datos), no del pedido. */
const INTERNAL_ERROR_CODES = new Set(['500', '501']);
/** "No existen datos en nuestros registros". */
export const NOT_FOUND_CODE = '602';
/** El número de comprobante no es el siguiente al último autorizado: ya está usado. */
export const NUMBER_TAKEN_CODE = '10016';

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
  // Sin expansión de entidades: una entidad declarada en la respuesta no puede fabricar un 602 ni colgar el proceso.
  processEntities: false,
});

type Node = Record<string, unknown>;

const asArray = <T>(value: T | T[] | undefined): T[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Busca un elemento por nombre en cualquier profundidad (el primero). */
function find(node: unknown, name: string): unknown {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = find(item, name);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!isNode(node)) return undefined;
  if (name in node) return node[name];
  for (const value of Object.values(node)) {
    const found = find(value, name);
    if (found !== undefined) return found;
  }
  return undefined;
}

export interface ArcaError {
  code: string;
  msg: string;
}

export interface ParsedResponse {
  /** El contenido de `<Metodo>Result`. */
  result: Node;
  errors: ArcaError[];
}

/** Parsea el sobre SOAP y devuelve el resultado del método; cualquier cosa rara es un resultado desconocido. */
export function parseSoapResult(xml: string, method: string): ParsedResponse {
  const text = (xml ?? '').trim();
  if (!text.startsWith('<')) throw new ArcaUnknownResultError('the response is not XML');
  // ARCA no declara DOCTYPE ni entidades: una respuesta que las trae no es la del servicio.
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new ArcaUnknownResultError('the response declares a DOCTYPE or entities');
  const valid = XMLValidator.validate(text);
  if (valid !== true) throw new ArcaUnknownResultError('the response is not well-formed XML');
  let tree: unknown;
  try {
    tree = parser.parse(text);
  } catch (err) {
    throw new ArcaUnknownResultError(`the response could not be parsed: ${(err as Error).message}`);
  }
  if (find(tree, 'Fault') !== undefined) {
    const fault = find(tree, 'faultstring');
    throw new ArcaUnknownResultError(`SOAP Fault${typeof fault === 'string' ? `: ${fault.slice(0, 200)}` : ''}`);
  }
  const result = find(tree, `${method}Result`);
  if (result === undefined) throw new ArcaUnknownResultError(`the response has no ${method}Result`);
  // Un elemento vacío (`<Result />`) se parsea como cadena vacía.
  const node: Node = isNode(result) ? result : {};
  const errorsBlock = isNode(node['Errors']) ? node['Errors'] : undefined;
  const errors = asArray(errorsBlock?.['Err'] as Node | Node[] | undefined)
    .filter(isNode)
    .map((e) => ({ code: String(e['Code'] ?? '').trim(), msg: String(e['Msg'] ?? '').trim() }));
  return { result: node, errors };
}

/** Convierte los errores de ARCA en la excepción que corresponde: desconocido (500/501) o rechazo con su código. */
export function errorFrom(errors: ArcaError[], context: string): Error | null {
  const real = errors.find((e) => e.code && e.code !== '0');
  if (!real) return null;
  if (INTERNAL_ERROR_CODES.has(real.code)) {
    return new ArcaUnknownResultError(`${context}: internal ARCA error ${real.code}: ${real.msg}`);
  }
  const err = new Error(`AFIP WSFEv1 error ${real.code}: ${real.msg}`);
  (err as any)['afipCode'] = real.code;
  (err as any)['afipMsg'] = real.msg;
  (err as any)['afipRejected'] = true;
  if (real.code === NUMBER_TAKEN_CODE) (err as any)['numberTaken'] = true;
  return err;
}

// ─── Campos validados ──────────────────────────────────────────────────────────

/** `AAAAMMDD` como `AAAA-MM-DD`, solo si es un día que existe. */
export function arcaDate(raw: unknown, field: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (!m) throw new ArcaUnknownResultError(`${field} is not a date: "${s.slice(0, 30)}"`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
    throw new ArcaUnknownResultError(`${field} is not a real day: ${s}`);
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function arcaInt(raw: unknown, field: string): number {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{1,12}$/.test(s)) throw new ArcaUnknownResultError(`${field} is not an integer: "${s.slice(0, 30)}"`);
  return Number(s);
}

export function arcaAmount(raw: unknown, field: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!/^-?\d{1,15}(\.\d{1,6})?$/.test(s)) throw new ArcaUnknownResultError(`${field} is not an amount: "${s.slice(0, 30)}"`);
  return s;
}

export function arcaCae(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{14}$/.test(s)) throw new ArcaUnknownResultError(`CAE is not 14 digits: "${s.slice(0, 30)}"`);
  return s;
}

export { asArray, isNode };
export type { Node };
