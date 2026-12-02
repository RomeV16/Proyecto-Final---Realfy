import { HttpException } from '@nestjs/common';
import type { FilePurpose } from '../file-crypto/envelope';
import type { FileCryptoService } from '../file-crypto/file-crypto.service';
import type { MediaService } from '../media/media.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ObjectStorage } from '../storage/object-storage';
import type { TenantContextService } from '../tenant/tenant-context.service';
import { FileService } from './file.service';
import type { FileOwners } from './file-owners';
import { PURPOSE_RULES } from './file-purposes';
import type { PdfInspector } from './pdf-inspector';
import { decompressionBombPdf, plainPdf } from './pdf-samples.testing';
import { FilesBusyError } from './semaphore';
import { PdfUploadLimiter, UploadRateLimitedError } from './upload-limiter';

const MB = 1024 * 1024;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

function service(options: { inspection?: Awaited<ReturnType<PdfInspector['inspect']>> | Error; limiter?: PdfUploadLimiter } = {}) {
  const inspect = jest.fn(() =>
    options.inspection instanceof Error ? Promise.reject(options.inspection) : Promise.resolve(options.inspection ?? { ok: true as const }),
  );
  const exists = jest.fn().mockResolvedValue(false);
  const tenantContext = {
    getTenantId: () => 't1',
    getUserId: () => 'u1',
    getPersonId: () => undefined,
  } as unknown as TenantContextService;
  const limiter = options.limiter ?? new PdfUploadLimiter({ perActor: 100, perTenant: 100, windowMs: 60_000 });
  const take = jest.spyOn(limiter, 'take');
  const files = new FileService(
    {} as PrismaService,
    tenantContext,
    {} as FileCryptoService,
    {} as MediaService,
    { exists } as unknown as FileOwners,
    { inspect } as unknown as PdfInspector,
    limiter,
    {} as ObjectStorage,
  );
  return { files, inspect, exists, take };
}

async function failureOf(promise: Promise<unknown>): Promise<{ status: number; error?: string; cause?: string }> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof FilesBusyError) return { status: 503, error: 'FILES_BUSY' };
    const http = err as HttpException;
    const body = http.getResponse() as { error?: string; cause?: string };
    return { status: http.getStatus(), error: body.error, cause: body.cause };
  }
  throw new Error('se esperaba un rechazo');
}

/** Un PDF común de `bytes` de largo (relleno en un flujo de contenido). */
const pdfOf = (bytes: number): Buffer => Buffer.concat([plainPdf(), Buffer.alloc(bytes - plainPdf().length, 0x20)]);

