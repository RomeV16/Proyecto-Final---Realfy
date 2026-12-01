// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * CP-4161: ningún componente escribe texto visible en el JSX. Todo lo que ve el usuario pasa por `t()` (es y en); un texto
 * suelto se vería igual en los dos idiomas. La prueba recorre `src/app` y `src/components` y falla ante:
 *  - texto literal entre etiquetas JSX (`<p>Guardar</p>`);
 *  - atributos visibles con texto literal (`aria-label`, `title`, `placeholder`, `alt`, `label`…);
 *  - el primer argumento literal de `toast.*`, `confirm` y `alert`;
 *  - un locale escrito a mano en `toLocale*String`/`Intl.*` (el formato sigue el idioma de la pantalla).
 * Lo que de verdad no se traduce (la marca, las siglas, los códigos técnicos) va en `EXCEPCIONES` con su razón.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const ROOTS = ['app', 'components'];

/** Texto que se escribe igual en los dos idiomas, con su razón. La clave es el texto (sin espacios de los bordes). */
const EXCEPCIONES: Record<string, string> = {
  Realfy: 'la marca',
  '© Realfy ·': 'la marca; el resto del pie va traducido',
  ARS: 'código de moneda ISO',
  USD: 'código de moneda ISO',
  'ARS (PES)': 'moneda con el código que usa ARCA',
  'USD (DOL)': 'moneda con el código que usa ARCA',
  KB: 'unidad de medida',
  CUIT: 'sigla fiscal argentina que se escribe igual en inglés',
  ID: 'sigla',
  '(.crt / .pem / .cer)': 'extensiones de archivo',
  '(.key / .pem)': 'extensiones de archivo',
  '(PEM)': 'nombre del formato',
  '-----BEGIN CERTIFICATE----- ... -----END CERTIFICATE-----': 'formato PEM',
  '-----BEGIN RSA PRIVATE KEY----- ... -----END RSA PRIVATE KEY-----': 'formato PEM',
};

/** Archivos que son bilingües a propósito (se muestran fuera del proveedor de idioma, sin saber el idioma de la persona). */
const ARCHIVOS_BILINGUES: Record<string, string> = {
  'app/global-error.tsx': 'pantalla de último recurso: se dibuja sin proveedor de idioma, con el texto en los dos idiomas',
  'components/error-boundary.tsx': 'respaldo que se dibuja cuando falla el proveedor de idioma: el texto va en los dos idiomas',
};

const ATTRIBUTES = /^(aria-label|aria-description|aria-placeholder|aria-roledescription|aria-valuetext|title|placeholder|alt|label|description|helperText|emptyText|heading|subtitle|tooltip|confirmLabel|cancelLabel|hint|caption)$/;
const LETTERS = /\p{L}{2,}/u;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.tsx$/.test(entry.name) && !/\.(test|spec)\.tsx$/.test(entry.name) && !/test-utils/.test(entry.name) ? [full] : [];
  });
}

const literalOf = (node: ts.Node | undefined): string | null =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;

/** Los textos literales que muestra una expresión (las ramas de un condicional, `||`, `??`). */
function shownBy(expression: ts.Expression | undefined): string[] {
  if (!expression) return [];
  const direct = literalOf(expression);
  if (direct !== null) return [direct];
  if (ts.isParenthesizedExpression(expression)) return shownBy(expression.expression);
  if (ts.isConditionalExpression(expression)) return [...shownBy(expression.whenTrue), ...shownBy(expression.whenFalse)];
  if (ts.isBinaryExpression(expression) && ['||', '??'].includes(expression.operatorToken.getText())) return [...shownBy(expression.left), ...shownBy(expression.right)];
  return [];
}

export function findLiterals(file: string, text: string, excused: Set<string> = new Set()): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const add = (node: ts.Node, kind: string, value: string) => {
    const clean = value.replaceAll(/\s+/g, ' ').trim();
    if (!LETTERS.test(clean)) return;
    if (EXCEPCIONES[clean]) {
      excused.add(clean);
      return;
    }
    found.push(`${kind} «${clean.slice(0, 80)}» (línea ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1})`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) add(node, 'texto', node.getText());
    else if (ts.isJsxExpression(node) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      for (const value of shownBy(node.expression)) add(node, 'texto', value);
    } else if (ts.isJsxAttribute(node) && node.initializer && ATTRIBUTES.test(node.name.getText())) {
      const init = node.initializer;
      const values = ts.isStringLiteral(init) ? [init.text] : ts.isJsxExpression(init) ? shownBy(init.expression) : [];
      for (const value of values) if (!/^https?:/.test(value)) add(node, node.name.getText(), value);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression.getText();
      if (/^(toast(\.\w+)?|window\.confirm|confirm|alert|window\.alert)$/.test(callee)) {
        for (const value of shownBy(node.arguments[0])) add(node, callee, value);
        if (node.arguments[0] && ts.isTemplateExpression(node.arguments[0])) {
          const template = node.arguments[0];
          add(node, callee, template.head.text + template.templateSpans.map((span) => span.literal.text).join(''));
        }
      }
      if (/\.toLocale(Date|Time)?String$/.test(callee)) {
        const first = node.arguments[0];
        if (!first || ts.isStringLiteral(first)) found.push(`${callee} sin el idioma de la pantalla (línea ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1})`);
      }
    } else if (ts.isNewExpression(node) && /^Intl\./.test(node.expression.getText())) {
      const first = node.arguments?.[0];
      if (!first || ts.isStringLiteral(first)) found.push(`${node.expression.getText()} sin el idioma de la pantalla (línea ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1})`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('no hay texto visible escrito en el JSX (CP-4161)', () => {
  const files = ROOTS.flatMap((root) => sources(path.join(SRC, root)));

  it('recorre los componentes y las pantallas', () => {
    expect(files.length).toBeGreaterThan(300);
  });

  it('ningún componente ni pantalla escribe texto sin pasar por t()', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const relative = path.relative(SRC, file).split(path.sep).join('/');
      if (ARCHIVOS_BILINGUES[relative]) continue;
      for (const literal of findLiterals(file, readFileSync(file, 'utf8'))) offenders.push(`${relative}: ${literal}`);
    }
    expect(offenders).toEqual([]);
  });

  it('CP-4162: detecta los textos sueltos, los atributos visibles y los toast', () => {
    const sample = `
      export function A() {
        return (<div title="Guardado" aria-label={ok ? 'Abrir' : t('x')}>
          <p>Hola mundo</p>{open ? 'Cerrar' : null}<input placeholder="Buscar" />
          <span>{t('ok')}</span>
        </div>);
      }
      function B() { toast.success('Listo'); return new Date().toLocaleDateString('es-AR'); }
    `;
    const found = findLiterals('a.tsx', sample).join('\n');
    for (const expected of ['title «Guardado»', "aria-label «Abrir»", 'texto «Hola mundo»', 'texto «Cerrar»', 'placeholder «Buscar»', 'toast.success «Listo»', 'toLocaleDateString sin el idioma'])
      expect(found).toContain(expected);
    expect(found).not.toContain('«ok»');
  });

  it('las excepciones siguen siendo necesarias', () => {
    const used = new Set<string>();
    for (const file of files) findLiterals(file, readFileSync(file, 'utf8'), used);
    expect(Object.keys(EXCEPCIONES).filter((key) => !used.has(key))).toEqual([]);
  });

  it('los archivos bilingües existen', () => {
    for (const relative of Object.keys(ARCHIVOS_BILINGUES)) expect(files.map((f) => path.relative(SRC, f).split(path.sep).join('/'))).toContain(relative);
  });
});
