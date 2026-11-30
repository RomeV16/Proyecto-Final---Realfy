import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { AccessLogService, type AccessEntry } from './access-log.service';

const busy = (actorId: string | null, tenantId = 't1'): AccessEntry => ({
  tenantId,
  resource: 'file',
  subjectId: 'f1',
  actor: { type: 'Staff', id: actorId, role: 'Admin' },
  action: 'Download',
  outcome: 'Denied',
  reason: 'BUSY',
  ipAddress: null,
  userAgent: null,
});

function service() {
  const create = jest.fn().mockResolvedValue({});
  const prisma = { baseClient: { sensitiveAccessLog: { create } } } as unknown as PrismaService;
  return { log: new AccessLogService(prisma), create };
}

describe('CP-3415 — un 503 FILES_BUSY no escribe una fila por pedido (B-16)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('cien 503 del mismo usuario en un minuto dejan una sola fila; los demás se cuentan en el registro de la API', async () => {
    const { log, create } = service();
    const t0 = 1_000_000;
    for (let i = 0; i < 100; i++) await log.recordBusy(busy('u1'), t0 + i * 100);
    expect(create).toHaveBeenCalledTimes(1);
    // Pasado el minuto, una fila más y una línea con los que no quedaron registrados.
    await log.recordBusy(busy('u1'), t0 + 61_000);
    expect(create).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('99'));
  });

  it('cada usuario y cada inmobiliaria tienen su propia fila; sin usuario cuenta como uno solo', async () => {
    const { log, create } = service();
    await log.recordBusy(busy('u1'), 0);
    await log.recordBusy(busy('u2'), 1);
    await log.recordBusy(busy('u1', 't2'), 2);
    await log.recordBusy(busy(null), 3);
    await log.recordBusy(busy(null), 4);
    expect(create).toHaveBeenCalledTimes(4);
  });

  it('si la base no responde, el 503 sigue sin lanzar', async () => {
    const { log, create } = service();
    create.mockRejectedValueOnce(new Error('caída'));
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await expect(log.recordBusy(busy('u1'), 0)).resolves.toBeUndefined();
  });
});
