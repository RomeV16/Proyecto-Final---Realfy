import { todayIsoInAR } from '@realfy/shared';

/**
 * Día de hoy (`YYYY-MM-DD`) en la zona de la inmobiliaria, Buenos Aires: es el valor por
 * defecto de los campos de fecha. La fecha UTC (`toISOString`) adelanta un día después de
 * las 21 y un cobro cargado de noche quedaba con fecha de mañana.
 */
export function today(now: Date = new Date()): string {
  return todayIsoInAR(now);
}
