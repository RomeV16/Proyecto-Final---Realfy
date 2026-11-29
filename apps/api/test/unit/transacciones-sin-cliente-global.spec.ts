/**
 * CP-2783 (N3): dentro del callback de una transacción de la facturación o de la anulación de un cobro no se usa el cliente
 * global (`this.prisma.`): cada consulta fuera de `tx` toma OTRA conexión del pool mientras la transacción mantiene la suya con
 * filas bloqueadas, y varias anulaciones o emisiones simultáneas agotan el pool. Se resuelve antes de abrirla o con `tx`.
 * La lista de excepciones está vacía a propósito.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const SRC = path.resolve(__dirname, '../../src');
const EXCEPTIONS: string[] = [];

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__mocks__' || entry.name === '__spec__' ? [] : walk(full);
    return entry.name.endsWith('.ts') && !/\.(spec|testing)\.ts$/.test(entry.name) ? [full] : [];
  });
}

const FILES = [...walk(path.join(SRC, 'modules/invoices')), path.join(SRC, 'modules/liquidaciones/payment-void.service.ts')];

/** Los cuerpos de los callbacks de `$transaction(...)` de un archivo, con la línea donde empiezan. */
function transactionBodies(source: string): Array<{ line: number; body: string }> {
  const out: Array<{ line: number; body: string }> = [];
  const re = /\$transaction\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    // El paréntesis que cierra la llamada: lo de adentro es el callback (y sus opciones).
    let depth = 1;
    let i = match.index + match[0].length;
    for (; i < source.length && depth > 0; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') depth--;
    }
    out.push({ line: source.slice(0, match.index).split('\n').length, body: source.slice(match.index, i) });
  }
  return out;
}

describe('CP-2783 (N3): ninguna transacción de facturación o de anulación usa el cliente global dentro', () => {
  it('hay archivos que revisar', () => {
    expect(FILES.length).toBeGreaterThan(10);
    expect(FILES.some((f) => f.endsWith('emission.service.ts'))).toBe(true);
    expect(FILES.some((f) => f.endsWith('payment-void.service.ts'))).toBe(true);
  });

  it('ningún callback de $transaction usa this.prisma ni this.attempts (que es el cliente global)', () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      const rel = path.relative(SRC, file);
      if (EXCEPTIONS.includes(rel)) continue;
      const source = fs.readFileSync(file, 'utf8');
      for (const { line, body } of transactionBodies(source)) {
        const lines = body.split('\n');
        lines.forEach((text, index) => {
          if (/\bthis\.(prisma|attempts)\b/.test(text) && !/^\s*(\/\/|\*)/.test(text)) offenders.push(`${rel}:${line + index}: ${text.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });

  it('la lista de excepciones está vacía', () => {
    expect(EXCEPTIONS).toEqual([]);
  });
});
