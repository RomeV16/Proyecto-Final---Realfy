/**
 * Ida y vuelta de la clave privada con el cifrado REAL: se sube un certificado con `CertificateService`, se lee
 * como lo hace el servicio de tickets de ARCA (`WsaaService`) y la clave descifrada tiene que ser la original.
 * Nada del cifrado se simula: ni `CryptoService` ni libsodium.
 */
import { Test } from '@nestjs/testing';
import { randomBytes } from 'crypto';
import * as forge from 'node-forge';
import { ConfigService } from '@nestjs/config';
import { CertificateService } from './certificate.service';
import { WsaaService } from './arca/wsaa/wsaa.service';
import { ArcaClientFactory } from './arca/arca-client.factory';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';

// El servicio de tickets firma con lo que descifra: se corta ahí, antes de salir a la red, y se mira qué recibió.
const signTra = jest.fn();
jest.mock('./arca/wsaa/tra-signer', () => ({
  buildTra: jest.fn(() => '<loginTicketRequest/>'),
  signTra: (...args: unknown[]) => signTra(...args),
}));

const TENANT_ID = 'tenant-1';

function makeCertificate() {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  const attrs: forge.pki.CertificateField[] = [{ name: 'commonName', value: 'ficticio' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { certPem: forge.pki.certificateToPem(cert), keyPem: forge.pki.privateKeyToPem(keys.privateKey) };
}

/** Una tabla en memoria con la forma que usan los dos servicios. */
function memoryPrisma() {
  let stored: any = null;
  const arcaCertificate = {
    findFirst: jest.fn().mockImplementation(async () => stored),
    create: jest.fn().mockImplementation(async ({ data }: any) => {
      stored = { id: 'cert-1', createdAt: new Date(), updatedAt: new Date(), ...data };
      return stored;
    }),
    update: jest.fn().mockImplementation(async ({ data }: any) => {
      stored = { ...stored, ...data, updatedAt: new Date() };
      return stored;
    }),
  };
  return {
    client: {
      arcaCertificate,
      arcaCertificateAccessLog: { create: jest.fn().mockResolvedValue({}) },
      arcaIssuer: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    },
    seed: (row: any) => {
      stored = row;
    },
    get row() {
      return stored;
    },
  };
}

async function build() {
  const prisma = memoryPrisma();
  const config = { get: (key: string) => (key === 'ARCA_MASTER_KEY' ? randomBytes(32).toString('base64') : undefined) };
  const crypto = new CryptoService(config as unknown as ConfigService);
  const module = await Test.createTestingModule({
    providers: [
      CertificateService,
      WsaaService,
      { provide: PrismaService, useValue: prisma },
      { provide: TenantContextService, useValue: { getTenantId: () => TENANT_ID, getUserId: () => 'user-1' } },
      { provide: CryptoService, useValue: crypto },
      { provide: AuditService, useValue: { record: jest.fn().mockResolvedValue(undefined) } },
      { provide: ArcaClientFactory, useValue: { invalidate: jest.fn() } },
    ],
  }).compile();
  return { certificates: module.get(CertificateService), wsaa: module.get(WsaaService), prisma, crypto };
}

describe('CP-1950: clave privada del certificado: ida y vuelta con el cifrado real', () => {
  beforeEach(() => signTra.mockReset());

  it('la clave que lee el servicio de tickets es la que se subió, y el certificado también', async () => {
    const { certificates, wsaa } = await build();
    const pems = makeCertificate();
    await certificates.uploadCertificate(pems);

    signTra.mockImplementation(() => {
      throw new Error('stop-before-network');
    });
    await expect(wsaa.getTa(TENANT_ID, 'wsfe')).rejects.toThrow('stop-before-network');

    expect(signTra).toHaveBeenCalledTimes(1);
    const [, certPem, keyPem] = signTra.mock.calls[0];
    expect(keyPem).toBe(pems.keyPem);
    expect(certPem).toBe(pems.certPem);
  });

  it('la clave se guarda con una clave de datos distinta de la del certificado', async () => {
    const { certificates, prisma } = await build();
    await certificates.uploadCertificate(makeCertificate());
    const row = prisma.row;
    expect(row.keyDekWrapped).toBeDefined();
    expect(Buffer.from(row.keyDekWrapped).equals(Buffer.from(row.dekWrapped))).toBe(false);
    // Nada en claro en lo que se guarda.
    expect(Buffer.from(row.keyEncrypted).toString('utf8')).not.toContain('PRIVATE KEY');
    expect(Buffer.from(row.certEncrypted).toString('utf8')).not.toContain('CERTIFICATE');
  });

  it('un reemplazo también se puede leer', async () => {
    const { certificates, wsaa } = await build();
    await certificates.uploadCertificate(makeCertificate());
    const replacement = makeCertificate();
    await certificates.uploadCertificate(replacement);

    signTra.mockImplementation(() => {
      throw new Error('stop-before-network');
    });
    await expect(wsaa.getTa(TENANT_ID, 'wsfe')).rejects.toThrow('stop-before-network');
    expect(signTra.mock.calls[0][2]).toBe(replacement.keyPem);
  });

  it('CP-1951: un certificado guardado antes de tener la clave de datos propia se detecta y pide volver a subirlo', async () => {
    const { certificates, wsaa, prisma, crypto } = await build();
    // Como se guardaba antes: cada cifrado con su clave de datos, pero solo la del certificado se conservaba.
    const pems = makeCertificate();
    const certBlob = await crypto.encrypt(Buffer.from(pems.certPem));
    const keyBlob = await crypto.encrypt(Buffer.from(pems.keyPem));
    prisma.seed({
      id: 'cert-legacy',
      tenantId: TENANT_ID,
      commonName: 'ficticio',
      notBefore: new Date(Date.now() - 86_400_000),
      notAfter: new Date(Date.now() + 86_400_000 * 300),
      isProduction: false,
      isActive: true,
      certEncrypted: certBlob.ciphertext,
      keyEncrypted: keyBlob.ciphertext,
      dekWrapped: certBlob.dek_wrapped,
      keyDekWrapped: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // La pantalla lo sabe...
    expect((await certificates.getCertificateMetadata())?.keyReadable).toBe(false);
    // ...y pedir un ticket no es un 500: es un 422 que explica qué hacer, sin firmar nada.
    await expect(wsaa.getTa(TENANT_ID, 'wsfe')).rejects.toMatchObject({ status: 422, response: { error: 'CERT_KEY_UNREADABLE' } });
    expect(signTra).not.toHaveBeenCalled();
    // Y la clave que quedó guardada de verdad no se puede leer con la clave de datos del certificado.
    await expect(crypto.decrypt({ ciphertext: keyBlob.ciphertext, dek_wrapped: certBlob.dek_wrapped })).rejects.toBeDefined();

    // Volver a subirlo lo arregla.
    await certificates.uploadCertificate(pems);
    expect((await certificates.getCertificateMetadata())?.keyReadable).toBe(true);
    signTra.mockImplementation(() => {
      throw new Error('stop-before-network');
    });
    await expect(wsaa.getTa(TENANT_ID, 'wsfe')).rejects.toThrow('stop-before-network');
  });
});
