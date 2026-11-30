import { Test } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as forge from 'node-forge';
import { CertificateService } from './certificate.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { ArcaClientFactory } from './arca/arca-client.factory';
import { WsaaService } from './arca/wsaa/wsaa.service';

const TENANT_ID = 'tenant-1';

function makeCertificate(options: { cuit?: string; expired?: boolean; future?: boolean; keys?: forge.pki.rsa.KeyPair } = {}) {
  const keys = options.keys ?? forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  const day = 86_400_000;
  const now = Date.now();
  cert.validity.notBefore = new Date(options.future ? now + 5 * day : now - 400 * day);
  cert.validity.notAfter = new Date(options.expired ? now - day : now + 365 * day);
  const attrs: forge.pki.CertificateField[] = [{ name: 'commonName', value: 'prueba' }];
  if (options.cuit) attrs.push({ name: 'serialNumber', value: `CUIT ${options.cuit}` });
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { certPem: forge.pki.certificateToPem(cert), keyPem: forge.pki.privateKeyToPem(keys.privateKey), keys };
}

/** El certificado que tiene guardado la inmobiliaria: su CUIT es el del emisor propio de estas pruebas. */
const STORED_PEM = makeCertificate({ cuit: '30000000031' }).certPem;

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cert-1',
    tenantId: TENANT_ID,
    commonName: 'prueba',
    notBefore: new Date('2026-01-01'),
    notAfter: new Date('2027-01-01'),
    isProduction: false,
    isActive: true,
    keyDekWrapped: Buffer.from('k'),
    certEncrypted: Buffer.from('c'),
    dekWrapped: Buffer.from('d'),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

async function build(existing: any = null, ownIssuer: any = null) {
  const arcaCertificate = {
    findFirst: jest.fn().mockResolvedValue(existing),
    create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(row({ ...data }))),
    update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(row({ ...existing, ...data }))),
  };
  const log = { create: jest.fn().mockResolvedValue({}) };
  const prisma = {
    client: {
      arcaCertificate,
      emissionAttempt: { count: jest.fn().mockResolvedValue(0) },
      arcaCertificateAccessLog: log,
      arcaIssuer: {
        findFirst: jest.fn().mockResolvedValue(ownIssuer),
        findMany: jest.fn().mockResolvedValue(ownIssuer ? [ownIssuer] : []),
        count: jest.fn().mockResolvedValue(0),
      },
    },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const clientFactory = { invalidate: jest.fn() };
  const wsaa = { invalidateAll: jest.fn() };
  const module = await Test.createTestingModule({
    providers: [
      CertificateService,
      { provide: PrismaService, useValue: prisma },
      { provide: TenantContextService, useValue: { getTenantId: () => TENANT_ID, getUserId: () => 'user-9' } },
      { provide: CryptoService, useValue: { encrypt: jest.fn().mockResolvedValue({ ciphertext: Buffer.from('c'), dek_wrapped: Buffer.from('d') }), decrypt: jest.fn().mockResolvedValue(Buffer.from(STORED_PEM)) } },
      { provide: AuditService, useValue: audit },
      { provide: ArcaClientFactory, useValue: clientFactory },
      { provide: WsaaService, useValue: wsaa },
    ],
  }).compile();
  return { service: module.get(CertificateService), arcaCertificate, log, audit, clientFactory, wsaa, prisma };
}

// Producción solo se habilita con ARCA_PRODUCTION_ENABLED=1 en el servidor.
const previousEnabled = process.env['ARCA_PRODUCTION_ENABLED'];
beforeEach(() => {
  process.env['ARCA_PRODUCTION_ENABLED'] = '1';
});
afterAll(() => {
  if (previousEnabled === undefined) delete process.env['ARCA_PRODUCTION_ENABLED'];
  else process.env['ARCA_PRODUCTION_ENABLED'] = previousEnabled;
});

