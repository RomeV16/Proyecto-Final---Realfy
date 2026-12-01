import type { HttpException } from '@nestjs/common';

/**
 * Datos variables de un error de la API, en campos estructurados.
 *
 * El mensaje de un error es texto para quien lo lee en los registros; la pantalla muestra la traducción del código
 * (`errors.codes.<código>`) y completa sus huecos con `params`. Los nombres siguen una convención que la web usa para
 * darles formato en el idioma de la pantalla: `…Money` (con `currency` al lado), `…Date` (`AAAA-MM-DD`), `…Period`
 * (`AAAA-MM`), `…Pct`, `…Count` o `…Number`; una lista de textos viaja como arreglo.
 */
export type ErrorParam = string | number | boolean | null | undefined | readonly string[];
export type ErrorParams = Record<string, ErrorParam>;

function body(exception: HttpException): Record<string, unknown> {
  const response = exception.getResponse();
  return typeof response === 'object' && response !== null ? (response as Record<string, unknown>) : {};
}

/** Agrega los datos variables a una excepción ya armada: `throw withParams(conflict('X', 'msg'), { period })`. */
export function withParams<T extends HttpException>(exception: T, params: ErrorParams): T {
  const defined = Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined));
  Object.assign(body(exception), { params: defined });
  return exception;
}

/**
 * Agrega el texto libre de un tercero (el motivo que informa ARCA, el error de una fuente externa). La web lo muestra tal
 * cual, debajo del texto traducido del código.
 */
export function withDetail<T extends HttpException>(exception: T, detail: unknown): T {
  const text = typeof detail === 'string' ? detail.trim() : detail instanceof Error ? detail.message.trim() : '';
  if (text) Object.assign(body(exception), { detail: text });
  return exception;
}

/** Una fecha como `AAAA-MM-DD`, que es lo que espera la web en los datos `…Date`. */
export const dayParam = (date: Date): string => date.toISOString().slice(0, 10);
