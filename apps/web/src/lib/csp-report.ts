/** Lógica del receptor de informes de la política de contenido (la ruta solo la llama). */
/** Tamaño máximo del informe y pedidos por minuto y por origen: un informe de violación pesa unos cientos de bytes. */
export const MAX_REPORT_BYTES = 8 * 1024;
export const MAX_REPORTS_PER_MINUTE = 30;
const WINDOW_MS = 60_000;
const MAX_TRACKED = 1000;

const hits = new Map<string, { start: number; count: number }>();

export function resetCspReportLimiter(): void {
  hits.clear();
}

function limited(key: string, now: number): boolean {
  if (hits.size > MAX_TRACKED) hits.clear();
  const entry = hits.get(key);
  if (!entry || now - entry.start >= WINDOW_MS) {
    hits.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_REPORTS_PER_MINUTE;
}

/** Deja la dirección sin consulta ni fragmento (pueden llevar tokens); lo que no es dirección queda como está, recortado. */
function stripUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`.slice(0, 200);
  } catch {
    return value.slice(0, 60);
  }
}

function short(value: unknown, max = 60): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/** Línea compacta de una violación, sin muestra de código ni consultas de la dirección. */
export function summarize(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;
  const report = (body['csp-report'] ?? body.body ?? body) as Record<string, unknown>;
  const directive = short(report['effective-directive'] ?? report.effectiveDirective ?? report['violated-directive']);
  if (!directive) return null;
  const blocked = report['blocked-uri'] ?? report.blockedURL ?? report.blockedUri;
  const doc = report['document-uri'] ?? report.documentURL ?? report.documentUri;
  const disposition = short(report.disposition) || 'report';
  return `csp ${disposition} directiva=${directive} bloqueado=${stripUrl(blocked) || short(blocked)} pagina=${stripUrl(doc)}`;
}

/** Limita por origen y por tamaño; devuelve el estado HTTP a responder. */
export function handleReport(text: string, declaredLength: number, ip: string, now = Date.now()): number {
  if (limited(ip, now)) return 429;
  if (declaredLength > MAX_REPORT_BYTES || text.length > MAX_REPORT_BYTES) return 413;
  try {
    const parsed: unknown = JSON.parse(text);
    const items = Array.isArray(parsed) ? parsed.slice(0, 5) : [parsed];
    for (const item of items) {
      const line = summarize(item);
      if (line) console.warn(line);
    }
  } catch {
    return 400;
  }
  return 204;
}
