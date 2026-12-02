import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../../../..');

/** CP-4124 (DEF-728): el tamaño del grupo de hilos y la decisión sobre el pool y bcrypt no se pierden en una edición. */
describe('CP-4124 — grupo de hilos, pool de Prisma y costo de bcrypt', () => {
  it('la imagen de la API fija UV_THREADPOOL_SIZE en la etapa de producción', () => {
    const dockerfile = readFileSync(join(ROOT, 'Dockerfile.api'), 'utf8');
    const runner = dockerfile.slice(dockerfile.indexOf('FROM node:22-alpine AS runner'));
    expect(runner).toMatch(/^ENV UV_THREADPOOL_SIZE=8$/m);
  });

  it('el despliegue documenta las variables, el pool y la decisión sobre bcrypt', () => {
    const doc = readFileSync(join(ROOT, 'docs/despliegue.md'), 'utf8');
    for (const text of [
      'MAX_CONCURRENT_REQUESTS',
      'MAX_QUEUED_REQUESTS',
      'QUEUE_WAIT_MS',
      'REQUEST_TIMEOUT_MS',
      'RETRY_AFTER_SECONDS',
      'connection_limit=15',
      'pool_timeout=10',
      'UV_THREADPOOL_SIZE',
      'Costo de bcrypt: se mantiene en 12',
    ]) {
      expect(doc.toLowerCase()).toContain(text.toLowerCase());
    }
  });

  it('el costo de bcrypt del código es el documentado', () => {
    for (const file of ['modules/auth/auth.service.ts', 'common/access/access-links.service.ts', 'modules/auth/password-reset.service.ts']) {
      expect(readFileSync(join(ROOT, 'apps/api/src', file), 'utf8')).toMatch(/(?:bcryptRounds|BCRYPT_ROUNDS) = 12;/);
    }
  });
});
