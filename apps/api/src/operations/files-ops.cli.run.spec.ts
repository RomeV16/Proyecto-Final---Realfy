import { ConfigService } from '@nestjs/config';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { FileRecoveryService } from './file-recovery.service';
import { environment, environmentLines, filesOpsCli, runDecryptCommand, runPurgeCommand, runRewrapCommand } from './files-ops.cli';
import { FilesPurgeService, PurgeRowError } from './files-purge.service';
import { FilesRewrapService } from './files-rewrap.service';

const savedEnv = { ...process.env };

function setup(overrides: { keyState?: string; endpoint?: string | undefined } = {}) {
  const config = new Map<string, string | undefined>([
    ['S3_ENDPOINT', 'endpoint' in overrides ? overrides.endpoint : 'https://s3.example'],
    ['S3_PRIVATE_BUCKET', 'privado'],
  ]);
  const purge = jest.fn();
  const rewrap = jest.fn();
  const decrypt = jest.fn();
  const keyring = {
    verify: jest.fn().mockResolvedValue(overrides.keyState ?? 'ready'),
    activeVersion: () => 2,
    configuredVersions: () => [1, 2],
    fingerprint: () => 'abcd1234',
  };
  const prisma = { baseClient: { $queryRaw: jest.fn().mockResolvedValue([{ db: 'realfy' }]), tenant: { findMany: jest.fn().mockResolvedValue([{ id: 't1', slug: 'inmo' }]) } } };
  const tokens = new Map<unknown, unknown>([
    [ConfigService, { get: (key: string, fallback?: string) => config.get(key) ?? fallback }],
    [PrismaService, prisma],
    [KeyringService, keyring],
    [FilesPurgeService, { purge }],
    [FilesRewrapService, { rewrap }],
    [FileRecoveryService, { decrypt }],
  ]);
  const app = { get: (token: unknown) => tokens.get(token) } as never;
  const out: string[] = [];
  return { app, purge, rewrap, decrypt, keyring, write: (t: string) => out.push(t), text: () => out.join('') };
}

const purgeReport = (over = {}) => ({ dryRun: true, verificadas: 3, objetosBorrados: 5, yaBorradas: 1, recientes: 2, errores: 0, detalle: [], ...over });

beforeEach(() => {
  process.env.DATABASE_URL = 'postgresql://u:p@db.internal:5432/realfy';
  process.env.RAILWAY_ENVIRONMENT_NAME = 'piloto';
});
afterEach(() => {
  process.env = { ...savedEnv };
});

