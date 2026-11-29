import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..', '..', 'src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return full.endsWith('.ts') && !full.endsWith('.spec.ts') && !full.endsWith('.testing.ts') ? [full] : [];
  });
}

describe('CUIT de la inmobiliaria en los documentos', () => {
  it('CP-2253 — ningún documento imprime el CUIT de la inmobiliaria sin pasar por el helper de CUIT imprimible', () => {
    const offenders: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8');
      // Una línea «CUIT: ${…}» armada a mano con el CUIT de la inmobiliaria (el helper la arma ya validada).
      if (/CUIT: \$\{\s*tenant\??\.cuit/.test(text) || /text: `CUIT: \$\{(?!cuit\b)/.test(text)) {
        offenders.push(relative(SRC, file));
      }
    }
    // El comprobante fiscal arma su línea con el CUIT del emisor, ya validado antes de imprimirse (CP-2252).
    expect(offenders.filter((f) => !f.endsWith('invoices/fiscal-pdf.service.ts'))).toEqual([]);
  });

  it('los documentos de la lista usan el helper `cuitLine`', () => {
    const files = [
      'modules/cash/receipts.service.ts',
      'modules/collections/collection-letter.service.ts',
      'modules/deposits/move-out-pdf.service.ts',
      'modules/follow-ups/renewal-addendum-pdf.service.ts',
      'modules/liquidaciones/pdf.service.ts',
      'modules/renditions/rendition-pdf.service.ts',
      'modules/owner-accounts/owner-statement-pdf.service.ts',
    ];
    for (const f of files) expect(readFileSync(join(SRC, f), 'utf8')).toContain('cuitLine(');
  });
});
