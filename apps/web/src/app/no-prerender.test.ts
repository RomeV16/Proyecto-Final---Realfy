import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const appDir = __dirname;
const routeFiles = (readdirSync(appDir, { recursive: true }) as string[])
  .filter((file) => /(^|\/)(page|layout)\.tsx$/.test(file))
  .map((file) => [file, readFileSync(join(appDir, file), 'utf8')] as const);

describe('CP-4872: ninguna ruta vuelve a prerenderizarse sin el nonce', () => {
  it('hay rutas para revisar', () => {
    expect(routeFiles.length).toBeGreaterThan(10);
  });

  it.each(routeFiles)('%s no fuerza una página estática', (_file, source) => {
    expect(source).not.toMatch(/export\s+(async\s+)?function\s+generateStaticParams/);
    expect(source).not.toMatch(/export\s+const\s+dynamic\s*=\s*['"](force-static|error)['"]/);
    expect(source).not.toMatch(/export\s+const\s+revalidate\s*=/);
  });
});
