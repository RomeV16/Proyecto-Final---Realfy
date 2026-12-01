import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/csp-report/route';
import { MAX_REPORTS_PER_MINUTE, MAX_REPORT_BYTES, resetCspReportLimiter, summarize } from './csp-report';

const post = (body: string, ip = '1.1.1.1') =>
  POST(new NextRequest('http://localhost:3000/csp-report', { method: 'POST', body, headers: { 'x-forwarded-for': ip } }));

const legacy = JSON.stringify({
  'csp-report': {
    'document-uri': 'https://app.realfy.app/es/p/demo?token=secreto#t=otro',
    'effective-directive': 'img-src',
    'blocked-uri': 'https://x.com/a.png?email=juan@d.com',
    disposition: 'report',
    'script-sample': 'alert(1)',
  },
});

describe('POST /csp-report', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    resetCspReportLimiter();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('CP-4329 registra una línea compacta sin consulta, fragmento ni muestra y responde 204', async () => {
    const res = await post(legacy);
    expect(res.status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][0]);
    expect(line).toBe('csp report directiva=img-src bloqueado=https://x.com/a.png pagina=https://app.realfy.app/es/p/demo');
    expect(line).not.toMatch(/secreto|juan|alert/);
  });

  it('acepta el formato Reporting API (lista) y recorta a 5', async () => {
    const item = { type: 'csp-violation', body: { effectiveDirective: 'script-src', blockedURL: 'inline', documentURL: 'https://a.com/x', disposition: 'report' } };
    const res = await post(JSON.stringify(Array(8).fill(item)));
    expect(res.status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(5);
    expect(String(warn.mock.calls[0][0])).toContain('directiva=script-src bloqueado=inline');
  });

  it('rechaza lo demasiado grande, lo que no es JSON y lo que pasa el tope por minuto', async () => {
    expect((await post('x'.repeat(MAX_REPORT_BYTES + 1))).status).toBe(413);
    expect((await post('no es json')).status).toBe(400);
    expect((await post('{"a":1}')).status).toBe(204);
    expect(warn).not.toHaveBeenCalled();
    for (let i = 0; i < MAX_REPORTS_PER_MINUTE; i++) await post(legacy, '9.9.9.9');
    expect((await post(legacy, '9.9.9.9')).status).toBe(429);
    expect((await post(legacy, '8.8.8.8')).status).toBe(204);
  });

  it('summarize ignora lo que no parece un informe y tolera direcciones raras', () => {
    expect(summarize(null)).toBeNull();
    expect(summarize({})).toBeNull();
    expect(summarize({ 'csp-report': { 'violated-directive': 'img-src', 'blocked-uri': 'data', 'document-uri': 7 } })).toBe(
      'csp report directiva=img-src bloqueado=data pagina=',
    );
  });
});