describe('CP-3411 — el almacén aplica el tope del propósito, el límite por minuto y el veredicto del hilo (N3, N4)', () => {
  it('un PDF de 11 MB no entra como documento de persona y no llega a revisarse', async () => {
    const { files, inspect, take } = service();
    expect(await failureOf(files.store({ purpose: 'PersonDocument', ownerId: 'p1', content: pdfOf(11 * MB) }))).toMatchObject({
      status: 413,
      error: 'FILE_TOO_LARGE',
    });
    expect(inspect).not.toHaveBeenCalled();
    expect(take).not.toHaveBeenCalled();
  });

  it('el PDF pasa por el límite y por el hilo con la regla del propósito; cada causa del hilo da su rechazo', async () => {
    for (const [cause, error] of [
      ['encrypted', 'PDF_ENCRYPTED'],
      ['attachments', 'PDF_ACTIVE_CONTENT'],
      ['actions', 'PDF_ACTIVE_CONTENT'],
      ['unverifiable', 'PDF_UNVERIFIABLE'],
    ] as const) {
      const { files, inspect, take, exists } = service({ inspection: { ok: false, cause } });
      expect(await failureOf(files.store({ purpose: 'ContractDocument', ownerId: 'c1', content: plainPdf() }))).toEqual({ status: 400, error, cause });
      expect(take).toHaveBeenCalledWith('t1', 'staff:u1');
      expect(inspect).toHaveBeenCalledWith(expect.any(Buffer), PURPOSE_RULES.ContractDocument.pdf, { tenant: 't1' });
      expect(exists).not.toHaveBeenCalled();
    }
  });

  it('con el límite pasado responde 429 sin ocupar el hilo; con el hilo ocupado, 503 FILES_BUSY', async () => {
    const limiter = new PdfUploadLimiter({ perActor: 1, perTenant: 10, windowMs: 60_000 });
    const limited = service({ limiter });
    await failureOf(limited.files.store({ purpose: 'PersonDocument', ownerId: 'p1', content: plainPdf() }));
    const second = limited.files.store({ purpose: 'PersonDocument', ownerId: 'p1', content: plainPdf() });
    await expect(second).rejects.toBeInstanceOf(UploadRateLimitedError);
    expect(limited.inspect).toHaveBeenCalledTimes(1);

    const busy = service({ inspection: new FilesBusyError(10) });
    expect(await failureOf(busy.files.store({ purpose: 'PersonDocument', ownerId: 'p1', content: plainPdf() }))).toEqual({ status: 503, error: 'FILES_BUSY' });
  });

  it('CP-4006 — una revisión no disponible (transitoria) da 503 PDF_REVIEW_UNAVAILABLE y no un rechazo del PDF; el correo usa su propia clave de cupo', async () => {
    const down = service({ inspection: { ok: false, cause: 'unverifiable', transient: true } });
    expect(await failureOf(down.files.store({ purpose: 'PersonDocument', ownerId: 'p1', content: plainPdf() }))).toEqual({ status: 503, error: 'PDF_REVIEW_UNAVAILABLE' });
    const mail = service();
    await failureOf(mail.files.store({ purpose: 'BillPdf', ownerId: 'd1', content: plainPdf(), channel: 'mail' }));
    expect(mail.take).toHaveBeenCalledWith('t1', 'mail');
  });

  it('una imagen no pasa por el límite de PDF ni por el hilo', async () => {
    const { files, inspect, take } = service();
    expect(await failureOf(files.store({ purpose: 'PersonDocument', ownerId: 'p1', content: JPEG }))).toMatchObject({ status: 404 });
    expect(inspect).not.toHaveBeenCalled();
    expect(take).not.toHaveBeenCalled();
  });
});

describe('CP-3999 — el almacén rechaza el PDF que se descomprime a más del tope antes de revisarlo (H1)', () => {
  it('responde 400 FILE_TOO_LARGE_UNCOMPRESSED y no ocupa el hilo de revisión', async () => {
    const { files, inspect, exists } = service();
    const bomb = await decompressionBombPdf(PURPOSE_RULES.BillPdf.pdf.maxDecodedBytes! + MB);
    expect(await failureOf(files.store({ purpose: 'BillPdf', ownerId: 'b1', content: bomb }))).toMatchObject({ status: 400, error: 'FILE_TOO_LARGE_UNCOMPRESSED' });
    expect(inspect).not.toHaveBeenCalled();
    expect(exists).not.toHaveBeenCalled();
  }, 60_000);
});

describe('CP-3914 — el rechazo temprano de una foto de reclamo mide el contenido sin mirar al dueño ni cifrar', () => {
  const rejected = (run: () => unknown) => failureOf(Promise.resolve().then(run));

  it('una imagen válida pasa y devuelve la regla del propósito', () => {
    const { files, exists } = service();
    const { rule, sniffed } = files.validate('TicketPhoto', JPEG);
    expect(rule).toBe(PURPOSE_RULES.TicketPhoto);
    expect(sniffed.kind).toBe('jpeg');
    expect(exists).not.toHaveBeenCalled();
  });

  it('un PDF, un HTML con nombre de foto y un archivo vacío no pasan como foto de reclamo', async () => {
    const { files } = service();
    for (const [content, error] of [
      [plainPdf(), 'FILE_TYPE_NOT_ALLOWED'],
      [Buffer.from('<html><script>alert(1)</script></html>'), 'FILE_TYPE_NOT_ALLOWED'],
      [Buffer.alloc(0), 'EMPTY_FILE'],
    ] as const) {
      expect(await rejected(() => files.validate('TicketPhoto', content))).toMatchObject({ status: 400, error });
    }
  });

  it('una foto de más de 10 MB y un propósito desconocido se rechazan', async () => {
    const { files } = service();
    const big = Buffer.concat([JPEG, Buffer.alloc(10 * MB)]);
    expect(await rejected(() => files.validate('TicketPhoto', big))).toMatchObject({ status: 413, error: 'FILE_TOO_LARGE' });
    expect(await rejected(() => files.validate('Otro' as FilePurpose, JPEG))).toMatchObject({ status: 400, error: 'FILE_PURPOSE_NOT_ENABLED' });
  });
});
