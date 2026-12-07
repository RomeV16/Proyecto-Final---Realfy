/**
 * wsaa.service.spec.ts — Unit tests for WsaaService.
 *
 * Tests:
 * - happy path: builds TRA, signs, posts to WSAA, parses TA
 * - single-flight: concurrent getTa calls share one HTTP request
 * - cache: second call returns cached TA without re-calling WSAA
 * - expiry refresh: expired TA triggers a new WSAA call
 * - homo vs prod endpoint selection based on isProduction
 * - auth failure: ARCA_CERTIFICATE_MISSING (409) when cert missing
 */

import { Test } from '@nestjs/testing';
import { WsaaService, describeSoapFault } from './wsaa.service';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { CryptoService } from '../../../../common/crypto/crypto.service';

// ─── Mock node-forge ──────────────────────────────────────────────────────────

jest.mock('node-forge', () => ({
  pki: {
    certificateFromPem: jest.fn().mockReturnValue({ subject: { getField: () => null } }),
    privateKeyFromPem: jest.fn().mockReturnValue({}),
    oids: {
      contentType: '1.2.840.113549.1.9.3',
      data: '1.2.840.113549.1.7.1',
      messageDigest: '1.2.840.113549.1.9.4',
      signingTime: '1.2.840.113549.1.9.5',
      sha256: '2.16.840.1.101.3.4.2.1',
    },
  },
  pkcs7: {
    createSignedData: jest.fn().mockReturnValue({
      content: null,
      addCertificate: jest.fn(),
      addSigner: jest.fn(),
      sign: jest.fn(),
      toAsn1: jest.fn().mockReturnValue({}),
    }),
  },
  util: {
    createBuffer: jest.fn().mockReturnValue({}),
    encode64: jest.fn().mockReturnValue('MOCK_BASE64_CMS'),
    decode64: jest.fn().mockReturnValue(''),
  },
  asn1: {
    toDer: jest.fn().mockReturnValue({ getBytes: jest.fn().mockReturnValue('DER_BYTES') }),
    fromDer: jest.fn().mockReturnValue({ type: 0x30 }),
  },
  md: {
    sha256: { create: jest.fn().mockReturnValue({}) },
  },
}));

// ─── WSAA SOAP response fixture ───────────────────────────────────────────────

// AFIP hands out tickets valid for 12h. The fixture expiry has to be relative to
// now, otherwise the cache-hit assertions start failing once the wall clock
// passes a hardcoded date.
const TA_EXPIRATION = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();

const VALID_TA_XML = `
  <token>MOCK_TOKEN_VALUE</token>
  <sign>MOCK_SIGN_VALUE</sign>
  <expirationTime>${TA_EXPIRATION}</expirationTime>
`;

const VALID_SOAP_RESPONSE = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>
    <loginCmsResponse>
      <loginCmsReturn>&lt;loginTicketResponse&gt;
        &lt;credentials&gt;
          &lt;token&gt;MOCK_TOKEN_VALUE&lt;/token&gt;
          &lt;sign&gt;MOCK_SIGN_VALUE&lt;/sign&gt;
        &lt;/credentials&gt;
        &lt;header&gt;
          &lt;expirationTime&gt;${TA_EXPIRATION}&lt;/expirationTime&gt;
        &lt;/header&gt;
      &lt;/loginTicketResponse&gt;</loginCmsReturn>
    </loginCmsResponse>
  </soapenv:Body>
