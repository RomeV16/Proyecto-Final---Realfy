import type { Response } from 'express';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { KeyringService, KeyringState } from '../common/file-crypto/keyring.service';
import { HealthController } from './health.controller';

function controller(dbUp: boolean, files: KeyringState) {
  const prisma = {
    baseClient: { $queryRaw: jest.fn(dbUp ? () => Promise.resolve([1]) : () => Promise.reject(new Error('down'))) },
  } as unknown as PrismaService;
  const keyring = { verify: jest.fn().mockResolvedValue(files) } as unknown as KeyringService;
  const res = { status: jest.fn() } as unknown as Response;
  return { health: new HealthController(prisma, keyring), res, keyring };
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
      expect(Object.keys(body).sort((a, b) => a.localeCompare(b))).toEqual(['db', 'files', 'status', 'timestamp']);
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
