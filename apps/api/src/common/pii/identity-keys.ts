/**
 * Claves normalizadas de identidad: la única regla de CUIT, DNI, CBU y alias
 * del sistema. Con ellas se calculan los índices ciegos (`blind-index.ts`) y
 * las comparaciones en memoria de la calidad de datos (`data-quality/normalize.ts`
 * delega acá). Ninguna se guarda en claro. Devuelven `null` cuando el dato no
 * alcanza para comparar (vacío, incompleto o de relleno).
 */

/** Prefijos del CUIL de una persona física: llevan el DNI en el medio. */
const PHYSICAL_CUIT_PREFIXES: readonly string[] = ['20', '23', '24', '27'];
const MIN_DNI_DIGITS = 7;
const MAX_DNI_DIGITS = 8;
/** Un documento con letras o guiones (pasaporte, CI con verificador) se compara completo con al menos estos caracteres. */
const MIN_DOCUMENT_CHARS = 6;
/** Prefijo de la clave de un documento que no es un DNI numérico, para que nunca coincida con uno. */
const TEXT_KEY_PREFIX = 'T:';
const ALIAS_SHAPE = /^[a-z0-9.-]{6,20}$/;

/** NFKC primero: los dígitos de ancho completo (`１２３`) y las letras compuestas pasan a su forma común. */
const normalized = (value: string | null | undefined): string => (value ?? '').normalize('NFKC');
const digitsOf = (value: string | null | undefined): string => normalized(value).replace(/\D/g, '');
/** Prefijo de un DNI escrito con su nombre: `DNI`, `D.N.I.`, `LE`, `LC`, con `:`, `°`, `Nº` o separadores a continuación. */
const DOCUMENT_PREFIX = /^(?:d\.?\s?n\.?\s?i\.?|l\.?\s?e\.?|l\.?\s?c\.?)(?:\s*n[°º.]?)?(?![a-z\d])[\s.:°º-]*/i;
/**
 * Formas argentinas en que el guion, el punto y el espacio son separadores: dígitos sin separar, DNI agrupado
 * (`12.345.678`, `12-345-678`) y CUIT/CUIL (`20-12345678-6`). Un guion seguido de un solo carácter final
 * (`1.234.567-8`, `7.654.321-K`) es un dígito verificador extranjero y no se descarta.
 */
const NUMERIC_WITH_SEPARATORS = /^(?:\d+|\d{1,3}(?:[.\s-]\d{3}){1,2}|\d{2}[.\s-]?\d{8}[.\s-]?\d)$/;

/** CUIT o CUIL: 11 dígitos, sin guiones ni espacios. Si no son 11, no hay clave. */
export function cuitKey(value: string | null | undefined): string | null {
  const digits = digitsOf(value);
  return digits.length === 11 ? digits : null;
}

/** DNI numérico: sin ceros a la izquierda y de 7 u 8 dígitos. */
function numericDniKey(digits: string): string | null {
  const key = digits.replace(/^0+/, '');
  return key.length >= MIN_DNI_DIGITS && key.length <= MAX_DNI_DIGITS ? key : null;
}

/**
 * Clave de un documento. Un DNI 100 % numérico (se ignoran el prefijo `DNI`, `LE`
 * o `LC`, los espacios, puntos y guiones, y los dígitos de ancho completo) se
 * compara por sus dígitos sin ceros a la izquierda, de 7 u 8; uno de relleno
 * (`00000000`, 6 dígitos) no tiene clave. Cualquier otro (con letras) se compara
 * completo, en mayúsculas y sin espacios, puntos ni guiones, con prefijo `T:`.
 */
export function dniKey(value: string | null | undefined): string | null {
  const raw = normalized(value).trim();
  const bare = raw.replace(DOCUMENT_PREFIX, '');
  if (NUMERIC_WITH_SEPARATORS.test(bare)) return numericDniKey(bare.replace(/\D/g, ''));
  if (raw === '') return null;
  const full = raw.replace(/[\s.-]/g, '').toUpperCase();
  return full.length >= MIN_DOCUMENT_CHARS ? `${TEXT_KEY_PREFIX}${full}` : null;
}

/**
 * El DNI que trae el CUIL de una persona física (dígitos 3 a 10 de un CUIL con
 * prefijo 20, 23, 24 o 27). Una persona jurídica no tiene.
 */
export function cuilDniKey(cuit: string | null | undefined, personType?: string | null): string | null {
  if (personType === 'Juridica') return null;
  const key = cuitKey(cuit);
  if (!key || !PHYSICAL_CUIT_PREFIXES.includes(key.slice(0, 2))) return null;
  return numericDniKey(key.slice(2, 10));
}

/** CBU o CVU: 22 dígitos. */
export function cbuKey(value: string | null | undefined): string | null {
  const digits = digitsOf(value);
  return digits.length === 22 ? digits : null;
}

/** Alias de CBU: de 6 a 20 caracteres entre letras, dígitos, punto y guion; sin distinguir mayúsculas. */
export function aliasKey(value: string | null | undefined): string | null {
  const alias = normalized(value).trim().toLowerCase();
  return ALIAS_SHAPE.test(alias) ? alias : null;
}

/** Las claves de identidad de una persona, en el orden en que se indexan. */
export interface IdentityKeys {
  cuit: string | null;
  /** La identidad por DNI: el propio y, si falta, el del CUIL. `null` para una persona jurídica. */
  dni: string | null;
  /** El DNI que trae el CUIL, cuando lo hay. */
  cuilDni: string | null;
}

export function identityKeys(input: { cuit?: string | null; dni?: string | null; personType?: string | null }): IdentityKeys {
  if (input.personType === 'Juridica') return { cuit: cuitKey(input.cuit), dni: null, cuilDni: null };
  const cuilDni = cuilDniKey(input.cuit, input.personType);
  return { cuit: cuitKey(input.cuit), dni: dniKey(input.dni) ?? cuilDni, cuilDni };
}

/**
 * Los DNI que identifican a una persona: el cargado y el que trae el CUIL.
 * Sirve para cruzar a alguien cargado solo con DNI con otro cargado solo con
 * CUIL. Una persona jurídica no tiene ninguno.
 */
export function identityDniKeys(input: { cuit?: string | null; dni?: string | null; personType?: string | null }): string[] {
  if (input.personType === 'Juridica') return [];
  const keys: string[] = [];
  const own = dniKey(input.dni);
  if (own) keys.push(own);
  const fromCuit = cuilDniKey(input.cuit, input.personType);
  if (fromCuit && !keys.includes(fromCuit)) keys.push(fromCuit);
  return keys;
}
