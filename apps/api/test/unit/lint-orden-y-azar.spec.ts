import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const API_ROOT = join(__dirname, '../..');
const SHARED_ROOT = join(API_ROOT, '../../packages/shared');

/**
 * Corre ESLint con la configuración real del paquete (sin la información de tipos, que solo hace falta para otras
 * reglas y exige que el archivo exista en el proyecto) sobre un texto con la ruta indicada.
 */
const SCRIPT = `
import { ESLint } from 'eslint';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const [root, filePath] = process.argv.slice(1);
let code = '';
for await (const chunk of process.stdin) code += chunk;
const config = (await import(pathToFileURL(join(root, 'eslint.config.mjs')).href)).default.map((block) => {
  if (!block.languageOptions?.parserOptions?.project) return block;
  const { project, ...parserOptions } = block.languageOptions.parserOptions;
  return { ...block, languageOptions: { ...block.languageOptions, parserOptions } };
});
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config });
const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
console.log(JSON.stringify(result.messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.message)));
`;

function restricted(code: string, filePath: string, root = API_ROOT): string[] {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', SCRIPT, root, filePath], {
    input: code,
    cwd: root,
    encoding: 'utf8',
  });
  return JSON.parse(out.trim().split('\n').pop() as string) as string[];
}

describe('lint del orden y del azar en la API (DEF-541, CP-2920 a CP-2923)', () => {
  const src = 'src/common/ejemplo.ts';

  it('CP-2920: sort() sin comparador es un error y el mensaje dice qué usar', () => {
    const messages = restricted('export const a = ["b", "a"].sort();\n', src);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('byCode');
  });

  it('CP-2921: toSorted() sin comparador también, aunque la llamada se parta en varias líneas', () => {
    expect(restricted('export const a = ["b", "a"].toSorted(\n);\n', src)).toHaveLength(1);
  });

  it('CP-2922: con comparador no hay error', () => {
    const code = 'export const a = [2, 1].sort((x, y) => x - y);\nexport const b = [2, 1].toSorted((x, y) => x - y);\n';
    expect(restricted(code, src)).toEqual([]);
  });

  it('CP-2923: Math.random() es un error en el código de producción y no en las pruebas', () => {
    const code = 'export const r = Math.random();\nexport const s = ["b", "a"].sort();\n';
    const messages = restricted(code, src);
    expect(messages).toHaveLength(2);
    expect(messages.some((m) => m.includes('randomInt'))).toBe(true);
    expect(restricted(code, 'src/common/ejemplo.spec.ts')).toEqual([]);
    expect(restricted(code, 'src/common/ejemplo.testing.ts')).toEqual([]);
    expect(restricted(code, 'test/unit/ejemplo.spec.ts')).toEqual([]);
  });
});

describe('lint del orden y del azar en el paquete compartido (DEF-541, CP-2924 y CP-2925)', () => {
  const src = 'src/ejemplo.ts';

  it('CP-2924: sort() y toSorted() sin comparador son un error; con comparador no', () => {
    expect(restricted('export const a = ["b", "a"].sort();\n', src, SHARED_ROOT)).toHaveLength(1);
    expect(restricted('export const a = ["b", "a"].toSorted(\n);\n', src, SHARED_ROOT)).toHaveLength(1);
    expect(restricted('export const a = [2, 1].sort((x, y) => x - y);\n', src, SHARED_ROOT)).toEqual([]);
  });

  it('CP-2925: Math.random() es un error en el código de producción y no en las pruebas', () => {
    const code = 'export const r = Math.random();\n';
    expect(restricted(code, src, SHARED_ROOT)).toHaveLength(1);
    expect(restricted(code, 'src/ejemplo.spec.ts', SHARED_ROOT)).toEqual([]);
  });
});

describe('lint de reduce sin valor inicial y del «hoy» en UTC (DEF-560, DEF-561, CP-3070 a CP-3075)', () => {
  const src = 'src/common/ejemplo.ts';

  it('CP-3070: reduce() y reduceRight() con un solo argumento son un error y el mensaje pide el valor inicial', () => {
    const code = 'export const a = [1, 2].reduce((x, y) => x + y);\nexport const b = [1, 2].reduceRight(\n  (x, y) => x + y,\n);\n';
    const messages = restricted(code, src);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('valor inicial');
  });

  it('CP-3071: con valor inicial no hay error', () => {
    const code = 'export const a = [1, 2].reduce((x, y) => x + y, 0);\nexport const b = [1, 2].reduceRight((x, y) => x + y, 0);\n';
    expect(restricted(code, src)).toEqual([]);
  });

  it('CP-3072: reduce() sin valor inicial también es un error en las pruebas (a diferencia de sort y Math.random)', () => {
    const code = 'export const a = [1, 2].reduce((x, y) => x + y);\n';
    expect(restricted(code, 'src/common/ejemplo.spec.ts')).toHaveLength(1);
    expect(restricted(code, 'src/common/ejemplo.testing.ts')).toHaveLength(1);
    expect(restricted(code, 'test/unit/ejemplo.spec.ts')).toHaveLength(1);
  });

  it('CP-3073: new Date().toISOString().slice(0, 10) y .split("T")[0] son un error y el mensaje nombra el helper', () => {
    const code = 'export const a = new Date().toISOString().slice(0, 10);\nexport const b = new Date().toISOString().split("T")[0];\n';
    const messages = restricted(code, src);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('todayIsoInAR');
  });

  it('CP-3074: la aritmética sobre una fecha dada o un reloj inyectado no se marca', () => {
    const code =
      'export const f = (d: Date) => d.toISOString().slice(0, 10);\n' +
      'export const g = (d: Date) => d.toISOString().split("T")[0];\n' +
      'export const h = new Date(0).toISOString().slice(0, 10);\n' +
      'export const i = new Date().toISOString().slice(0, 7);\n';
    expect(restricted(code, src)).toEqual([]);
  });

  it('CP-3075: el «hoy» en UTC no se marca en las pruebas', () => {
    const code = 'export const a = new Date().toISOString().slice(0, 10);\n';
    expect(restricted(code, 'src/common/ejemplo.spec.ts')).toEqual([]);
    expect(restricted(code, 'test/unit/ejemplo.spec.ts')).toEqual([]);
  });
});

describe('lint de reduce y del «hoy» en el paquete compartido (DEF-560, DEF-561, CP-3076 y CP-3077)', () => {
  it('CP-3076: reduce() sin valor inicial es un error, también en las pruebas; con valor inicial no', () => {
    const code = 'export const a = [1, 2].reduce((x, y) => x + y);\n';
    expect(restricted(code, 'src/ejemplo.ts', SHARED_ROOT)).toHaveLength(1);
    expect(restricted(code, 'src/ejemplo.spec.ts', SHARED_ROOT)).toHaveLength(1);
    expect(restricted('export const a = [1, 2].reduce((x, y) => x + y, 0);\n', 'src/ejemplo.ts', SHARED_ROOT)).toEqual([]);
  });

  it('CP-3077: el «hoy» en UTC es un error en producción y no en las pruebas', () => {
    const code = 'export const a = new Date().toISOString().slice(0, 10);\nexport const b = new Date().toISOString().split("T")[0];\n';
    expect(restricted(code, 'src/ejemplo.ts', SHARED_ROOT)).toHaveLength(2);
    expect(restricted(code, 'src/ejemplo.spec.ts', SHARED_ROOT)).toEqual([]);
  });
});
