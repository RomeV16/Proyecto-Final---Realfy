import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_ROOT = join(__dirname, '..');

/** Corre el ESLint de la web con su configuración real (`.eslintrc.json`) sobre un texto con la ruta indicada. */
function restricted(code: string, filePath: string): string[] {
  const run = spawnSync(
    join(WEB_ROOT, 'node_modules/.bin/eslint'),
    ['--stdin', '--stdin-filename', filePath, '--format', 'json'],
    { input: code, cwd: WEB_ROOT, encoding: 'utf8', env: { ...process.env, ESLINT_USE_FLAT_CONFIG: 'false' } },
  );
  const messages = (JSON.parse(run.stdout) as { messages: { ruleId: string | null; message: string }[] }[])[0].messages;
  return messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.message);
}

describe('lint del orden y del azar en la web (DEF-541, CP-2926 y CP-2927)', () => {
  it('CP-2926: sort() y toSorted() sin comparador son un error; con comparador no', () => {
    expect(restricted('export const a = ["b", "a"].sort();\n', 'src/lib/ejemplo.ts')).toHaveLength(1);
    expect(restricted('export const a = ["b", "a"].toSorted(\n);\n', 'src/lib/ejemplo.ts')).toHaveLength(1);
    expect(restricted('export const a = [2, 1].sort((x, y) => x - y);\n', 'src/lib/ejemplo.ts')).toEqual([]);
  });

  it('CP-2927: Math.random() es un error en el código de producción y no en las pruebas', () => {
    const code = 'export const r = Math.random();\nexport const s = ["b", "a"].sort();\n';
    const messages = restricted(code, 'src/lib/ejemplo.ts');
    expect(messages).toHaveLength(2);
    expect(messages.some((m) => m.includes('crypto.randomUUID'))).toBe(true);
    expect(restricted(code, 'src/lib/ejemplo.test.ts')).toEqual([]);
    expect(restricted(code, 'test/ejemplo.spec.ts')).toEqual([]);
  });
});
