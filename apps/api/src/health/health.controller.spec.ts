import type { Response } from 'express';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { KeyringService, KeyringState } from '../common/file-crypto/keyring.service';
import type { PdfInspector, PdfInspectorState } from '../common/files/pdf-inspector';
import { HealthController } from './health.controller';

function controller(dbUp: boolean, files: KeyringState, pdf: PdfInspectorState = 'ready') {
  const prisma = {
    baseClient: { $queryRaw: jest.fn(dbUp ? () => Promise.resolve([1]) : () => Promise.reject(new Error('down'))) },
  } as unknown as PrismaService;
  const keyring = { verify: jest.fn().mockResolvedValue(files) } as unknown as KeyringService;
  const inspector = { check: jest.fn().mockResolvedValue(pdf) } as unknown as PdfInspector;
  const res = { status: jest.fn() } as unknown as Response;
  return { health: new HealthController(prisma, keyring, inspector), res, keyring, inspector };
}

describe('HealthController — CP-1724: estado de la clave maestra en /api/health', () => {
  it('base y clave listas: 200 y ok', async () => {
    const { health, res } = controller(true, 'ready');
    const body = await health.check(res);
    expect(body).toMatchObject({ status: 'ok', db: 'connected', files: 'ready' });
    expect(res.status).not.toHaveBeenCalled();
  });

  it.each(['key-missing', 'key-invalid', 'key-mismatch', 'unverified'] as const)(
    'clave en %s: 503, degraded y solo "unavailable" hacia afuera',
    async (state) => {
      const { health, res } = controller(true, state);
      const body = await health.check(res);
      expect(res.status).toHaveBeenCalledWith(503);
      expect(body).toMatchObject({ status: 'degraded', db: 'connected', files: 'unavailable' });
      expect(Object.keys(body).sort((a, b) => a.localeCompare(b))).toEqual(['buildSha', 'db', 'files', 'pdf', 'pii', 'status', 'timestamp']);
      expect(JSON.stringify(body)).not.toContain(state);
    },
  );

  it('base caída antes de la primera verificación: 503, sin dar el servicio por sano', async () => {
    const { health, res, keyring } = controller(false, 'unverified');
    const body = await health.check(res);
    expect(body).toMatchObject({ status: 'degraded', db: 'disconnected', files: 'unavailable' });
    expect(res.status).toHaveBeenCalledWith(503);
    expect(keyring.verify).toHaveBeenCalled();
  });

  it('base caída con la clave ya verificada: 200 y degraded, como antes', async () => {
    const { health, res } = controller(false, 'ready');
    expect(await health.check(res)).toMatchObject({ status: 'degraded', db: 'disconnected', files: 'ready' });
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe('HealthController — CP-3412: la revisión de PDF está disponible (N4)', () => {
  it('con el hilo de revisión funcionando: 200, ok y pdf ready', async () => {
    const { health, res, inspector } = controller(true, 'ready', 'ready');
    expect(await health.check(res)).toMatchObject({ status: 'ok', files: 'ready', pdf: 'ready' });
    expect(res.status).not.toHaveBeenCalled();
    expect(inspector.check).toHaveBeenCalled();
  });

  it('si el hilo no arranca (falta el trabajador del build o unpdf): 503 y degraded, así un despliegue roto no reemplaza al que anda', async () => {
    const { health, res } = controller(true, 'ready', 'unavailable');
    expect(await health.check(res)).toMatchObject({ status: 'degraded', files: 'ready', pdf: 'unavailable' });
    expect(res.status).toHaveBeenCalledWith(503);
  });
});

describe('HealthController — CP-4148: pendientes de cifrar, sin números', () => {
  const withBackfill = (pending: { persons: number; bankAccounts: number } | null) => {
    const { health, res } = controller(true, 'ready');
    const backfill = { pendingForHealth: jest.fn().mockResolvedValue(pending) };
    const prisma = (health as any).prisma;
    return { health: new HealthController(prisma, (health as any).keyring, (health as any).pdfInspector, backfill as any), res };
  };

  it.each([
    [{ persons: 0, bankAccounts: 0 }, 'ok'],
    [{ persons: 3, bankAccounts: 0 }, 'pending'],
    [{ persons: 0, bankAccounts: 7 }, 'pending'],
    [null, null],
  ])('con %j informa pii=%s y nunca el total', async (pending, expected) => {
    const { health, res } = withBackfill(pending);
    const body = await health.check(res);
    expect(body.pii).toBe(expected);
    expect(body).not.toHaveProperty('piiPending');
    expect(JSON.stringify(body)).not.toMatch(/"(persons|bankAccounts)"/);
  });
});

describe('HealthController — CP-4750: el commit desplegado sale en /api/health (O1)', () => {
  const original = process.env.BUILD_SHA;
  afterEach(() => {
    if (original === undefined) delete process.env.BUILD_SHA;
    else process.env.BUILD_SHA = original;
  });

  it('con BUILD_SHA en el ambiente lo devuelve tal cual, sin cambiar el estado', async () => {
    process.env.BUILD_SHA = '0123456789abcdef0123456789abcdef01234567';
    const { health, res } = controller(true, 'ready');
    expect(await health.check(res)).toMatchObject({ status: 'ok', buildSha: '0123456789abcdef0123456789abcdef01234567' });
    expect(res.status).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '   '])('sin BUILD_SHA (%j, imagen construida a mano) devuelve null', async (value) => {
    if (value === undefined) delete process.env.BUILD_SHA;
    else process.env.BUILD_SHA = value;
    const { health, res } = controller(true, 'ready');
    expect((await health.check(res)).buildSha).toBeNull();
  });

  it('degradado (503) también informa el commit: sirve para saber qué versión falló', async () => {
    process.env.BUILD_SHA = 'abc1234';
    const { health, res } = controller(true, 'key-missing');
    expect(await health.check(res)).toMatchObject({ status: 'degraded', buildSha: 'abc1234' });
  });
});

describe('HealthController — CP-4508: pendientes de cifrar frenan el arranque, no el servicio en marcha', () => {
  const withStartup = (pending: { persons: number; bankAccounts: number }, startupFinished: boolean) => {
    const { health, res } = controller(true, 'ready');
    const backfill = { pendingForHealth: jest.fn().mockResolvedValue(pending), startupFinished };
    const prisma = (health as any).prisma;
    return { health: new HealthController(prisma, (health as any).keyring, (health as any).pdfInspector, backfill as any), res };
  };

  it('CP-4508 — con filas sin índice ciego y el relleno del arranque sin terminar responde 503 pending: Railway no pasa a un despliegue nuevo', async () => {
    const { health, res } = withStartup({ persons: 2, bankAccounts: 0 }, false);
    expect(await health.check(res)).toMatchObject({ status: 'degraded', pii: 'pending' });
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it('CP-4508 — terminado el relleno del arranque, pendiente es solo informativo (200); sin pendientes, ok', async () => {
    const { health, res } = withStartup({ persons: 2, bankAccounts: 0 }, true);
    expect(await health.check(res)).toMatchObject({ status: 'ok', pii: 'pending' });
    expect(res.status).not.toHaveBeenCalledWith(503);
    const clean = withStartup({ persons: 0, bankAccounts: 0 }, false);
    expect(await clean.health.check(clean.res)).toMatchObject({ status: 'ok', pii: 'ok' });
  });
});
