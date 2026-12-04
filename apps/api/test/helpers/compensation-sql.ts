import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** La carpeta `prisma/compensacion` de la API. */
const COMPENSACION = join(__dirname, '..', '..', 'prisma', 'compensacion');

/** El texto de un SQL compensatorio de `prisma/compensacion`. */
export function compensationText(file: string): string {
  return readFileSync(join(COMPENSACION, file), 'utf8');
}

/**
 * Las sentencias de un SQL compensatorio, para correrlas una a una con el cliente (que no acepta varias por llamada). Parte por
 * los `;` de nivel superior: ignora comentarios de línea y respeta los cuerpos entre `$$`.
 */
export function compensationStatements(file: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inDollar = false;
  for (const line of compensationText(file).split('\n')) {
    if (!inDollar && line.trim().startsWith('--')) continue;
    current += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inDollar = !inDollar;
    if (!inDollar && line.trimEnd().endsWith(';')) {
      statements.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}