describe('CP-4901 — comandos de archivos: el ambiente y la purga', () => {
  it('el ambiente nombra la base, el host, la huella de las inmobiliarias y la clave activa, sin contraseñas', async () => {
    const { app } = setup();
    const env = await environment(app);
    expect(env).toMatchObject({ base: 'realfy', host: 'db.internal', ambiente: 'piloto', bucketPrivado: 'privado', claveActiva: 2, versionesDeClave: [1, 2], huellaActiva: 'abcd1234', listo: true, motivo: null });
    expect(env.huellaBase).toMatch(/^[0-9a-f]{12}$/);
    const text = environmentLines(env).join('\n');
    expect(text).toContain('Base: realfy en db.internal (ambiente piloto)');
    expect(text).toContain('activa V2, versiones V1, V2');
    expect(text).toContain('Ambiente listo.');
    expect(text).not.toContain(':p@');
  });

  it('sin clave lista o sin endpoint el ambiente no está listo y dice por qué', async () => {
    const noKey = await environment(setup({ keyState: 'missing' }).app);
    expect(noKey).toMatchObject({ listo: false, claveActiva: 0, versionesDeClave: [], huellaActiva: null });
    expect(environmentLines(noKey).join('\n')).toContain('Ambiente NO listo: la clave maestra no está lista (missing)');
    expect((await environment(setup({ endpoint: undefined }).app)).motivo).toBe('falta S3_ENDPOINT');
    delete process.env.DATABASE_URL;
    expect((await environment(setup().app)).host).toBe('desconocido');
  });

  it('un argumento mal formado imprime el uso y sale con 2; la ayuda sale con 0', async () => {
    const s = setup();
    expect(await runPurgeCommand(s.app, ['--nada'], s.write)).toBe(2);
    expect(s.text()).toContain('Opción desconocida');
    const h = setup();
    expect(await runPurgeCommand(h.app, ['--ayuda'], h.write)).toBe(0);
    expect(h.purge).not.toHaveBeenCalled();
  });

  it('--env-check imprime el ambiente (en JSON si se pide) y sale con 0 solo si está listo', async () => {
    const ok = setup();
    expect(await runPurgeCommand(ok.app, ['--env-check', '--json'], ok.write)).toBe(0);
    expect(JSON.parse(ok.text())).toMatchObject({ base: 'realfy', listo: true });
    const bad = setup({ keyState: 'invalid' });
    expect(await runPurgeCommand(bad.app, ['--env-check'], bad.write)).toBe(2);
    expect(bad.text()).toContain('Ambiente NO listo');
  });

  it('con el ambiente sin listo no hace nada', async () => {
    const s = setup({ keyState: 'invalid' });
    expect(await runPurgeCommand(s.app, [], s.write)).toBe(2);
    expect(s.text()).toContain('No se hizo nada');
    expect(s.purge).not.toHaveBeenCalled();
  });

  it('en seco informa y no pide confirmación ni operador', async () => {
    const s = setup();
    s.purge.mockResolvedValue(purgeReport({ detalle: [{ id: 'f1', codigo: 'SIZE_MISMATCH' }], errores: 1 }));
    expect(await runPurgeCommand(s.app, ['--tenant', 'inmo', '--batch', '10'], s.write)).toBe(1);
    expect(s.text()).toContain('en seco (no se borró nada)');
    expect(s.text()).toContain('f1 SIZE_MISMATCH');
    expect(s.purge).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true, tenantSlug: 'inmo', batch: 10 }));
  });

  it('el informe corta el detalle en 50 filas', async () => {
    const s = setup();
    s.purge.mockResolvedValue(purgeReport({ detalle: Array.from({ length: 53 }, (_, i) => ({ id: `f${i}`, codigo: 'X' })), errores: 53 }));
    await runPurgeCommand(s.app, [], s.write);
    expect(s.text()).toContain('... y 3 más');
  });

  it('borrar pide copiar la base y la huella de --env-check, un operador y la cantidad de la pasada en seco', async () => {
    const probe = setup();
    const env = await environment(probe.app);
    const base = ['--base', env.base, '--huella-base', env.huellaBase];

    const wrongBase = setup();
    expect(await runPurgeCommand(wrongBase.app, ['--confirm', '3', '--base', 'otra', '--huella-base', 'x', '--operator', 'q'], wrongBase.write)).toBe(2);
    expect(wrongBase.text()).toContain('no coinciden con la base conectada');

    const noOperator = setup();
    expect(await runPurgeCommand(noOperator.app, ['--confirm', '3', ...base], noOperator.write)).toBe(2);
    expect(noOperator.text()).toContain('--operator');

    const wrongCount = setup();
    wrongCount.purge.mockResolvedValue(purgeReport());
    expect(await runPurgeCommand(wrongCount.app, ['--confirm', '9', ...base, '--operator', 'q'], wrongCount.write)).toBe(2);
    expect(wrongCount.purge).toHaveBeenCalledTimes(1);
    expect(wrongCount.text()).toContain('--confirm no coincide');

    const ok = setup();
    ok.purge.mockResolvedValueOnce(purgeReport()).mockResolvedValueOnce(purgeReport({ dryRun: false }));
    expect(await runPurgeCommand(ok.app, ['--confirm', '3', ...base, '--operator', ' diego ', '--json'], ok.write)).toBe(0);
    expect(ok.purge).toHaveBeenLastCalledWith(expect.objectContaining({ dryRun: false, operator: 'diego' }));
    expect(JSON.parse(ok.text())).toMatchObject({ dryRun: false });
  });

  it('un error del servicio se informa solo con su código y sale con 2', async () => {
    const s = setup();
    s.purge.mockRejectedValue(new PurgeRowError('TENANT_NOT_FOUND'));
    expect(await runPurgeCommand(s.app, ['--tenant', 'x'], s.write)).toBe(2);
    expect(s.text()).toBe('TENANT_NOT_FOUND\n');
  });
});

