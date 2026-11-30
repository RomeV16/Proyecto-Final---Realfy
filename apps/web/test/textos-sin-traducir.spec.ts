import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CP-3492: ningún texto visible queda escrito en español dentro de un componente o una página. Todo pasa por las
 * traducciones (`useTranslations`), y los errores de la API se muestran por su código (`useErrorText` / `ErrorNotice`),
 * no con el mensaje crudo del servidor.
 *
 * Es una heurística, no un análisis de tipos. Falla ante:
 *   1. un atributo visible (`placeholder`, `title`, `aria-label`, `alt`, `label`) con texto en español;
 *   2. un `toast.*` o un aviso con texto literal en español;
 *   3. un texto entre etiquetas con letras acentuadas o palabras españolas comunes;
 *   4. un literal con letras acentuadas o `¿ ¡` que no sea un comentario;
 *   5. `err instanceof ApiRequestError ? err.message : …` (muestra el mensaje crudo en vez del texto del código).
 * Las excepciones se declaran con archivo, texto y razón; la lista tiene que ser exacta.
 */
const SRC = join(__dirname, '../src');

const SPANISH = /[áéíóúñ¿¡]|\b(?:de la|del|para|con el|no hay|sin |por favor|error al|ocurrió|guardar|cancelar|aceptar|eliminar)\b/i;

const RULES: Record<string, (line: string) => boolean> = {
  'atributo visible en español': (line) => {
    const m = /\b(?:placeholder|title|aria-label|alt|label|subtitle|description|hint)=(?:"([^"]*)"|\{['`]([^'`]*)['`]\})/.exec(line);
    const text = m?.[1] ?? m?.[2];
    return Boolean(text && SPANISH.test(text));
  },
  'toast o aviso literal en español': (line) => {
    const m = /\b(?:toast\.(?:success|error|info|warning)|setNotice|setFeedback|setError)\(\s*['"`]([^'"`]*)['"`]/.exec(line);
    return Boolean(m && SPANISH.test(m[1]));
  },
  'texto entre etiquetas en español': (line) => {
    const m = />\s*([^<>{}]*[A-Za-zÁÉÍÓÚáéíóúñ]{3,}[^<>{}]*)\s*</.exec(line);
    return Boolean(m && !/=>|&&|\|\||\?/.test(m[1]) && SPANISH.test(m[1]));
  },
  'literal con acentos': (line) => /(['"`])[^'"`\n]*[áéíóúñ¿¡][^'"`\n]*\1/.test(line),
  'mensaje crudo de la API': (line) => /instanceof ApiRequestError \? (\w+)\.message :/.test(line),
};

interface Exception {
  file: string;
  line: string;
  why: string;
}

/** Textos para desarrolladores (nunca llegan a una pantalla) o datos de ejemplo de la herramienta. */
const EXCEPTIONS: Exception[] = [
  { file: 'app/global-error.tsx', line: '<p>Probá de nuevo. Si sigue pasando, recargá la página.</p>', why: 'último recurso de Next cuando falla el layout raíz: no puede depender de proveedores, así que el texto va fijo en los dos idiomas' },
  { file: 'lib/form-body.ts', line: 'if (result.ok === false) throw new Error(`Número inválido: «${text}» (${result.reason})`);', why: 'error de programación: lo captura el código que arma el cuerpo y nunca se muestra' },
  { file: 'lib/money.ts', line: 'super(`Importe inválido: ${String(value)}`);', why: 'error de programación al operar con un importe ilegible; las pantallas validan antes' },
  { file: 'components/ui/confirm-dialog.tsx', line: "if (!ctx) throw new Error('useConfirm requiere <ConfirmProvider> en el árbol');", why: 'aviso al desarrollador por un proveedor faltante' },
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec|testing)\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

const isComment = (line: string) => /^\s*(?:\/\/|\*|\/\*)/.test(line);

interface Hit {
  file: string;
  rule: string;
  line: string;
}

function findHits(): Hit[] {
  const hits: Hit[] = [];
  for (const full of sources(SRC)) {
    const file = relative(SRC, full).split(sep).join('/');
    if (file.startsWith('test-support/') || file.startsWith('i18n/messages/')) continue;
    for (const raw of readFileSync(full, 'utf8').split('\n')) {
      if (isComment(raw)) continue;
      // El comentario al final de la línea no cuenta.
      const line = raw.replace(/\s+\/\/ .*$/, '').trim();
      for (const [rule, test] of Object.entries(RULES)) if (test(line)) hits.push({ file, rule, line });
    }
  }
  return hits;
}

describe('no quedan textos en español fuera de las traducciones (CP-3492)', () => {
  const hits = findHits();
  const allowed = new Set(EXCEPTIONS.map((e) => `${e.file}|${e.line}`));

  it('ningún componente ni página tiene un texto visible escrito a mano', () => {
    const offenders = hits.filter((h) => !allowed.has(`${h.file}|${h.line}`)).map((h) => `${h.file} [${h.rule}] ${h.line}`);
    expect(offenders).toEqual([]);
  });

  it('cada excepción declarada sigue existiendo y trae su razón', () => {
    const present = new Set(hits.map((h) => `${h.file}|${h.line}`));
    expect(EXCEPTIONS.filter((e) => !present.has(`${e.file}|${e.line}`)).map((e) => e.file)).toEqual([]);
    expect(EXCEPTIONS.every((e) => e.why.length > 20)).toBe(true);
  });

  it('informa cuántas excepciones quedan', () => {
    console.info(`[textos] excepciones declaradas: ${EXCEPTIONS.length}`);
    expect(EXCEPTIONS.length).toBeLessThan(10);
  });
});
