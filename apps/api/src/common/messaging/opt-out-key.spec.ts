import { MessageChannel } from '@realfy/shared';
import { piiKeyRegistry } from '../pii/pii-key-registry';
import { testKeyring } from '../pii/pii.testing';
import { latestConsent } from './consent-policy';
import { consentAddressForms, optOutAddressHash } from './opt-out-key';

describe('baja de comunicaciones guardada como HMAC', () => {
  beforeAll(() => piiKeyRegistry.load(testKeyring(1)));
  afterAll(() => piiKeyRegistry.clear());

  it('CP-4651 — el HMAC es determinista, por inmobiliaria y por canal, con la versión de la clave y sin la dirección', () => {
    const a = optOutAddressHash('t1', 1, MessageChannel.Email, 'ana@ejemplo.test');
    expect(a).toMatch(/^hmac:1:[0-9a-f]{32}$/);
    expect(a).toBe(optOutAddressHash('t1', 1, MessageChannel.Email, 'ana@ejemplo.test'));
    expect(a).not.toBe(optOutAddressHash('t2', 1, MessageChannel.Email, 'ana@ejemplo.test'));
    expect(a).not.toBe(optOutAddressHash('t1', 1, MessageChannel.WhatsApp, 'ana@ejemplo.test'));
    expect(a).not.toContain('ana');
  });

  it('CP-4651 — la consulta de consentimiento mira la dirección en claro, la normalizada y el HMAC', async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValue([{ v: 1 }]), contactConsent: { findFirst: jest.fn().mockResolvedValue(null) } };
    const forms = await consentAddressForms(db, 't1', MessageChannel.Email, 'ANA@Ejemplo.test');
    expect(forms).toEqual(['ANA@Ejemplo.test', 'ana@ejemplo.test', optOutAddressHash('t1', 1, MessageChannel.Email, 'ana@ejemplo.test')]);
    await latestConsent(db, { channel: MessageChannel.Email, tenantId: 't1', address: 'ANA@Ejemplo.test' });
    expect(db.contactConsent.findFirst.mock.calls[0][0].where).toEqual({ address: { in: forms }, channel: MessageChannel.Email });
  });

  it('CP-4651 — sin inmobiliaria o sin clave solo consulta la dirección en claro', async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValue([]) };
    expect(await consentAddressForms(db, null, MessageChannel.Email, 'ana@ejemplo.test')).toEqual(['ana@ejemplo.test']);
    piiKeyRegistry.clear();
    expect(await consentAddressForms(db, 't1', MessageChannel.Email, 'ana@ejemplo.test')).toEqual(['ana@ejemplo.test']);
    expect(optOutAddressHash('t1', 1, MessageChannel.Email, 'ana@ejemplo.test')).toBeNull();
    piiKeyRegistry.load(testKeyring(1));
  });
});
