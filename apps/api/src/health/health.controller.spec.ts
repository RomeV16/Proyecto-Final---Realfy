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

  it.each(['key-missing', 'key-invalid', 'key-mismatch'] as const)('clave en %s: 503 y degraded, sin datos de la clave', async (files) => {
    const { health, res } = controller(true, files);
    const body = await health.check(res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(body).toMatchObject({ status: 'degraded', db: 'connected', files });
    expect(Object.keys(body).sort()).toEqual(['db', 'files', 'status', 'timestamp']);
  });

  it('base caída: degraded con 200, como antes, y la clave sin verificar', async () => {
    const { health, res, keyring } = controller(false, 'unverified');
    const body = await health.check(res);
    expect(body).toMatchObject({ status: 'degraded', db: 'disconnected', files: 'unverified' });
    expect(res.status).not.toHaveBeenCalled();
    expect(keyring.verify).toHaveBeenCalled();
  });

  it('base arriba pero clave todavía sin verificar: degraded con 200', async () => {
    const { health, res } = controller(true, 'unverified');
    expect(await health.check(res)).toMatchObject({ status: 'degraded', files: 'unverified' });
    expect(res.status).not.toHaveBeenCalled();
  });
});
