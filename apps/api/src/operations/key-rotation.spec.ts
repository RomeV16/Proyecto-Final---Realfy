import { MessageChannel } from '@realfy/shared';
import { sealField } from '../common/pii/field-cipher';
import { fieldRef } from '../common/pii/pii-columns';
import { sealAudit, type Json } from '../common/pii/audit-seal';
import { piiKeyRegistry } from '../common/pii/pii-key-registry';
import { PiiService } from '../common/pii/pii.service';
import { testKeyring, testRegistry } from '../common/pii/pii.testing';
import { OPT_OUT_HASH_PATTERN, consentAddressForms, optOutAddressHash } from '../common/messaging/opt-out-key';
import { RotationError, rotationErrorCode } from './key-rotation.errors';
import { ROTATE_KEY_USAGE, formatRotation, parseRotateKeyArgs, pendingTotal, staleIndexes } from './key-rotation.cli';
import { KeyRotationService, type RotationReport } from './key-rotation.service';

const TENANT = 't-1';

describe('CP-4808 — rotar-clave-de-datos: argumentos', () => {
  it('exige la versión de destino salvo con la ayuda o --env-check', () => {
    expect(() => parseRotateKeyArgs([])).toThrow('Falta --a');
    expect(parseRotateKeyArgs(['--ayuda']).help).toBe(true);
    expect(parseRotateKeyArgs(['--env-check']).envCheck).toBe(true);
  });

  it('por defecto no escribe: --aplicar es explícito y no se combina con --verificar', () => {
    expect(parseRotateKeyArgs(['--a', '2'])).toMatchObject({ to: 2, apply: false, verify: false });
    expect(parseRotateKeyArgs(['--a', '2', '--aplicar', '--base', 'railway', '--huella-base', 'abc', '--operator', 'diego', '--lote', '50'])).toMatchObject({
      apply: true, base: 'railway', huellaBase: 'abc', operator: 'diego', batch: 50,
    });
    expect(() => parseRotateKeyArgs(['--a', '2', '--aplicar', '--verificar'])).toThrow('no se combinan');
  });

  it('rechaza lo desconocido y los valores inválidos', () => {
    expect(() => parseRotateKeyArgs(['--a', 'dos'])).toThrow('--a');
    expect(() => parseRotateKeyArgs(['--a', '0'])).toThrow('--a');
    expect(() => parseRotateKeyArgs(['--a', '2', '--lote', '1001'])).toThrow('--lote');
    expect(() => parseRotateKeyArgs(['--a', '2', '--nada'])).toThrow('Opción desconocida');
    expect(() => parseRotateKeyArgs(['--a', '2', '--a', '3'])).toThrow('más de una vez');
  });

  it('la ayuda nombra los pasos de seguridad', () => {
    for (const word of ['--aplicar', '--huella-base', '--operator', '--verificar', 'DATA_MASTER_KEY_V']) expect(ROTATE_KEY_USAGE).toContain(word);
  });
});

describe('CP-4809 — rotar-clave-de-datos: informe', () => {
  const pending = { personas: 2, cuentas: 1, auditoria: 3, inmobiliarias: 1, bajas: 0, archivos: 4 };
  const report = (over: Partial<RotationReport> = {}): RotationReport => ({
    dryRun: false, toVersion: 2, testigo: true, encontrado: pending,
    rotado: pending, bajasSinDireccion: 0, bajasMalformadas: 0, indicesCorregidos: 0, errores: [], restante: { personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 0, archivos: 0 }, versionesEnUso: [2], ...over,
  });

  it('cuenta lo pendiente de todas las clases', () => {
    expect(pendingTotal(pending)).toBe(11);
    expect(pendingTotal(report().restante)).toBe(0);
  });

  it('informa cantidades, errores sin valores y las versiones que siguen en uso', () => {
    const text = formatRotation(report({ errores: [{ tabla: 'persons', id: 'p-1', campo: 'cifrado' }], bajasSinDireccion: 2, versionesEnUso: [1, 2] }));
    expect(text).toContain('Rotación a la versión 2.');
    expect(text).toContain('Testigo de la versión 2: sellado');
    expect(text).toContain('personas 2, cuentas 1, auditoría 3, inmobiliarias 1, bajas 0, archivos 4');
    expect(text).toContain('persons p-1 cifrado');
    expect(text).toContain('sin dirección conocida');
    expect(text).toContain('versiones en uso: V1, V2');
  });

  it('en seco lo dice', () => {
    expect(formatRotation(report({ dryRun: true }))).toContain('en seco, no se escribió nada');
  });
});

