import { PiiBackfillService } from './pii-backfill.service';
import { PiiKeyRegistry } from './pii-key-registry';
import { PiiService } from './pii.service';

function setup(ready: boolean) {
  const prisma = { baseClient: { $queryRaw: jest.fn(), $transaction: jest.fn() } };
  const keyring = { verify: jest.fn().mockResolvedValue(ready ? 'ready' : 'key-missing') };
  const pii = { ready } as unknown as PiiService;
  const service = new PiiBackfillService(prisma as any, pii, keyring as any);
  return { service, prisma, keyring };
}

describe('PiiBackfillService (relleno del cifrado)', () => {
  it('CP-4044 — sin clave no corre, no lanza y no toca la base', async () => {
    const { service, prisma, keyring } = setup(false);
    await expect(service.runOnce('prueba')).resolves.toBeUndefined();
    await expect(service.runOnce('prueba')).resolves.toBeUndefined();
    expect(keyring.verify).toHaveBeenCalledTimes(2);
    expect(prisma.baseClient.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.baseClient.$transaction).not.toHaveBeenCalled();
  });

  it('CP-4045 — un error del relleno no tumba la API: se registra y el próximo pase corre', async () => {
    const { service, prisma } = setup(true);
    prisma.baseClient.$transaction.mockRejectedValueOnce(new Error('la base se cayó'));
    await expect(service.runOnce('prueba')).resolves.toBeUndefined();
    prisma.baseClient.$transaction.mockResolvedValue([]);
    prisma.baseClient.$queryRaw.mockResolvedValue([{ n: 0 }]);
    await expect(service.runOnce('prueba')).resolves.toBeUndefined();
    expect(prisma.baseClient.$transaction).toHaveBeenCalledTimes(4);
  });

  it('CP-4046 — el contador de la salud se reutiliza 30 segundos y es null si no se puede contar', async () => {
    const { service, prisma } = setup(true);
    prisma.baseClient.$queryRaw.mockResolvedValue([{ n: 3 }]);
    expect(await service.pendingForHealth()).toEqual({ persons: 3, bankAccounts: 3 });
    expect(await service.pendingForHealth()).toEqual({ persons: 3, bankAccounts: 3 });
    expect(prisma.baseClient.$queryRaw).toHaveBeenCalledTimes(2);
    const failing = setup(true);
    failing.prisma.baseClient.$queryRaw.mockRejectedValue(new Error('x'));
    expect(await failing.service.pendingForHealth()).toBeNull();
  });

  it('CP-4047 — el relleno automático está apagado en pruebas', async () => {
    const { service, prisma, keyring } = setup(true);
    await service.onInterval();
    service.onApplicationBootstrap();
    // El arranque lanza `runOnce` sin esperarlo y este espera la verificación antes de tocar la base: se deja pasar ese
    // trabajo para que la aserción detecte un relleno encendido de más.
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(keyring.verify).not.toHaveBeenCalled();
    expect(prisma.baseClient.$transaction).not.toHaveBeenCalled();
    expect(prisma.baseClient.$queryRaw).not.toHaveBeenCalled();
  });

  it('CP-4047 (contraprueba) — con PII_BACKFILL=on el arranque sí corre y la aserción lo ve', async () => {
    process.env.PII_BACKFILL = 'on';
    try {
      const { service, keyring } = setup(true);
      service.onApplicationBootstrap();
      await new Promise((resolve) => setImmediate(resolve));
      expect(keyring.verify).toHaveBeenCalled();
    } finally {
      delete process.env.PII_BACKFILL;
    }
  });

  it('CP-4148 — un error al contar también se recuerda 30 segundos (no vuelve a la base en cada consulta)', async () => {
    const { service, prisma } = setup(true);
    prisma.baseClient.$queryRaw.mockRejectedValue(new Error('x'));
    expect(await service.pendingForHealth()).toBeNull();
    expect(await service.pendingForHealth()).toBeNull();
    expect(prisma.baseClient.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('CP-4146 — los lotes (personas, cuentas y auditoría) toman las filas con FOR NO KEY UPDATE y no con FOR UPDATE (no frenan a las FK)', async () => {
    const { service, prisma } = setup(true);
    const sqls: string[] = [];
    const tx = {
      $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray) => {
        sqls.push(strings.join('?'));
        return [];
      }),
    };
    prisma.baseClient.$transaction.mockImplementation(async (fn: any) => fn(tx));
    prisma.baseClient.$queryRaw.mockResolvedValue([{ n: 0 }]);
    await service.run();
    const selects = sqls.filter((sql) => sql.includes('SKIP LOCKED'));
    expect(selects).toHaveLength(3);
    for (const sql of selects) {
      expect(sql).toContain('FOR NO KEY UPDATE');
      expect(sql).not.toMatch(/FOR UPDATE/);
    }
  });

  it('run sin clave falla en lugar de escribir filas sin cifrar', async () => {
    const { service } = setup(false);
    await expect(service.run()).rejects.toThrow();
  });

  it('un registro vacío no está listo', () => {
    expect(new PiiService(new PiiKeyRegistry()).ready).toBe(false);
  });
});