describe('CP-4902 — comandos de archivos: nueva envoltura, descifrado y punto de entrada', () => {
  const rewrapReport = (over = {}) => ({ dryRun: false, fromVersion: 1, toVersion: 2, encontrados: 4, reenvueltos: 4, conflictos: 0, errores: 0, restantes: 0, detalle: [], ...over });

  it('rewrap: argumentos mal formados, ayuda, clave sin lista y operador faltante', async () => {
    const bad = setup();
    expect(await runRewrapCommand(bad.app, ['--from-version', '1'], bad.write)).toBe(2);
    const help = setup();
    expect(await runRewrapCommand(help.app, ['--ayuda'], help.write)).toBe(0);
    const noKey = setup({ keyState: 'missing' });
    expect(await runRewrapCommand(noKey.app, ['--from-version', '1', '--to-version', '2', '--dry-run'], noKey.write)).toBe(2);
    expect(noKey.text()).toContain('no está lista (missing)');
    const noOp = setup();
    expect(await runRewrapCommand(noOp.app, ['--from-version', '1', '--to-version', '2'], noOp.write)).toBe(2);
    expect(noOp.rewrap).not.toHaveBeenCalled();
  });

  it('rewrap: sale con 0 solo si no quedan errores ni archivos en la versión de origen; en seco siempre 0', async () => {
    const run = async (report: object, extra: string[]) => {
      const s = setup();
      s.rewrap.mockResolvedValue(report);
      const code = await runRewrapCommand(s.app, ['--from-version', '1', '--to-version', '2', '--operator', ' ana ', ...extra], s.write);
      return { code, s };
    };
    const ok = await run(rewrapReport(), []);
    expect(ok.code).toBe(0);
    expect(ok.s.rewrap).toHaveBeenCalledWith(expect.objectContaining({ fromVersion: 1, toVersion: 2, operator: 'ana', dryRun: false }));
    expect(ok.s.text()).toContain('Nueva envoltura V1 -> V2:');
    expect((await run(rewrapReport({ restantes: 2 }), [])).code).toBe(1);
    const withError = await run(rewrapReport({ errores: 1, detalle: [{ id: 'f1', codigo: 'FILE_NOT_FOUND' }] }), []);
    expect(withError.code).toBe(1);
    expect(withError.s.text()).toContain('f1 FILE_NOT_FOUND');
    expect((await run(rewrapReport({ dryRun: true, restantes: 4 }), ['--dry-run'])).code).toBe(0);
    const json = await run(rewrapReport(), ['--json']);
    expect(JSON.parse(json.s.text())).toMatchObject({ reenvueltos: 4 });
  });

  it('rewrap: un error del servicio sale con 2 y su código', async () => {
    const s = setup();
    s.rewrap.mockRejectedValue(new PurgeRowError('TARGET_NOT_ACTIVE'));
    expect(await runRewrapCommand(s.app, ['--from-version', '1', '--to-version', '3', '--operator', 'q'], s.write)).toBe(2);
    expect(s.text()).toBe('TARGET_NOT_ACTIVE\n');
  });

  it('decrypt: argumentos, ayuda y clave sin lista', async () => {
    const bad = setup();
    expect(await runDecryptCommand(bad.app, ['--file', 'a'], bad.write)).toBe(2);
    const help = setup();
    expect(await runDecryptCommand(help.app, ['--ayuda'], help.write)).toBe(0);
    const noKey = setup({ keyState: 'invalid' });
    expect(await runDecryptCommand(noKey.app, ['--file', 'a', '--out', '/x'], noKey.write)).toBe(2);
    expect(noKey.decrypt).not.toHaveBeenCalled();
  });

  it('decrypt: informa lo descifrado sin el contenido y distingue los errores de uso (2) de los de datos (1)', async () => {
    const ok = setup();
    ok.decrypt.mockResolvedValue({ fileId: 'f1', mimeType: 'application/pdf', bytes: 42 });
    expect(await runDecryptCommand(ok.app, ['--file', 'f1', '--out', '/x', '--confirm', 'f1', '--operator', 'q'], ok.write)).toBe(0);
    expect(ok.text()).toContain('Archivo f1 descifrado (42 bytes, application/pdf)');
    expect(ok.decrypt).toHaveBeenCalledWith({ fileId: 'f1', out: '/x', confirm: 'f1', operator: 'q' });
    for (const [code, exit] of [['CONFIRMATION_REQUIRED', 2], ['OUTPUT_NOT_WRITABLE', 2], ['DECRYPT_FAILED', 1], ['FILE_NOT_FOUND', 1]] as const) {
      const s = setup();
      s.decrypt.mockRejectedValue(new PurgeRowError(code));
      expect(await runDecryptCommand(s.app, ['--file', 'f1', '--out', '/x'], s.write)).toBe(exit);
      expect(s.text()).toBe(`${code}\n`);
    }
  });

  it('el punto de entrada se niega sin DATABASE_URL, sin abrir la aplicación', async () => {
    delete process.env.DATABASE_URL;
    const out: string[] = [];
    expect(await filesOpsCli('ops:rewrap', [], (t) => out.push(t))).toBe(2);
    expect(out.join('')).toContain('Falta DATABASE_URL');
  });
});
