import { applyDecorators, SetMetadata } from '@nestjs/common';
import type { ReadResource as ReadResourceName } from '@realfy/shared';

export const READ_RESOURCE_KEY = 'readResource';
export const MASK_READS_KEY = 'maskReads';
export const UNMASKED_READS_KEY = 'unmaskedReads';
export const NOT_PERSON_DATA_KEY = 'notPersonData';

/**
 * Exige que la política de lectura de la inmobiliaria permita al rol del
 * usuario leer el recurso. Se suma a @Roles: deben cumplirse las dos.
 */
export const ReadResource = (resource: ReadResourceName) =>
  SetMetadata(READ_RESOURCE_KEY, resource);

/**
 * En la respuesta de la ruta, enmascara los campos de los recursos que el rol
 * del usuario no puede leer, en lugar de rechazar la lectura completa.
 */
export const MaskReads = (...resources: ReadResourceName[]) =>
  SetMetadata(MASK_READS_KEY, resources);

/**
 * La ruta entrega por diseño documentos o datos bancarios de personas a todo rol que la alcanza, y no pasa por el
 * enmascarado por defecto de esos datos (`DEFAULT_MASKED_RESOURCES`). Quién los ve lo decide otro recurso de la
 * política: la ruta tiene que llevar además su `@ReadResource` (lo exige `test/unit/unmasked-reads.spec.ts`). El
 * motivo queda escrito en la ruta y en docs/api.md («Quién ve qué dato sensible y por qué»); la prueba de barrido
 * de datos sensibles lo compara con su lista de excepciones.
 */
export const UnmaskedReads = (reason: string) => SetMetadata(UNMASKED_READS_KEY, reason);

/**
 * Como `@UnmaskedReads`, para un controlador o una ruta cuyas claves `cuit`, `dni` o de cuenta no son de una persona
 * (el CUIT de la propia inmobiliaria): no necesita un `@ReadResource`.
 */
export const NotPersonData = (reason: string) =>
  applyDecorators(SetMetadata(UNMASKED_READS_KEY, reason), SetMetadata(NOT_PERSON_DATA_KEY, true));
