import { expect } from 'vitest';

/** Lo mínimo que se le pide a un esquema compartido (zod) para validar un cuerpo. */
interface SafeParser {
  safeParse(
    input: unknown,
  ): { success: true } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
}

type Call = readonly unknown[];

/**
 * Cuerpo (ya como objeto) del último pedido de `apiClient` a `path` con ese método.
 * Falla si no hubo ninguno: así una prueba de pantalla no pasa sin haber llamado a la API.
 */
export function sentBody(calls: readonly Call[], path: string | RegExp, method: string): Record<string, unknown> {
  const matches = calls.filter(([url, options]) => {
    const sameUrl = typeof url === 'string' && (typeof path === 'string' ? url === path : path.test(url));
    return sameUrl && (options as RequestInit | undefined)?.method === method;
  });
  expect(matches.length, `ningún ${method} a ${String(path)}`).toBeGreaterThan(0);
  const raw = (matches[matches.length - 1][1] as RequestInit).body;
  return typeof raw === 'string' ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

/**
 * Valida el cuerpo que la pantalla mandó de verdad contra el esquema que usa la API.
 * Es lo que evita que el cliente y el servidor se desalineen sin que las pruebas lo vean.
 */
export function expectValidBody(schema: SafeParser, body: unknown): void {
  const result = schema.safeParse(body);
  const detail = result.success
    ? ''
    : result.error.issues.map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`).join('; ');
  expect(result.success, `el cuerpo no cumple el esquema compartido: ${detail}`).toBe(true);
}
