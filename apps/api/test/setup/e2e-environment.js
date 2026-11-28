const NodeEnvironment = require('jest-environment-node').TestEnvironment;

/**
 * Entorno de las pruebas de integración: cierra el cliente de limpieza sin
 * extensiones (`test/helpers/raw-prisma.ts`) cuando termina cada archivo.
 *
 * Se cierra acá y no en un `afterAll` porque los `afterAll` de la raíz corren en
 * el orden en que se declaran: uno declarado en un archivo de configuración
 * correría antes que el `afterAll(cleanDatabase)` de la prueba, que volvería a
 * abrir el cliente y dejaría sus conexiones colgadas. `teardown` corre después
 * de todos los hooks.
 */
class E2eEnvironment extends NodeEnvironment {
  async teardown() {
    const client = this.global.__realfyRawPrisma;
    if (client) {
      this.global.__realfyRawPrisma = undefined;
      await client.$disconnect();
    }
    await super.teardown();
  }
}

module.exports = E2eEnvironment;