describe('CP-4810 — rotación de campos y de la auditoría sellada', () => {
  const keys = testRegistry(1, 2);
  const pii = new PiiService(keys);

  it('un campo sellado con la versión 1 se vuelve a sellar con la 2, abre igual y sigue atado a su fila', () => {
    const v1 = sealField(keys, fieldRef('cuit', TENANT, 'p-1'), '20-12345678-6', { version: 1 });
    expect(pii.versionOf(v1)).toBe(1);
    const v2 = pii.reseal('cuit', TENANT, 'p-1', v1, 2);
    expect(pii.versionOf(v2)).toBe(2);
    expect(Buffer.compare(Buffer.from(v1), Buffer.from(v2))).not.toBe(0);
    expect(pii.open('cuit', TENANT, 'p-1', v2)).toBe('20-12345678-6');
    expect(() => pii.open('cuit', TENANT, 'p-2', v2)).toThrow();
  });

  it('no vuelve a sellar un campo que no abre', () => {
    const v1 = Buffer.from(sealField(keys, fieldRef('dni', TENANT, 'p-1'), '30111222', { version: 1 }));
    v1[v1.length - 1] ^= 1;
    expect(() => pii.reseal('dni', TENANT, 'p-1', v1, 2)).toThrow();
  });

  it('el valor sellado de la auditoría pasa a la versión 2 con el mismo contenido; uno ilegible no se toca', () => {
    const changes = { before: { cuit: '20-12345678-6', firstName: 'Ana' }, after: { cuit: '27-22333444-5', bankAccounts: [{ cbu: '0170099220000067797370' }] } } as Json;
    const sealed = sealAudit(keys, TENANT, 'a-1', changes, { entityType: 'Person', version: 1 });
    const next = pii.resealAudit(TENANT, 'a-1', 'Person', sealed, 2);
    expect(next).not.toBeNull();
    expect(JSON.stringify(next)).not.toContain('27-22333444-5');
    expect(JSON.stringify(next)).not.toBe(JSON.stringify(sealed));
    // Abre con la 2 y da lo mismo que lo original.
    const opened = pii.openAuditChanges(TENANT, 'a-1', next);
    expect(opened).toEqual(pii.openAuditChanges(TENANT, 'a-1', sealed));
    // Atado a su registro: con otro id no abre y no se vuelve a sellar.
    expect(pii.resealAudit(TENANT, 'a-otro', 'Person', sealed, 2)).toBeNull();
    // Un texto en claro bajo una clave sensible en una fila sellada tampoco se acepta.
    expect(pii.resealAudit(TENANT, 'a-2', 'Person', { after: { cuit: '20123456786' } }, 2)).toBeNull();
  });
});

describe('CP-4811 — bajas de comunicaciones durante la rotación', () => {
  beforeEach(() => piiKeyRegistry.load(testKeyring(1, 2)));
  afterEach(() => piiKeyRegistry.clear());

  it('la consulta prueba el HMAC de cada versión configurada, además de la de la inmobiliaria', async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValue([{ v: 2 }]) };
    const forms = await consentAddressForms(db, TENANT, MessageChannel.Email, 'Ana@Test.com');
    const v1 = optOutAddressHash(TENANT, 1, MessageChannel.Email, 'ana@test.com');
    const v2 = optOutAddressHash(TENANT, 2, MessageChannel.Email, 'ana@test.com');
    expect(v1).toMatch(/^hmac:1:[0-9a-f]{32}$/);
    expect(v2).toMatch(/^hmac:2:[0-9a-f]{32}$/);
    expect(forms).toEqual(expect.arrayContaining([v1, v2]));
    expect(piiKeyRegistry.versions().sort()).toEqual([1, 2]);
  });
});