describe('CP-1929: CertificateService: validación al subir o reemplazar', () => {
  const upload = (service: CertificateService, pems: { certPem: string; keyPem: string }, isProduction?: boolean) =>
    service.uploadCertificate({ ...pems, isProduction });

  it('rechaza una clave que no es la del certificado', async () => {
    const { service, arcaCertificate } = await build();
    const a = makeCertificate();
    const b = makeCertificate();
    await expect(upload(service, { certPem: a.certPem, keyPem: b.keyPem })).rejects.toMatchObject({
      response: { error: 'KEY_CERTIFICATE_MISMATCH' },
    });
    expect(arcaCertificate.create).not.toHaveBeenCalled();
  });

  it('rechaza un certificado vencido o que todavía no rige', async () => {
    const { service } = await build();
    await expect(upload(service, makeCertificate({ expired: true }))).rejects.toMatchObject({ response: { error: 'CERTIFICATE_EXPIRED' } });
    await expect(upload(service, makeCertificate({ future: true }))).rejects.toMatchObject({ response: { error: 'CERTIFICATE_NOT_YET_VALID' } });
  });

  it('compara el CUIT del certificado con el del emisor propio, con o sin guiones', async () => {
    const mismatch = await build(null, { cuit: '30-00000005-8' });
    await expect(upload(mismatch.service, makeCertificate({ cuit: '30000000031' }))).rejects.toMatchObject({
      response: { error: 'CERTIFICATE_CUIT_MISMATCH' },
    });
    const match = await build(null, { cuit: '30-00000003-1' });
    await expect(upload(match.service, makeCertificate({ cuit: '30000000031' }))).resolves.toMatchObject({ commonName: 'prueba' });
  });

  it('un certificado sin CUIT en el titular o sin emisor propio no se compara', async () => {
    const withoutCuit = await build(null, { cuit: '30-00000005-8' });
    await expect(upload(withoutCuit.service, makeCertificate())).resolves.toBeDefined();
    const withoutIssuer = await build(null, null);
    await expect(upload(withoutIssuer.service, makeCertificate({ cuit: '30000000031' }))).resolves.toBeDefined();
  });

  it('el reemplazo usa la misma fila, descarta el cliente y el ticket anteriores y deja el registro y la auditoría', async () => {
    const existing = row({ commonName: 'anterior', isProduction: true });
    const { service, arcaCertificate, clientFactory, wsaa, log, audit } = await build(existing, { cuit: '30-00000003-1' });
    await upload(service, makeCertificate({ cuit: '30000000031' }), true);

    expect(arcaCertificate.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'cert-1' } }));
    expect(arcaCertificate.create).not.toHaveBeenCalled();
    expect(clientFactory.invalidate).toHaveBeenCalledWith(TENANT_ID);
    expect(wsaa.invalidateAll).toHaveBeenCalledWith(TENANT_ID);
    expect(log.create).toHaveBeenCalledWith({ data: { tenantId: TENANT_ID, certificateId: 'cert-1', actor: 'user:user-9', reason: 'certificate:replaced' } });
    const [, record] = audit.record.mock.calls[0];
    expect(record).toMatchObject({
      action: 'UPDATE',
      entity: 'ArcaCertificate',
      before: { commonName: 'anterior', isProduction: true },
      metadata: { operation: 'certificate-replace' },
    });
    // nada del certificado ni de la clave llega a la auditoría
    expect(JSON.stringify(record)).not.toMatch(/PRIVATE KEY|BEGIN CERTIFICATE/);
  });

  it('CP-1952: reemplazar sin decir el ambiente conserva el del certificado anterior', async () => {
    const production = await build(row({ isProduction: true }), { cuit: '30-00000003-1' });
    await upload(production.service, makeCertificate({ cuit: '30000000031' }));
    expect(production.arcaCertificate.update.mock.calls[0][0].data.isProduction).toBe(true);

    const homologation = await build(row({ isProduction: false }));
    await upload(homologation.service, makeCertificate());
    expect(homologation.arcaCertificate.update.mock.calls[0][0].data.isProduction).toBe(false);

    const first = await build(null);
    await upload(first.service, makeCertificate());
    expect(first.arcaCertificate.create.mock.calls[0][0].data.isProduction).toBe(false);
  });

  it('CP-1952: pedir otro ambiente al reemplazar es explícito', async () => {
    const { service, arcaCertificate } = await build(row({ isProduction: true }));
    await upload(service, makeCertificate(), false);
    expect(arcaCertificate.update.mock.calls[0][0].data.isProduction).toBe(false);
  });

  it('CP-1952: un certificado de producción lleva el CUIT y es el de un emisor activo', async () => {
    const noCuit = await build(null, { cuit: '30-00000003-1' });
    await expect(upload(noCuit.service, makeCertificate(), true)).rejects.toMatchObject({
      response: { error: 'CERTIFICATE_CUIT_REQUIRED' },
    });
    const noIssuers = await build(null, null);
    await expect(upload(noIssuers.service, makeCertificate({ cuit: '30000000031' }), true)).rejects.toMatchObject({
      response: { error: 'CERTIFICATE_CUIT_MISMATCH' },
    });
    const ok = await build(null, { cuit: '30-00000003-1' });
    await expect(upload(ok.service, makeCertificate({ cuit: '30000000031' }), true)).resolves.toMatchObject({ isProduction: true });
    expect(ok.arcaCertificate.create).toHaveBeenCalledTimes(1);
    expect(noCuit.arcaCertificate.create).not.toHaveBeenCalled();
  });

  it('CP-1950: guarda la clave de datos de la clave privada en su propia columna', async () => {
    const { service, arcaCertificate } = await build(null);
    await upload(service, makeCertificate());
    const data = arcaCertificate.create.mock.calls[0][0].data;
    expect(Buffer.from(data.keyDekWrapped).toString()).toBe('d');
    expect(data.keyEncrypted).toBeDefined();
  });

  it('la primera subida queda como alta', async () => {
    const { service, log, audit } = await build(null);
    await upload(service, makeCertificate());
    expect(log.create).toHaveBeenCalledWith({ data: expect.objectContaining({ reason: 'certificate:uploaded' }) });
    expect(audit.record.mock.calls[0][1]).toMatchObject({ action: 'CREATE', metadata: { operation: 'certificate-upload' } });
  });

  it('un fallo al escribir el registro de accesos no impide guardar el certificado', async () => {
    const { service, log } = await build(null);
    log.create.mockRejectedValue(new Error('sin conexión'));
    await expect(upload(service, makeCertificate())).resolves.toBeDefined();
  });
});

