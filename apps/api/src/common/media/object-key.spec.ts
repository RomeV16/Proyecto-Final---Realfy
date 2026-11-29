import { assertSafeObjectKey, InvalidObjectKeyError } from './object-key';
import { S3Service } from './s3.service';

describe('assertSafeObjectKey', () => {
  it('CP-1638 — acepta las formas de clave que usa el sistema', () => {
    for (const key of [
      'bill-documents/t-1/abc123.pdf',
      'fiscal/t-1/libro-iva-ventas/2026-11.xlsx',
      't-1/persons/p-1/d-1.pdf',
      't-1/persons/p-1/d-1/original.jpg',
      'tenants/t-1/tickets/k-1/comments/c-1/thumb.jpg',
    ]) {
      expect(() => assertSafeObjectKey(key)).not.toThrow();
    }
    expect(() => assertSafeObjectKey('t-1/properties/p-1/m-1/original.jpg', { propertyPhoto: true })).not.toThrow();
  });

  it('CP-1638 — rechaza `..`, segmentos vacíos, barras al borde y caracteres fuera de la forma', () => {
    for (const key of [
      '',
      'x.pdf',
      't-1/../x.pdf',
      't-1//x.pdf',
      '/t-1/x.pdf',
      't-1/x.pdf/',
      't-1/a b/x.pdf',
      't-1/p-1/d-1./x',
      't-1/p-1/x',
      't-1/p-1/x.',
      't-1/p-1/\u0000x.pdf',
      't-1/p-1/%2e%2e.pdf',
      `t-1/${'a'.repeat(600)}.pdf`,
    ]) {
      expect(() => assertSafeObjectKey(key)).toThrow(InvalidObjectKeyError);
    }
  });

  it('CP-1639 — una clave que no es foto de propiedad no puede llevar el segmento properties', () => {
    for (const key of [
      't-1/properties/p-1/x.pdf',
      't-1/persons/p-1/properties/x.pdf',
      'properties/t-1/x.pdf',
      't-1/persons/p-1/d-1./properties/x',
    ]) {
      expect(() => assertSafeObjectKey(key)).toThrow(InvalidObjectKeyError);
    }
  });

  it('CP-1639 — una foto de propiedad exige exactamente la forma <inmobiliaria>/properties/<propiedad>/<foto>/<archivo>', () => {
    for (const key of [
      't-1/persons/p-1/m-1/original.jpg',
      't-1/properties/p-1/original.jpg',
      't-1/properties/p-1/m-1/x/original.jpg',
    ]) {
      expect(() => assertSafeObjectKey(key, { propertyPhoto: true })).toThrow(InvalidObjectKeyError);
    }
  });
});

describe('S3Service.upload', () => {
  const service = () => new S3Service({ get: (_k: string, d?: unknown) => d } as any);

  it('CP-1640 — falla de forma explícita, sin enviar nada, con una clave inválida', async () => {
    const s3 = service();
    const send = jest.spyOn((s3 as any).client, 'send').mockResolvedValue({});
    await expect(
      s3.upload('t-1/persons/p-1/d./properties/x', Buffer.from('x'), 'application/pdf'),
    ).rejects.toBeInstanceOf(InvalidObjectKeyError);
    await expect(
      s3.upload('t-1/properties/p-1/m-1/original.jpg', Buffer.from('x'), 'image/jpeg'),
    ).rejects.toBeInstanceOf(InvalidObjectKeyError);
    expect(send).not.toHaveBeenCalled();
  });

  it('CP-1640 — sube una clave válida y una foto de propiedad con la opción', async () => {
    const s3 = service();
    const send = jest.spyOn((s3 as any).client, 'send').mockResolvedValue({});
    await s3.upload('t-1/persons/p-1/d-1.pdf', Buffer.from('x'), 'application/pdf');
    await s3.upload('t-1/properties/p-1/m-1/original.jpg', Buffer.from('x'), 'image/jpeg', { propertyPhoto: true });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('CP-1640 — manda el nombre de descarga fijo como Content-Disposition', async () => {
    const s3 = service();
    const send = jest.spyOn((s3 as any).client, 'send').mockResolvedValue({});
    await s3.upload('t-1/persons/p-1/d-1.pdf', Buffer.from('x'), 'application/pdf', {
      contentDisposition: 'attachment; filename="documento.pdf"',
    });
    expect((send.mock.calls[0][0] as any).input.ContentDisposition).toBe('attachment; filename="documento.pdf"');
  });

  it('CP-1640 — un fallo del almacenamiento no devuelve el bucket ni la clave al cliente', async () => {
    const s3 = service();
    jest.spyOn((s3 as any).client, 'send').mockRejectedValue(new Error('boom'));
    const err = await s3.upload('t-1/persons/p-1/d-1.pdf', Buffer.from('x'), 'application/pdf').catch((e) => e);
    expect(err.getResponse()).toEqual({ error: 'S3_UPLOAD_FAILED', message: 'Failed to upload file to storage' });
  });

  it('CP-1631 — keyFromObjectUrl devuelve la clave de una URL del bucket y null si es de otro lado', () => {
    const s3 = service();
    const url = s3.getObjectUrl('t-1/persons/p-1/d-1./properties/x');
    expect(s3.keyFromObjectUrl(url)).toBe('t-1/persons/p-1/d-1./properties/x');
    expect(s3.keyFromObjectUrl('https://otro.test/x')).toBeNull();
    expect(s3.keyFromObjectUrl(s3.getObjectUrl(''))).toBeNull();
  });
});
