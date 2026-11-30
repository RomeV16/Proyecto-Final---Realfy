import { cacheControlFor, contentDisposition, downloadName, FILE_RESPONSE_CSP, volumeLimits } from './download-headers';

describe('CP-3378 — cabeceras de una descarga', () => {
  it('Content-Disposition con nombre ASCII de respaldo y filename* en UTF-8 (RFC 6266 y 5987)', () => {
    expect(contentDisposition('attachment', 'DNI frente.jpg')).toBe(`attachment; filename="DNI frente.jpg"; filename*=UTF-8''DNI%20frente.jpg`);
    expect(contentDisposition('inline', 'Peña (dorso)*.pdf')).toBe(
      `inline; filename="Pe_a (dorso)*.pdf"; filename*=UTF-8''Pe%C3%B1a%20%28dorso%29%2A.pdf`,
    );
    // Comillas, barras y saltos no rompen la cabecera.
    expect(contentDisposition('attachment', 'a"b\\c\r\nd.pdf')).toBe(`attachment; filename="a_b_c__d.pdf"; filename*=UTF-8''a%22b%5Cc%0D%0Ad.pdf`);
  });

  it('el nombre de descarga se sanea y lleva la extensión del tipo detectado', () => {
    expect(downloadName('DNI frente.pdf', 'image/jpeg')).toBe('DNI frente.jpg');
    expect(downloadName('../../etc/passwd', 'application/pdf')).toBe('passwd.pdf');
    expect(downloadName('contrato', 'application/pdf')).toBe('contrato.pdf');
    expect(downloadName(null, 'image/png')).toBe('archivo.png');
    expect(downloadName('\u202Egpj.exe', 'image/webp')).toBe('gpj.webp');
  });

  it('caché: no-store para la clase A y para lo que no es imagen; privada e inmutable para imágenes de clase B', () => {
    expect(cacheControlFor('Sensible', 'image/jpeg')).toBe('no-store');
    expect(cacheControlFor('Interno', 'application/pdf')).toBe('no-store');
    expect(cacheControlFor('Interno', 'image/jpeg')).toBe('private, max-age=3600, immutable');
  });

  it('la CSP de lo que se sirve no deja correr nada', () => {
    expect(FILE_RESPONSE_CSP).toBe("default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  });

  it('los umbrales de volumen salen del entorno, con 30 por hora y 150 por día si faltan o son inválidos', () => {
    expect(volumeLimits({})).toEqual({ hourlyAlert: 30, dailyLimit: 150 });
    expect(volumeLimits({ FILES_A_HOURLY_ALERT: '5', FILES_A_DAILY_LIMIT: '20' })).toEqual({ hourlyAlert: 5, dailyLimit: 20 });
    expect(volumeLimits({ FILES_A_HOURLY_ALERT: '0', FILES_A_DAILY_LIMIT: 'muchos' })).toEqual({ hourlyAlert: 30, dailyLimit: 150 });
    expect(volumeLimits({ FILES_A_HOURLY_ALERT: '-3', FILES_A_DAILY_LIMIT: '2.5' })).toEqual({ hourlyAlert: 30, dailyLimit: 150 });
  });
});
