import { describe, expect, it } from 'vitest';
import { ContractAgreementKind, IndexType, NotificationType } from '@realfy/shared';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

type Messages = Record<string, unknown>;

/** Aplana un árbol de mensajes a pares ruta → texto. */
function flatten(node: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof node === 'string') {
    out[prefix] = node;
  } else if (node !== null && typeof node === 'object' && !Array.isArray(node)) {
    for (const [key, value] of Object.entries(node as Messages)) flatten(value, prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

const esFlat = flatten(es);
const enFlat = flatten(en);

function at(tree: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, part) => (node as Messages | undefined)?.[part], tree);
}

/**
 * Textos que pueden ser iguales en español y en inglés: siglas y nombres propios
 * (CUIT, CBU, EPEC, MercadoPago), palabras que se escriben igual en los dos
 * idiomas (Total, Subtotal, Portal, Tickets, Factor, Roles, Color) y formatos
 * con variables. La lista es por valor, así que una clave nueva con uno de estos
 * textos no obliga a tocarla. Un texto sin letras o hecho solo de variables y
 * símbolos (0.00, #, {count} · {amount}) se acepta siempre.
 */
const IDENTICAL_VALUES = new Set<string>([
  'ARS',
  'Actual',
  'Agenda',
  'Aguas Cordobesas',
  'Alias',
  'BCRA',
  'Base',
  'CAE',
  'CAE: {cae}',
  'CBU',
  'CCP',
  'CN (Common Name)',
  'CUIT',
  'CUIT / CUIL',
  'CUIT {value}',
  'Color',
  'DNI',
  'DNI {value}',
  'DOCX (Word)',
  'EPEC',
  'Ecogas',
  'Error',
  'Excel',
  'Extra',
  'Factor',
  'Gas',
  'General',
  'Hotel',
  'ICL',
  'ID',
  'INDEC',
  'IPC',
  'Inspector',
  'Internet',
  'Manual',
  'Marketing',
  'Mercado Pago',
  'MercadoPago',
  'Municipal',
  'Municipalidad de Córdoba',
  'No',
  'PDF',
  'Portal',
  'Provisional',
  'Realfy',
  'Ref. {reference}',
  'Rentas de Córdoba',
  'Roles',
  'Subtotal',
  'Subtotal:',
  'Ticket',
  'Tickets',
  'Total',
  'US$',
  'UVA',
  'Variables',
  'WhatsApp',
  'Web',
  'liquidacion-{period}',
  '{days} d',
  '{days}d',
  '{hours} h',
  '€ (Euro)',
  'XX-XXXXXXXX-X',
]);

/** Texto sin letras una vez quitadas las variables: números, símbolos, formatos. */
function hasNoWords(text: string): boolean {
  return !/[A-Za-zÁ-ÿ]/.test(text.replace(/\{[^{}]*\}/g, ''));
}

describe('CP-1550: ningún texto de en.json queda sin traducir', () => {
  it('todo texto igual en los dos idiomas es uno de los permitidos', () => {
    const untranslated = Object.keys(esFlat)
      .filter((key) => enFlat[key] === esFlat[key] && !hasNoWords(esFlat[key]) && !IDENTICAL_VALUES.has(esFlat[key]))
      .map((key) => `${key} = ${esFlat[key]}`);
    expect(untranslated, `Sin traducir al inglés:\n${untranslated.join('\n')}`).toEqual([]);
  });

  it('CP-1551: la lista de permitidos no esconde una variante que el glosario descarta', () => {
    const found = [...IDENTICAL_VALUES].filter((value) => [...FORBIDDEN_ES, ...FORBIDDEN_EN].some(([pattern]) => pattern.test(value)));
    expect(found, found.join('\n')).toEqual([]);
  });
});

/** Posición del `}` que cierra la llave abierta en `start`. */
function closingBrace(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return text.length;
}

/**
 * Variables ICU de un mensaje: `{name}` y `{count, plural, …}` cuentan por el
 * nombre; el texto de cada rama de un plural o un select se recorre aparte.
 */
function placeholders(text: string, names = new Set<string>()): string[] {
  let pos = text.indexOf('{');
  while (pos !== -1) {
    const end = closingBrace(text, pos);
    const [name, kind, ...rest] = text.slice(pos + 1, end).split(',');
    names.add(name.trim());
    if (kind && /plural|select/.test(kind)) {
      const branches = rest.join(',');
      let branch = branches.indexOf('{');
      while (branch !== -1) {
        const close = closingBrace(branches, branch);
        placeholders(branches.slice(branch + 1, close), names);
        branch = branches.indexOf('{', close + 1);
      }
    }
    pos = text.indexOf('{', end + 1);
  }
  return [...names].sort();
}

describe('CP-1552: los dos idiomas usan las mismas variables', () => {
  it('cada mensaje tiene en inglés las mismas variables que en español', () => {
    const different = Object.keys(esFlat)
      .filter((key) => key in enFlat)
      .filter((key) => placeholders(esFlat[key]).join('|') !== placeholders(enFlat[key]).join('|'))
      .map((key) => `${key}: es [${placeholders(esFlat[key])}] en [${placeholders(enFlat[key])}]`);
    expect(different, different.join('\n')).toEqual([]);
  });
});

/**
 * Vocabulario legal que el glosario conserva en español: plantillas de contrato
 * y carta documento.
 */