describe('CP-1926: CertificateService: ambiente', () => {
  it('cambiar de ambiente actualiza el certificado, descarta el acceso en caché y lo audita', async () => {
    const { service, arcaCertificate, clientFactory, wsaa, log, audit } = await build(row(), { cuit: '30-00000003-1' });
    const result = await service.setEnvironment(true);

    expect(arcaCertificate.update).toHaveBeenCalledWith({ where: { id: 'cert-1' }, data: { isProduction: true } });
    expect(result.isProduction).toBe(true);
    expect(clientFactory.invalidate).toHaveBeenCalledWith(TENANT_ID);
    expect(wsaa.invalidateAll).toHaveBeenCalledWith(TENANT_ID);
    expect(log.create).toHaveBeenCalledWith({ data: expect.objectContaining({ reason: 'certificate:environment:production', actor: 'user:user-9' }) });
    expect(audit.record.mock.calls[0][1]).toMatchObject({ before: { isProduction: false }, after: { isProduction: true }, metadata: { operation: 'certificate-environment' } });
  });

  it('CP-1951: no pasa a producción con una clave privada que no se puede leer', async () => {
    const { service, arcaCertificate } = await build(row({ keyDekWrapped: null }));
    await expect(service.setEnvironment(true)).rejects.toMatchObject({ response: { error: 'CERT_KEY_UNREADABLE' } });
    expect(arcaCertificate.update).not.toHaveBeenCalled();
  });

  it('CP-1951: la metadata dice si la clave se puede leer para que la pantalla pida volver a subir el certificado', async () => {
    const readable = await build(row());
    expect((await readable.service.getCertificateMetadata())?.keyReadable).toBe(true);
    const legacy = await build(row({ keyDekWrapped: null }));
    expect((await legacy.service.getCertificateMetadata())?.keyReadable).toBe(false);
  });

  it('pedir el ambiente que ya tiene no escribe nada', async () => {
    const { service, arcaCertificate, audit, clientFactory } = await build(row({ isProduction: true }));
    const result = await service.setEnvironment(true);
    expect(result.isProduction).toBe(true);
    expect(arcaCertificate.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(clientFactory.invalidate).not.toHaveBeenCalled();
  });

  it('sin certificado no hay ambiente que cambiar', async () => {
    const { service } = await build(null);
    await expect(service.setEnvironment(true)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('informa si es simulado según ARCA_MOCK, sin nada del certificado', async () => {
    const previous = process.env['ARCA_MOCK'];
    try {
      const { service, arcaCertificate } = await build(null);
      process.env['ARCA_MOCK'] = '1';
      expect(service.simulated()).toBe(true);
      await expect(service.getEnvironment()).resolves.toEqual({ simulated: true, hasCertificate: false, isProduction: null, keyReadable: null });

      process.env['ARCA_MOCK'] = '0';
      arcaCertificate.findFirst.mockResolvedValue({ isProduction: true, keyDekWrapped: Buffer.from('dek') });
      await expect(service.getEnvironment()).resolves.toEqual({ simulated: false, hasCertificate: true, isProduction: true, keyReadable: true });
      expect(arcaCertificate.findFirst).toHaveBeenLastCalledWith({ where: { tenantId: TENANT_ID }, select: { isProduction: true, keyDekWrapped: true } });

      // CP-2897: un certificado cargado antes de que la clave tuviera su propia clave de datos se informa como ilegible (sin datos).
      arcaCertificate.findFirst.mockResolvedValue({ isProduction: false, keyDekWrapped: null });
      await expect(service.getEnvironment()).resolves.toEqual({ simulated: false, hasCertificate: true, isProduction: false, keyReadable: false });
    } finally {
      if (previous === undefined) delete process.env['ARCA_MOCK'];
      else process.env['ARCA_MOCK'] = previous;
    }
  });

  it('sin usuario en el contexto el actor es el sistema', async () => {
    const { service, log } = await build(row(), { cuit: '30-00000003-1' });
    (service as any).tenantContext.getUserId = () => undefined;
    await service.setEnvironment(true);
    expect(log.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actor: 'system' }) });
  });

  it('una clave PEM no válida es un 400 antes de tocar nada', async () => {
    const { service, arcaCertificate } = await build();
    const { certPem } = makeCertificate();
    await expect(service.uploadCertificate({ certPem, keyPem: 'no', isProduction: false })).rejects.toBeInstanceOf(BadRequestException);
    expect(arcaCertificate.create).not.toHaveBeenCalled();
  });
});

describe('CP-2320: candado de producción y emisiones sin resolver', () => {
  const previousEnabled = process.env['ARCA_PRODUCTION_ENABLED'];
  afterEach(() => {
    if (previousEnabled === undefined) delete process.env['ARCA_PRODUCTION_ENABLED'];
    else process.env['ARCA_PRODUCTION_ENABLED'] = previousEnabled;
  });

  it('sin ARCA_PRODUCTION_ENABLED=1 ningún certificado queda en producción: ni al subir, ni al reemplazar, ni al cambiar', async () => {
    delete process.env['ARCA_PRODUCTION_ENABLED'];
    const upload = await build(null, { cuit: '30-00000003-1' });
    await expect(upload.service.uploadCertificate({ ...makeCertificate({ cuit: '30000000031' }), isProduction: true })).rejects.toMatchObject({
      status: 409,
      response: { error: 'ARCA_PRODUCTION_DISABLED' },
    });
    expect(upload.arcaCertificate.create).not.toHaveBeenCalled();

    // Reemplazar un certificado que ya está en producción también lo deja en producción.
    const replace = await build(row({ isProduction: true }), { cuit: '30-00000003-1' });
    await expect(replace.service.uploadCertificate(makeCertificate({ cuit: '30000000031' }))).rejects.toMatchObject({
      response: { error: 'ARCA_PRODUCTION_DISABLED' },
    });

    const change = await build(row(), { cuit: '30-00000003-1' });
    await expect(change.service.setEnvironment(true)).rejects.toMatchObject({ response: { error: 'ARCA_PRODUCTION_DISABLED' } });
    expect(change.arcaCertificate.update).not.toHaveBeenCalled();
    // Volver a homologación siempre se puede.
    const back = await build(row({ isProduction: true }));
    await expect(back.service.setEnvironment(false)).resolves.toMatchObject({ isProduction: false });
  });

  it('con el candado abierto, pasar a producción aplica los mismos controles de CUIT que la subida', async () => {
    process.env['ARCA_PRODUCTION_ENABLED'] = '1';
    // El certificado guardado es del 30-00000003-1 y ese emisor no está dado de alta.
    const mismatch = await build(row(), { cuit: '30-00000005-8' });
    await expect(mismatch.service.setEnvironment(true)).rejects.toMatchObject({ response: { error: 'CERTIFICATE_CUIT_MISMATCH' } });
    expect(mismatch.arcaCertificate.update).not.toHaveBeenCalled();
    const none = await build(row(), null);
    await expect(none.service.setEnvironment(true)).rejects.toMatchObject({ response: { error: 'CERTIFICATE_CUIT_MISMATCH' } });
    const ok = await build(row(), { cuit: '30-00000003-1' });
    await expect(ok.service.setEnvironment(true)).resolves.toMatchObject({ isProduction: true });
  });

  it('cambiar de ambiente, reemplazar en otro ambiente o quitar el certificado se rechaza con emisiones sin resolver', async () => {
    process.env['ARCA_PRODUCTION_ENABLED'] = '1';
    const withPending = async (existing: any) => {
      const built = await build(existing, { cuit: '30-00000003-1' });
      built.prisma.client.emissionAttempt.count.mockResolvedValue(2);
      return built;
    };
    const change = await withPending(row());
    await expect(change.service.setEnvironment(true)).rejects.toMatchObject({ status: 409, response: { error: 'UNRESOLVED_ATTEMPTS', count: 2 } });
    expect(change.arcaCertificate.update).not.toHaveBeenCalled();

    const replace = await withPending(row({ isProduction: false }));
    await expect(
      replace.service.uploadCertificate({ ...makeCertificate({ cuit: '30000000031' }), isProduction: true }),
    ).rejects.toMatchObject({ response: { error: 'UNRESOLVED_ATTEMPTS' } });

    const remove = await withPending(row());
    await expect(remove.service.deleteCertificate(true)).rejects.toMatchObject({ response: { error: 'UNRESOLVED_ATTEMPTS' } });
  });

  it('CP-2522 (M1): la guarda cuenta solo los intentos del ambiente que se abandona (nunca los simulados)', async () => {
    process.env['ARCA_PRODUCTION_ENABLED'] = '1';
    const toProduction = await build(row({ isProduction: false }), { cuit: '30-00000003-1' });
    await toProduction.service.setEnvironment(true);
    expect(toProduction.prisma.client.emissionAttempt.count).toHaveBeenCalledWith({
      where: { tenantId: expect.any(String), environment: 'homologacion', status: { in: ['EnCurso', 'SinGuardar'] } },
    });
    const toHomologation = await build(row({ isProduction: true }));
    await toHomologation.service.setEnvironment(false);
    expect(toHomologation.prisma.client.emissionAttempt.count).toHaveBeenCalledWith({
      where: { tenantId: expect.any(String), environment: 'produccion', status: { in: ['EnCurso', 'SinGuardar'] } },
    });
    const removal = await build(row({ isProduction: false }));
    await removal.service.deleteCertificate(true).catch(() => undefined); // lo que sigue a la guarda no es lo que se prueba
    const [{ where }] = removal.prisma.client.emissionAttempt.count.mock.calls[0];
    expect(where.environment).toBe('homologacion');
    expect(where.environment).not.toBe('simulado');
  });

  it('reemplazar en el mismo ambiente sí se puede con emisiones sin resolver', async () => {
    const built = await build(row(), null);
    built.prisma.client.emissionAttempt.count.mockResolvedValue(2);
    await expect(built.service.uploadCertificate(makeCertificate())).resolves.toBeDefined();
  });
});
