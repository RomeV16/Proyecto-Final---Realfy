import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CP-3657: el correo transaccional (sale aunque `MESSAGING_MODE=off`) tiene una sola puerta. Solo el servicio de enlaces
 * de acceso puede encolarlo; cualquier otro uso de `enqueueTransactional` hace fallar esta prueba hasta que alguien lo
 * revise, porque un mensaje mal declarado le llegaría a un cliente real del piloto con el envío apagado.
 */
const SRC = join(__dirname, '..', '..', 'src');
const ALLOWED: Record<string, string> = {
  'common/access/access-links.service.ts': 'enlaces de acceso (plantilla user_invitation)',
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

describe('Correo transaccional con una sola puerta (CP-3657)', () => {
  it('CP-3657 — solo el servicio de enlaces de acceso llama a `enqueueTransactional`', () => {
    const callers = sources(SRC)
      .filter((f) => /\.enqueueTransactional\s*\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f))
      .sort((a, b) => a.localeCompare(b));
    expect(callers).toEqual(Object.keys(ALLOWED));
  });
});
