import type { ReportLang } from './report-registry';

/** Mes de un reporte (`YYYY-MM`) escrito en el idioma del archivo. */
export function formatReportMonth(monthKey: string, lang: ReportLang): string {
  const [year, month] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(lang === 'en' ? 'en-US' : 'es-AR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Idioma pedido por la web con `?lang=`; sin indicar, español. */
export function reportLangOf(value: unknown): ReportLang {
  return value === 'en' ? 'en' : 'es';
}
