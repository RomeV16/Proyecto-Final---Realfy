import { SetMetadata } from '@nestjs/common';
import type { ReadResource as ReadResourceName } from '@realfy/shared';

export const READ_RESOURCE_KEY = 'readResource';
export const MASK_READS_KEY = 'maskReads';
export const UNMASKED_READS_KEY = 'unmaskedReads';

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
 * enmascarado por defecto de esos datos (`DEFAULT_MASKED_RESOURCES`). El motivo queda escrito en la ruta y en
 * docs/api.md («Quién ve qué dato sensible y por qué»); la prueba de regresión de datos sensibles lo exige.
 */
export const UnmaskedReads = (reason: string) => SetMetadata(UNMASKED_READS_KEY, reason);
