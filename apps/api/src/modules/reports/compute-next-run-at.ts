import { todayInAR } from '@realfy/shared';

/**
 * Próxima ejecución de un reporte programado, siempre a las 12:00 UTC:
 *   daily   → mañana
 *   weekly  → el próximo lunes
 *   monthly → el 1 del mes siguiente
 * Cualquier otro valor se trata como diario. `now` permite fijar el instante.
 * «Mañana», «lunes» y «mes siguiente» se cuentan desde el día de hoy en Buenos
 * Aires: de 21 a 24 en UTC ya es el día siguiente.
 */
export function computeNextRunAt(frequency: string, now: Date = new Date()): Date {
  const today = todayInAR(now);
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const day = today.getUTCDate();
  switch (frequency) {
    case 'weekly': {
      const dayOfWeek = today.getUTCDay();
      const daysUntilMon = dayOfWeek === 0 ? 1 : dayOfWeek === 1 ? 7 : 8 - dayOfWeek;
      return new Date(Date.UTC(year, month, day + daysUntilMon, 12));
    }
    case 'monthly':
      return new Date(Date.UTC(year, month + 1, 1, 12));
    case 'daily':
    default:
      return new Date(Date.UTC(year, month, day + 1, 12));
  }
}
