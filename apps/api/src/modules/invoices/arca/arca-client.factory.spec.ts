import { Test } from '@nestjs/testing';
import { ArcaClientFactory } from './arca-client.factory';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CryptoService } from '../../../common/crypto/crypto.service';
import { WsaaService } from './wsaa/wsaa.service';
import { Wsfev1Client } from './wsfev1-client';
import { NotFoundException } from '@nestjs/common';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const MOCK_TA = {
  token: 'test-token',
  sign: 'test-sign',
  expirationTime: new Date(Date.now() + 10 * 60 * 60 * 1000),
};

function makeMockCert(overrides?: Partial<Record<string, unknown>>) {
  return {
    id: 'cert-1',
    tenantId: 'tenant-1',
    isActive: true,
    isProduction: false,
    certEncrypted: Buffer.from('encrypted-cert'),
    keyEncrypted: Buffer.from('encrypted-key'),
    dekWrapped: Buffer.from('wrapped-dek'),
    ...overrides,
  };
}

function makeMockIssuer(overrides?: Partial<Record<string, unknown>>) {
  return {
    id: 'issuer-1',
    tenantId: 'tenant-1',
    cuit: '20-12345678-9',
    delegationStatus: 'Active',
    isActive: true,
    ...overrides,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('ArcaClientFactory', () => {
  let factory: ArcaClientFactory;
  let prismaMock: any;
  let cryptoMock: any;
  let wsaaMock: any;
  let wsfev1Mock: any;

  const mockBinding = {
    getServerStatus: jest.fn().mockResolvedValue({ AppServer: 'OK', DbServer: 'OK', AuthServer: 'OK' }),
    getLastVoucher: jest.fn().mockResolvedValue(0),
    createVoucher: jest.fn().mockResolvedValue({ CAE: '12345678901234', CAEFchVto: '2026-12-31' }),
    getSalesPoints: jest.fn().mockResolvedValue([]),
    getVoucherTypes: jest.fn().mockResolvedValue([]),
    getDocumentTypes: jest.fn().mockResolvedValue([]),
    getAliquotTypes: jest.fn().mockResolvedValue([]),
    getConceptTypes: jest.fn().mockResolvedValue([]),
    getCondicionIvaReceptor: jest.fn().mockResolvedValue([]),
  };

  const previousProduction = process.env['ARCA_PRODUCTION_ENABLED'];
  afterEach(() => {
    if (previousProduction === undefined) delete process.env['ARCA_PRODUCTION_ENABLED'];
    else process.env['ARCA_PRODUCTION_ENABLED'] = previousProduction;
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    process.env['ARCA_PRODUCTION_ENABLED'] = '1';

    prismaMock = {
      client: {
        arcaCertificate: {
          findFirst: jest.fn().mockResolvedValue(makeMockCert()),
        },
        arcaIssuer: {
          findFirst: jest.fn().mockResolvedValue(makeMockIssuer()),
        },
        arcaCertificateAccessLog: {
          create: jest.fn().mockResolvedValue({ id: 'log-1' }),
        },
      },
    };

    cryptoMock = {
      decrypt: jest
        .fn()
        .mockResolvedValueOnce(Buffer.from('cert-pem'))
        .mockResolvedValueOnce(Buffer.from('key-pem')),
    };

    wsaaMock = {
      getTa: jest.fn().mockResolvedValue(MOCK_TA),
    };

    wsfev1Mock = {
      createBinding: jest.fn().mockReturnValue(mockBinding),
    };

    const module = await Test.createTestingModule({
      providers: [
        ArcaClientFactory,
        { provide: PrismaService, useValue: prismaMock },
        { provide: CryptoService, useValue: cryptoMock },
        { provide: WsaaService, useValue: wsaaMock },
        { provide: Wsfev1Client, useValue: wsfev1Mock },
      ],
    }).compile();

    factory = module.get(ArcaClientFactory);
  });

  it('creates a new client and writes access log', async () => {
    const client = await factory.getClient('tenant-1', 'issuer-1', 'system:test');

    expect(client.tenantId).toBe('tenant-1');
    expect(client.issuerId).toBe('issuer-1');
    expect(client.issuerCuit).toBe('20-12345678-9');
    expect(prismaMock.client.arcaCertificateAccessLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: 'tenant-1',
          certificateId: 'cert-1',
          actor: 'system:test',
        }),
      }),
    );
  });

  it('calls WsaaService.getTa for wsfe service', async () => {
    await factory.getClient('tenant-1', 'issuer-1', 'system:test');
    expect(wsaaMock.getTa).toHaveBeenCalledWith('tenant-1', 'wsfe');
  });

  it('calls Wsfev1Client.createBinding with issuer CUIT and TA', async () => {
    await factory.getClient('tenant-1', 'issuer-1', 'system:test');
    expect(wsfev1Mock.createBinding).toHaveBeenCalledWith(
      '20-12345678-9',
      MOCK_TA,
      false, // isProduction=false from cert
    );
  });

  it('returns client with ElectronicBilling binding', async () => {
    const client = await factory.getClient('tenant-1', 'issuer-1', 'system:test');

    expect(client.afip).toBeDefined();
    expect(client.afip.ElectronicBilling).toBeDefined();
    expect(typeof client.afip.ElectronicBilling.getSalesPoints).toBe('function');
  });

  it('returns cached client without re-calling WsaaService', async () => {
    await factory.getClient('tenant-1', 'issuer-1', 'system:test');
    await factory.getClient('tenant-1', 'issuer-1', 'system:test');

    // WsaaService.getTa should only be called on first creation
    expect(wsaaMock.getTa).toHaveBeenCalledTimes(1);
  });

  it('CP-3626: sin certificado vivo responde 409 ARCA_CERTIFICATE_MISSING', async () => {
    prismaMock.client.arcaCertificate.findFirst.mockResolvedValueOnce(null);

    await expect(factory.getClient('tenant-1', 'issuer-1', 'actor')).rejects.toMatchObject({
      response: { error: 'ARCA_CERTIFICATE_MISSING' },
    });
  });

  it('throws NotFoundException when issuer is not found', async () => {
    prismaMock.client.arcaIssuer.findFirst.mockResolvedValueOnce(null);

    await expect(factory.getClient('tenant-1', 'issuer-unknown', 'actor')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('re-creates client after TTL expiry', async () => {
    const first = await factory.getClient('tenant-1', 'issuer-1', 'actor');
    // Force expiry
    first.expiresAt = Date.now() - 1;

    await factory.getClient('tenant-1', 'issuer-1', 'actor');

    // WsaaService.getTa should be called on each creation
    expect(wsaaMock.getTa).toHaveBeenCalledTimes(2);
  });

  it('access log failure is non-fatal', async () => {
    prismaMock.client.arcaCertificateAccessLog.create.mockRejectedValueOnce(
      new Error('DB error'),
    );

    const client = await factory.getClient('tenant-1', 'issuer-1', 'actor');
    expect(client).toBeDefined();
  });

  it('CP-2524 (M4): con el candado de producción apagado un certificado marcado como producción no emite ni consulta', async () => {
    delete process.env['ARCA_PRODUCTION_ENABLED'];
    prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(makeMockCert({ isProduction: true }));
    await expect(factory.getClient('tenant-1', 'issuer-1', 'actor')).rejects.toMatchObject({
      status: 409,
      response: { error: 'ARCA_PRODUCTION_DISABLED' },
    });
    expect(wsfev1Mock.createBinding).not.toHaveBeenCalled();
    // Homologación no lo necesita.
    prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(makeMockCert({ isProduction: false }));
    await expect(factory.getClient('tenant-1', 'issuer-1', 'actor')).resolves.toBeDefined();
  });

  it('respects isProduction flag from certificate', async () => {
    prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(
      makeMockCert({ isProduction: true }),
    );

    await factory.getClient('tenant-1', 'issuer-1', 'actor');

    expect(wsfev1Mock.createBinding).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      true,
    );
  });

  it('CP-1969: un cliente armado contra otro ambiente o con el certificado anterior no se reutiliza', async () => {
    await factory.getClient('tenant-1', 'issuer-1', 'actor');
    expect(wsaaMock.getTa).toHaveBeenCalledTimes(1);

    // Se reemplazó el certificado: otra fecha de modificación.
    prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(makeMockCert({ updatedAt: new Date('2026-11-20T00:00:00Z') }));
    await factory.getClient('tenant-1', 'issuer-1', 'actor');
    expect(wsaaMock.getTa).toHaveBeenCalledTimes(2);

    // Se cambió el ambiente.
    prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(
      makeMockCert({ updatedAt: new Date('2026-11-21T00:00:00Z'), isProduction: true }),
    );
    await factory.getClient('tenant-1', 'issuer-1', 'actor');
    expect(wsaaMock.getTa).toHaveBeenCalledTimes(3);
    expect(wsfev1Mock.createBinding).toHaveBeenLastCalledWith(expect.any(String), expect.any(Object), true);
  });

  it('CP-2321: si el ambiente esperado no es el que corresponde ahora, no se arma ningún cliente', async () => {
    await expect(factory.getClient('tenant-1', 'issuer-1', 'actor', 'produccion')).rejects.toMatchObject({
      status: 409,
      response: { error: 'ENVIRONMENT_CHANGED' },
    });
    expect(wsfev1Mock.createBinding).not.toHaveBeenCalled();
    await expect(factory.getClient('tenant-1', 'issuer-1', 'actor', 'homologacion')).resolves.toBeDefined();
  });

  it('CP-1969: con el simulador el cliente numera desde la base y no usa el certificado', async () => {
    const previous = process.env['ARCA_MOCK'];
    process.env['ARCA_MOCK'] = '1';
    try {
      prismaMock.client.comprobante = {
        aggregate: jest.fn().mockResolvedValue({ _max: { numero: 7 } }),
        findFirst: jest.fn().mockResolvedValue(null),
      };
      const client = await factory.getClient('tenant-1', 'issuer-1', 'actor');
      expect(await client.afip.ElectronicBilling.getLastVoucher(1, 11)).toBe(7);
      expect(prismaMock.client.comprobante.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ environment: 'simulado', puntoDeVenta: 1, cbteTipo: 11 }) }),
      );
      expect(await client.afip.ElectronicBilling.getVoucher(1, 11, 9)).toBeNull();
      expect(wsaaMock.getTa).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env['ARCA_MOCK'];
      else process.env['ARCA_MOCK'] = previous;
    }
  });
});
