import { formatMonthShort } from './format';

interface TrendPoint {
  /** `AAAA-MM`; las API viejas no lo mandan. */
  period?: string;
  month: string;
}

/**
 * El mes de cada punto de la serie del panel, escrito en el idioma de la pantalla desde su período.
 * Sin período se conserva el texto que mandó la API.
 */
export function localizedTrend<T extends TrendPoint>(points: readonly T[], locale?: string): T[] {
  return points.map((point) =>
    point.period ? { ...point, month: formatMonthShort(`${point.period}-01`, locale) } : point,
  );
}