const LEGAL = /^(contractTemplates\.catalog\.|collections\.letter\.)/;

/** Variantes que el glosario prohíbe en español, con el término que corresponde. */
const FORBIDDEN_ES: Array<[RegExp, string]> = [
  [/\bleads?\b/i, 'interesado'],
  [/\bdue(?:ño|ña)s?\b/i, 'titular o locador'],
  [/\bincidencias?\b/i, 'ticket'],
  [/\bprospectos?\b/i, 'interesado'],
  [/\bpipelines?\b/i, 'embudo'],
  [/(?<![\w{-])(?:e-?)?mails?\b/i, 'correo'],
  [/(?<!garantía )\bpropietari[oa]s?\b/i, 'titular o locador'],
  [/\b(?:el|del|al) personal\b/i, 'equipo'],
  [/\bchecklists?\b/i, 'lista de pasos'],
  [/\bkanban\b/i, 'tablero'],
  [/\btours?\b/i, 'tutorial'],
  [/\bfiador(?:es)?\b/i, 'garante'],
  [/\bafip\b/i, 'ARCA'],
  [/\bmultas?\b/i, 'punitorio'],
  [/\bdashboards?\b/i, 'panel'],
  [/condici[óo]n fiscal/i, 'condición frente al IVA'],
  [/\bempleados?\b/i, 'integrante del equipo'],
];

/** Variantes que el glosario prohíbe en inglés. */
const FORBIDDEN_EN: Array<[RegExp, string]> = [
  [/\bprospects?\b/i, 'lead'],
  [/\blandlords?\b/i, 'lessor u owner'],
  [/\bowner statements?\b/i, 'lessor statement'],
  [/\bcontrol panel\b/i, 'dashboard'],
  [/\bcheques?\b/i, 'check'],
  [/\bafip\b/i, 'ARCA'],
  [/\bfunnel\b/i, 'pipeline'],
  [/\bkanban\b/i, 'board'],
  [/\be-mails?\b/i, 'email'],
  [/(?<![\w-])mails?\b(?! piece)/i, 'email'],
  [/\bpersons\b/i, 'people'],
  [/\bbilling conventions?\b/i, 'settlement conventions'],
  [/\bcustomers?\b(?! (?:no\.|number))/i, 'client'],
  [/\brenditions?\b/i, 'remittance'],
  [/\bappraisals?\b|\bappraisers?\b/i, 'valuation / valuer'],
  [/\btutorials?\b/i, 'tour'],
  [/\bstaff\b/i, 'team'],
  [/\bemployees?\b/i, 'team member'],
  [/\barrears\b/i, 'overdue'],
  [/\bvendors?\b/i, 'provider'],
  [/\bpenalt(?:y|ies)\b/i, 'late fee'],
  [/\blessees?\b|\brenters?\b/i, 'tenant'],
  [/\benquir(?:y|ies)\b/i, 'inquiry'],
  [/\bdunning\b/i, 'collections'],
  [/\bclaims?\b/i, 'request (portal) o ticket'],
  [/\bleases?\b|\bleasing\b/i, 'rental o contract'],
  [/\bincidents?\b/i, 'ticket'],
];

function offenders(messages: Record<string, string>, forbidden: Array<[RegExp, string]>): string[] {
  const found: string[] = [];
  for (const [key, text] of Object.entries(messages)) {
    if (LEGAL.test(key)) continue;
    // Una variable como {lead} es un nombre interno, no un texto de la interfaz.
    const visible = text.replace(/\{\s*[\w.]+\s*\}/g, '{}');
    for (const [pattern, use] of forbidden) {
      if (pattern.test(visible)) found.push(`${key} = "${text}" (se dice: ${use})`);
    }
  }
  return found;
}

describe('CP-1553: ningún texto usa una variante que el glosario prohíbe', () => {
  it('español', () => {
    const found = offenders(esFlat, FORBIDDEN_ES);
    expect(found, found.join('\n')).toEqual([]);
  });

  it('inglés', () => {
    const found = offenders(enFlat, FORBIDDEN_EN);
    expect(found, found.join('\n')).toEqual([]);
  });

  it('el tratamiento es de vos, nunca de usted ni de tú', () => {
    const found = Object.entries(esFlat)
      .filter(([key]) => !LEGAL.test(key))
      .filter(([, text]) => /\b(?:desea|ingrese|seleccione|puedes|tienes|selecciona)\b/i.test(text))
      .map(([key, text]) => `${key} = "${text}"`);
    expect(found, found.join('\n')).toEqual([]);
  });
});

describe('CP-1554: toda opción de un enum tiene su rótulo en los dos idiomas', () => {
  const cases: Array<[string, string, string[]]> = [
    ['tipos de índice', 'contracts.indexData.indexTypes', Object.values(IndexType)],
    ['tipos de convenio', 'contractRules.kinds', Object.values(ContractAgreementKind)],
    ['tipos de notificación', 'notifications.types', Object.values(NotificationType)],
  ];

  for (const [name, namespace, values] of cases) {
    it(name, () => {
      for (const [locale, tree] of [['es', es], ['en', en]] as const) {
        const missing = values.filter((value) => typeof at(tree, `${namespace}.${value}`) !== 'string');
        expect(missing, `Faltan en ${locale}.json (${namespace}): ${missing.join(', ')}`).toEqual([]);
      }
    });
  }
});