describe('CP-4812 — KeyRotationService', () => {
  const zeros = [{ n: 0 }];
  const setup = (active: number, ready = true) => {
    const prisma = { baseClient: { $queryRaw: jest.fn().mockResolvedValue(zeros), $transaction: jest.fn() } };
    const pii = { ready } as unknown as PiiService;
    const keyring = { activeVersion: () => active };
    const files = { versionCounts: jest.fn().mockResolvedValue([{ version: 1, archivos: 2 }]), rewrap: jest.fn() };
    const service = new KeyRotationService(prisma as never, pii, keyring as never, files as never, {} as never);
    return { service, prisma, files };
  };

  it('solo rota hacia la versión activa', async () => {
    const { service, prisma } = setup(2);
    await expect(service.rotate({ toVersion: 3, dryRun: true })).rejects.toMatchObject({ code: 'TARGET_NOT_ACTIVE' });
    await expect(service.rotate({ toVersion: 3, dryRun: true })).rejects.toBeInstanceOf(RotationError);
    expect(prisma.baseClient.$transaction).not.toHaveBeenCalled();
  });

  it('sin clave cargada no rota', async () => {
    const { service } = setup(2, false);
    await expect(service.rotate({ toVersion: 2, dryRun: true })).rejects.toMatchObject({ code: 'KEY_NOT_READY' });
  });

  it('en seco cuenta lo pendiente de cada clase y no escribe ni vuelve a envolver nada', async () => {
    const { service, prisma, files } = setup(2);
    const report = await service.rotate({ toVersion: 2, dryRun: true });
    expect(report.dryRun).toBe(true);
    expect(report.encontrado).toEqual({ personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 0, archivos: 2 });
    expect(report.rotado).toEqual({ personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 0, archivos: 0 });
    expect(prisma.baseClient.$transaction).not.toHaveBeenCalled();
    expect(files.rewrap).not.toHaveBeenCalled();
  });
});

describe('CP-4818 — rotar-clave-de-datos: custodia, formato de las bajas y códigos de error', () => {
  const none = { personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 0, archivos: 0 };
  const baseReport: RotationReport = {
    dryRun: false, toVersion: 2, testigo: true, encontrado: none, rotado: none, bajasSinDireccion: 0, bajasMalformadas: 0,
    indicesCorregidos: 0, errores: [], restante: none, versionesEnUso: [2],
  };

  it('la huella de la clave nueva es una opción y la ayuda la nombra', () => {
    expect(parseRotateKeyArgs(['--a', '2', '--huella-clave', 'abc123']).huellaClave).toBe('abc123');
    expect(parseRotateKeyArgs(['--a', '2']).huellaClave).toBeNull();
    expect(ROTATE_KEY_USAGE).toContain('--huella-clave');
  });

  it('el informe nombra las filas de bajas mal formadas y las fichas corregidas, y la verificación cuenta los índices', () => {
    const text = formatRotation({ ...baseReport, bajasMalformadas: 2, indicesCorregidos: 1 });
    expect(text).toContain('formato inválido');
    expect(text).toContain('que se corrigieron: 1');
    expect(staleIndexes([{ field: 'cuitBidx' }, { field: 'dniBidx' }, { field: 'cuit' }])).toBe(2);
  });

  it('el patrón de las bajas pide el formato completo', () => {
    const pattern = new RegExp(OPT_OUT_HASH_PATTERN);
    expect(pattern.test(`hmac:2:${'a'.repeat(32)}`)).toBe(true);
    for (const bad of ['hmac:9:a@b.co', 'hmac:7:', `hmac:123456:${'a'.repeat(32)}`, `hmac:2:${'A'.repeat(32)}`, `x hmac:2:${'a'.repeat(32)}`]) {
      expect(pattern.test(bad)).toBe(false);
    }
  });

  it('el código de un error no lleva su mensaje', () => {
    expect(rotationErrorCode(new RotationError('TARGET_NOT_ACTIVE'))).toBe('TARGET_NOT_ACTIVE');
    expect(rotationErrorCode(Object.assign(new Error('dirección ana@x.co'), { code: 'STORED_HASH_MISMATCH' }))).toBe('STORED_HASH_MISMATCH');
    expect(rotationErrorCode(new TypeError('ana@x.co'))).toBe('TypeError');
    expect(rotationErrorCode('texto')).toBe('string');
  });
});
