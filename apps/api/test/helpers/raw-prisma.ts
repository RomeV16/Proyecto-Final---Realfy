import { PrismaClient } from '@prisma/client';

/**
 * Cliente de Prisma sin extensiones, solo para preparar y limpiar datos en las
 * pruebas (ADR-0020).
 *
 * `PrismaService` monta la eliminación lógica también en `baseClient`, así que
 * un `deleteMany()` sobre un modelo con eliminación lógica lanza error. Las
 * pruebas limpian con este cliente; el código de producción nunca borra en duro
 * y no tiene acceso a él (vive en `test/`, fuera de `src/`).
 *
 * Se crea al primer uso, uno por archivo de pruebas, y el entorno
 * `test/setup/e2e-environment.js` lo desconecta cuando el archivo termina.
 */
const holder = globalThis as typeof globalThis & { __realfyRawPrisma?: PrismaClient };

export function rawPrisma(): PrismaClient {
  holder.__realfyRawPrisma ??= new PrismaClient();
  return holder.__realfyRawPrisma;
}