</soapenv:Envelope>`;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeMockCert(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cert-1',
    tenantId: 'tenant-1',
    isActive: true,
    isProduction: false,
    certEncrypted: Buffer.from('enc-cert'),
    keyEncrypted: Buffer.from('enc-key'),
    dekWrapped: Buffer.from('wrapped-dek'),
    keyDekWrapped: Buffer.from('wrapped-key-dek'),
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    ...overrides,
  };
}

// ─── HTTP mock (intercept https.request) ──────────────────────────────────────

let mockHttpCallback: ((response: string) => void) | undefined;
let capturedRequestOptions: any = null;

jest.mock('https', () => ({
  request: jest.fn((options: any, cb: any) => {
    capturedRequestOptions = options;
    const mockRes = {
      statusCode: 200,
      on: jest.fn().mockImplementation((event: string, handler: any) => {
        if (event === 'data') handler(Buffer.from(VALID_SOAP_RESPONSE));
        if (event === 'end') handler();
      }),
    };
    cb(mockRes);
    return {
      on: jest.fn(),
      write: jest.fn(),
      end: jest.fn(),
      destroy: jest.fn(),
    };
  }),
}));

jest.mock('http', () => ({
  request: jest.fn(),
}));

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('WsaaService', () => {
  let service: WsaaService;
  let prismaMock: any;
  let cryptoMock: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    capturedRequestOptions = null;

    prismaMock = {
      client: {
        arcaCertificate: {
          findFirst: jest.fn().mockResolvedValue(makeMockCert()),
        },
      },
    };

    cryptoMock = {
      decrypt: jest.fn()
        .mockResolvedValueOnce(Buffer.from('-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----\n'))
        .mockResolvedValueOnce(Buffer.from('-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----\n')),
    };

    const module = await Test.createTestingModule({
      providers: [
        WsaaService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: CryptoService, useValue: cryptoMock },
      ],
    }).compile();

    service = module.get(WsaaService);
  });

  describe('getTa', () => {
    it('returns token and sign from WSAA response', async () => {
      const ta = await service.getTa('tenant-1', 'wsfe');

      expect(ta.token).toBe('MOCK_TOKEN_VALUE');
      expect(ta.sign).toBe('MOCK_SIGN_VALUE');
      expect(ta.expirationTime).toBeInstanceOf(Date);
    });

    it('calls decrypt twice (cert + key)', async () => {
      await service.getTa('tenant-1', 'wsfe');
      expect(cryptoMock.decrypt).toHaveBeenCalledTimes(2);
    });

    it('CP-1950: descifra la clave privada con su propia clave de datos, no con la del certificado', async () => {
      await service.getTa('tenant-1', 'wsfe');
      const [certCall, keyCall] = cryptoMock.decrypt.mock.calls.map((c: any[]) => c[0]);
      expect(Buffer.from(certCall.dek_wrapped).toString()).toBe('wrapped-dek');
      expect(Buffer.from(keyCall.dek_wrapped).toString()).toBe('wrapped-key-dek');
    });

    it('CP-1951: un certificado guardado sin clave de datos propia pide volver a subirlo, sin llamar a ARCA', async () => {
      prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(makeMockCert({ keyDekWrapped: null }));
      const https = require('https');
      await expect(service.getTa('tenant-1', 'wsfe')).rejects.toMatchObject({ response: { error: 'CERT_KEY_UNREADABLE' } });
      expect(https.request).not.toHaveBeenCalled();
    });

    it('CP-1951: una clave que no se puede descifrar es el mismo error y no un 500', async () => {
      cryptoMock.decrypt.mockReset();
      cryptoMock.decrypt
        .mockResolvedValueOnce(Buffer.from('-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----\n'))
        .mockRejectedValueOnce(new Error('ciphertext authentication failed'));
      await expect(service.getTa('tenant-1', 'wsfe')).rejects.toMatchObject({ status: 422, response: { error: 'CERT_KEY_UNREADABLE' } });
    });

    describe('CP-2322: el ticket se guarda cifrado y se reutiliza entre reinicios e instancias', () => {
      const stored = (overrides: Record<string, unknown> = {}) => ({
        tenantId: 'tenant-1',
        service: 'wsfe',
        environment: 'homologacion',
        ticketEncrypted: Buffer.from('cifrado'),
        dekWrapped: Buffer.from('dek'),
        expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000),
        updatedAt: new Date('2026-11-15T00:00:00Z'),
        ...overrides,
      });
      beforeEach(() => {
        prismaMock.client.arcaAccessTicket = { findFirst: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) };
        cryptoMock.encrypt = jest.fn().mockResolvedValue({ ciphertext: Buffer.from('c'), dek_wrapped: Buffer.from('d') });
      });

      it('un ticket guardado y vigente se usa sin pedir otro a WSAA', async () => {
        const https = require('https');
        prismaMock.client.arcaAccessTicket.findFirst.mockResolvedValue(stored());
        cryptoMock.decrypt.mockReset();
        cryptoMock.decrypt.mockResolvedValue(Buffer.from(JSON.stringify({ token: 'T-GUARDADO', sign: 'S-GUARDADO' })));
        const ta = await service.getTa('tenant-1', 'wsfe');
        expect(ta).toMatchObject({ token: 'T-GUARDADO', sign: 'S-GUARDADO' });
        expect(https.request).not.toHaveBeenCalled();
      });

      it('CP-2784: tras una llamada a WSAA que termina bien (aunque conteste dentro de request) no queda ningún temporizador vivo', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
        try {
          await service.getTa('tenant-1', 'wsfe');
          expect(jest.getTimerCount()).toBe(0);
          // El req simulado no tiene destroy: si el plazo siguiera armado, avanzar el reloj lanzaría un TypeError.
          expect(() => jest.advanceTimersByTime(60 * 60_000)).not.toThrow();
        } finally {
          jest.useRealTimers();
        }
      });

      it('un ticket nuevo se guarda cifrado, sin el token ni la firma en claro', async () => {
        await service.getTa('tenant-1', 'wsfe');
        const [{ where, create }] = prismaMock.client.arcaAccessTicket.upsert.mock.calls[0];
        expect(where).toEqual({ tenantId_service_environment: { tenantId: 'tenant-1', service: 'wsfe', environment: 'homologacion' } });
        expect(JSON.stringify(create)).not.toContain('MOCK_TOKEN_VALUE');
        expect(cryptoMock.encrypt).toHaveBeenCalledTimes(1);
        expect(JSON.parse(cryptoMock.encrypt.mock.calls[0][0].toString())).toEqual({ token: 'MOCK_TOKEN_VALUE', sign: 'MOCK_SIGN_VALUE' });
      });

      it.each([
        ['vencido', { expiresAt: new Date(Date.now() - 1000) }],
        ['pedido antes del último cambio del certificado', { updatedAt: new Date('2026-10-01T00:00:00Z') }],
      ])('un ticket guardado %s no se usa', async (_name, change) => {
        const https = require('https');
        prismaMock.client.arcaAccessTicket.findFirst.mockResolvedValue(stored(change));
        await service.getTa('tenant-1', 'wsfe');
        expect(https.request).toHaveBeenCalledTimes(1);
      });

      const failOnce = (message: string) => {
        const https = require('https');
        https.request.mockImplementationOnce(() => ({
          on: (event: string, handler: (e: Error) => void) => {
            if (event === 'error') setImmediate(() => handler(new Error(message)));
          },
          write: jest.fn(),
          end: jest.fn(),
        }));
      };

      it('CP-2533 (B10): si WSAA dice que ya hay un ticket vigente (otra instancia renovó a la vez) se usa el guardado, aunque esté dentro del margen de renovación', async () => {
        prismaMock.client.arcaAccessTicket.findFirst.mockResolvedValue(stored({ expiresAt: new Date(Date.now() + 10 * 60 * 1000) }));
        cryptoMock.decrypt.mockReset();
        cryptoMock.decrypt.mockResolvedValue(Buffer.from(JSON.stringify({ token: 'T-OTRA-INSTANCIA', sign: 'S' })));
        failOnce('El CEE ya posee un TA valido para el acceso al WSN solicitado');
        await expect(service.getTa('tenant-1', 'wsfe')).resolves.toMatchObject({ token: 'T-OTRA-INSTANCIA' });
      });

      it('CP-2533 (B10): si WSAA falla por otra razón y el ticket anterior todavía no venció, se sigue con ese; vencido, el error sube', async () => {
        prismaMock.client.arcaAccessTicket.findFirst.mockResolvedValue(stored({ expiresAt: new Date(Date.now() + 10 * 60 * 1000) }));
        cryptoMock.decrypt.mockReset();
        cryptoMock.decrypt.mockResolvedValue(Buffer.from(JSON.stringify({ token: 'T-VIGENTE', sign: 'S' })));
        failOnce('connect ECONNREFUSED');
        await expect(service.getTa('tenant-1', 'wsfe')).resolves.toMatchObject({ token: 'T-VIGENTE' });
        service.invalidateAll('tenant-1');
        prismaMock.client.arcaAccessTicket.findFirst.mockResolvedValue(stored({ expiresAt: new Date(Date.now() - 1000) }));
        failOnce('connect ECONNREFUSED');
        await expect(service.getTa('tenant-1', 'wsfe')).rejects.toThrow('ECONNREFUSED');
      });

      it('CP-2641: una llamada a WSAA que nunca responde se corta en el plazo total', async () => {
        const https = require('https');
        let onError: ((e: Error) => void) | undefined;
        https.request.mockImplementationOnce(() => ({
          on: (event: string, handler: (e: Error) => void) => {
            if (event === 'error') onError = handler;
          },
          write: jest.fn(),
          end: jest.fn(),
          destroy: (err: Error) => onError?.(err),
        }));
        const previous = process.env['ARCA_HTTP_TOTAL_MS'];
        process.env['ARCA_HTTP_TOTAL_MS'] = '40';
        try {
          await expect(service.getTa('tenant-1', 'wsfe')).rejects.toThrow(/total deadline exceeded/);
        } finally {
          if (previous === undefined) delete process.env['ARCA_HTTP_TOTAL_MS'];
          else process.env['ARCA_HTTP_TOTAL_MS'] = previous;
        }
      });

      it('si no se puede leer o guardar el ticket igual se emite', async () => {
        prismaMock.client.arcaAccessTicket.findFirst.mockRejectedValue(new Error('base caída'));
        prismaMock.client.arcaAccessTicket.upsert.mockRejectedValue(new Error('base caída'));
        await expect(service.getTa('tenant-1', 'wsfe')).resolves.toMatchObject({ token: 'MOCK_TOKEN_VALUE' });
      });
    });

    it('CP-1969: el ticket de un certificado anterior o de otro ambiente no se reutiliza', async () => {
      const https = require('https');
      await service.getTa('tenant-1', 'wsfe');
      expect(https.request).toHaveBeenCalledTimes(1);

      // Se reemplazó el certificado: otra fecha de modificación, otra clave de caché.
      prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(makeMockCert({ updatedAt: new Date('2026-11-20T00:00:00Z') }));
      cryptoMock.decrypt.mockResolvedValue(Buffer.from('-----BEGIN X-----\nMOCK\n-----END X-----\n'));
      await service.getTa('tenant-1', 'wsfe');
      expect(https.request).toHaveBeenCalledTimes(2);

      // Y el cambio de ambiente también.
      prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(
        makeMockCert({ updatedAt: new Date('2026-11-20T00:00:00Z'), isProduction: true }),
      );
      await service.getTa('tenant-1', 'wsfe');
      expect(https.request).toHaveBeenCalledTimes(3);
      expect(capturedRequestOptions.hostname).toBe('wsaa.afip.gov.ar');
    });

    it('caches TA — second call does not re-call WSAA', async () => {
      await service.getTa('tenant-1', 'wsfe');
      await service.getTa('tenant-1', 'wsfe');

      // decrypt should only be called on first acquisition
      expect(cryptoMock.decrypt).toHaveBeenCalledTimes(2);
    });

    it('single-flight — concurrent calls share one HTTP request', async () => {
      const https = require('https');
      const httpRequestSpy = https.request as jest.Mock;

      // Fire two concurrent calls
      const [ta1, ta2] = await Promise.all([
        service.getTa('tenant-1', 'wsfe'),
        service.getTa('tenant-1', 'wsfe'),
      ]);

      // Only one HTTP request should have been made
      expect(httpRequestSpy).toHaveBeenCalledTimes(1);
      expect(ta1.token).toBe(ta2.token);
    });

    it('uses homo endpoint when isProduction=false', async () => {
      await service.getTa('tenant-1', 'wsfe');

      expect(capturedRequestOptions?.hostname).toBe('wsaahomo.afip.gov.ar');
    });

    it('uses prod endpoint when isProduction=true', async () => {
      prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(
        makeMockCert({ isProduction: true }),
      );

      // Reset decrypt mock for second call
      cryptoMock.decrypt
        .mockResolvedValueOnce(Buffer.from('-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----\n'))
        .mockResolvedValueOnce(Buffer.from('-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----\n'));

      await service.getTa('tenant-1', 'wsfe');

      expect(capturedRequestOptions?.hostname).toBe('wsaa.afip.gov.ar');
    });

    it('CP-3626: sin certificado vivo responde 409 ARCA_CERTIFICATE_MISSING', async () => {
      prismaMock.client.arcaCertificate.findFirst.mockResolvedValue(null);

      await expect(service.getTa('tenant-1', 'wsfe')).rejects.toMatchObject({ response: { error: 'ARCA_CERTIFICATE_MISSING' } });
    });

    it('different services get different cache entries', async () => {
      // Reset decrypt mock to allow two separate acquisitions
      cryptoMock.decrypt
        .mockResolvedValueOnce(Buffer.from('-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----\n'))
        .mockResolvedValueOnce(Buffer.from('-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----\n'))
        .mockResolvedValueOnce(Buffer.from('-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----\n'))
        .mockResolvedValueOnce(Buffer.from('-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----\n'));

      await service.getTa('tenant-1', 'wsfe');
      await service.getTa('tenant-1', 'ws_sr_padron_a5');

      // Two different services → two WSAA calls
      expect(cryptoMock.decrypt).toHaveBeenCalledTimes(4);
    });

    it('refreshes TA when near expiry', async () => {
      const ta1 = await service.getTa('tenant-1', 'wsfe');

      // Force TA to appear expired (within refresh margin)
      ta1.expirationTime = new Date(Date.now() - 1000); // already past

      // Invalidate so the service sees it as stale
      service.invalidate('tenant-1', 'wsfe');

      // Re-setup mocks for second acquisition
      cryptoMock.decrypt
        .mockResolvedValueOnce(Buffer.from('-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----\n'))
        .mockResolvedValueOnce(Buffer.from('-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----\n'));

      const ta2 = await service.getTa('tenant-1', 'wsfe');
      expect(ta2.token).toBe('MOCK_TOKEN_VALUE');
      // decrypt was called again
      expect(cryptoMock.decrypt).toHaveBeenCalledTimes(4);
    });
  });

  describe('invalidate', () => {
    it('forces re-acquisition after invalidation', async () => {
      await service.getTa('tenant-1', 'wsfe');
      service.invalidate('tenant-1', 'wsfe');

      cryptoMock.decrypt
        .mockResolvedValueOnce(Buffer.from('-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----\n'))
        .mockResolvedValueOnce(Buffer.from('-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----\n'));

      await service.getTa('tenant-1', 'wsfe');
      expect(cryptoMock.decrypt).toHaveBeenCalledTimes(4);
    });
  });

  describe('invalidateAll', () => {
    it('clears all entries for a tenant', async () => {
      await service.getTa('tenant-1', 'wsfe');
      service.invalidateAll('tenant-1');

      cryptoMock.decrypt
        .mockResolvedValueOnce(Buffer.from('-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----\n'))
        .mockResolvedValueOnce(Buffer.from('-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----\n'));

      await service.getTa('tenant-1', 'wsfe');
      expect(cryptoMock.decrypt).toHaveBeenCalledTimes(4);
    });
  });
});

describe('describeSoapFault (DEF-847)', () => {
  const sobre = (code: string, text: string) =>
    '<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">' +
    '<soapenv:Body><soapenv:Fault><faultcode xmlns:ns1="http://xml.apache.org/axis/">' + code + '</faultcode>' +
    '<faultstring>' + text + '</faultstring><detail><ns2:exceptionName xmlns:ns2="http://xml.apache.org/axis/">' +
    'gov.afip.desein.dvadac.sua.view.wsaa.LoginFault</ns2:exceptionName><ns3:hostname xmlns:ns3="http://xml.apache.org/axis/">' +
    'wsaaext0.homo.afip.gov.ar</ns3:hostname></detail></soapenv:Fault></soapenv:Body></soapenv:Envelope>';

  it('CP-4912: entrega el código y el texto del Fault aunque el sobre sea largo, y así el control de «ya posee un TA» coincide', () => {
    const msg = describeSoapFault(sobre('ns1:coe.alreadyAuthenticated', 'El CEE ya posee un TA valido para el acceso al WSN solicitado'));
    expect(msg).toBe('ns1:coe.alreadyAuthenticated: El CEE ya posee un TA valido para el acceso al WSN solicitado');
    expect(/ya posee un TA|alreadyAuthenticated/i.test(`WSAA HTTP 500: ${msg}`)).toBe(true);
    expect(describeSoapFault(sobre('ns1:cms.sign.invalid', 'Firma inválida o algoritmo no soportado'))).toContain('cms.sign.invalid');
  });

  it('CP-4913: sin Fault reconocible devuelve el comienzo de la respuesta (hasta 500 caracteres)', () => {
    expect(describeSoapFault('Service Unavailable')).toBe('Service Unavailable');
    expect(describeSoapFault('x'.repeat(800))).toHaveLength(500);
  });
});
