import { DataKeyUnavailableError } from '../file-crypto/errors';
import { identityKeys } from './identity-keys';
import { PiiKeyRegistry } from './pii-key-registry';
import { PiiService, fieldRef } from './pii.service';
import { testRegistry } from './pii.testing';

const TENANT = 't-1';
const db = (version = 1) => ({ $queryRaw: jest.fn().mockResolvedValue([{ v: version }]) });

describe('PiiService (escritura doble)', () => {
  let keys: PiiKeyRegistry;
  let pii: PiiService;
  beforeEach(() => {
    keys = testRegistry();
    pii = new PiiService(keys);
  });

  describe('CP-4040 — identityData sella los tres campos con el id de la fila', () => {
    it('devuelve el texto en claro, el cifrado de CUIT y DNI y los tres índices', async () => {
      const out = await pii.identityData(db(), TENANT, 'p-1', { cuit: '20-12345678-6', dni: '12.345.678', personType: 'Fisica' });
      expect(out.cuit).toBe('20-12345678-6');
      expect(out.dni).toBe('12.345.678');
      expect(pii.open('cuit', TENANT, 'p-1', out.cuitEnc!)).toBe('20-12345678-6');
      expect(pii.open('dni', TENANT, 'p-1', out.dniEnc!)).toBe('12.345.678');
      const k = identityKeys({ cuit: '20-12345678-6', dni: '12.345.678', personType: 'Fisica' });
      expect(out.cuitBidx).toBe(pii.index(TENANT, 1, 'cuit', k.cuit!));
      expect(out.dniBidx).toBe(pii.index(TENANT, 1, 'dni', k.dni!));
      expect(out.cuilDniBidx).toBe(pii.index(TENANT, 1, 'dni', k.cuilDni!));
    });

    it('no abre con el id de otra fila ni con otra inmobiliaria', async () => {
      const out = await pii.identityData(db(), TENANT, 'p-1', { cuit: '20123456786', dni: null, personType: 'Fisica' });
      expect(() => pii.open('cuit', TENANT, 'p-2', out.cuitEnc!)).toThrow();
      expect(() => pii.open('cuit', 't-2', 'p-1', out.cuitEnc!)).toThrow();
      expect(() => pii.open('dni', TENANT, 'p-1', out.cuitEnc!)).toThrow();
    });

    it('el DNI de una persona sin DNI propio sale del CUIL; una persona jurídica no tiene índices de DNI', async () => {
      const fisica = await pii.identityData(db(), TENANT, 'p-1', { cuit: '20123456786', personType: 'Fisica' });
      expect(fisica.dniEnc).toBeNull();
      expect(fisica.dniBidx).toBe(pii.index(TENANT, 1, 'dni', '12345678'));
      expect(fisica.cuilDniBidx).toBe(fisica.dniBidx);
      const juridica = await pii.identityData(db(), TENANT, 'p-2', { cuit: '30123456786', personType: 'Juridica' });
      expect(juridica.cuitBidx).not.toBeNull();
      expect(juridica.dniBidx).toBeNull();
      expect(juridica.cuilDniBidx).toBeNull();
    });

    it('usa la versión de índice de la inmobiliaria', async () => {
      const two = testRegistry(1, 2);
      const service = new PiiService(two);
      const v2 = await service.identityData(db(2), TENANT, 'p-1', { cuit: '20123456786', personType: 'Fisica' });
      const v1 = await service.identityData(db(1), TENANT, 'p-1', { cuit: '20123456786', personType: 'Fisica' });
      expect(v2.cuitBidx).not.toBe(v1.cuitBidx);
    });
  });

  describe('CP-4041 — vaciar y fallar cerrado', () => {
    it('sin CUIT ni DNI deja las siete columnas en null sin usar la clave ni la base', async () => {
      const empty = new PiiService(new PiiKeyRegistry());
      const client = db();
      const out = await empty.identityData(client, TENANT, 'p-1', { cuit: null, dni: undefined, personType: 'Fisica' });
      expect(Object.values(out).every((v) => v === null)).toBe(true);
      expect(Object.keys(out)).toHaveLength(7);
      expect(client.$queryRaw).not.toHaveBeenCalled();
    });

    it('sin clave, escribir un dato falla con 503 y no deja pasar el texto solo', async () => {
      const empty = new PiiService(new PiiKeyRegistry());
      await expect(empty.identityData(db(), TENANT, 'p-1', { cuit: '20123456786' })).rejects.toBeInstanceOf(DataKeyUnavailableError);
      expect(() => empty.bankAccountData(TENANT, 'a-1', { cbu: '0'.repeat(22) })).toThrow(DataKeyUnavailableError);
    });
  });

  describe('CP-4042 — withIdentity en ediciones parciales', () => {
    const current = { cuit: '20123456786', dni: null, personType: 'Fisica' };

    it('no toca los datos si no traen CUIT, DNI ni tipo', async () => {
      const client = db();
      const data = { firstName: 'Ana' };
      expect(await pii.withIdentity(client, TENANT, 'p-1', current, data)).toBe(data);
      expect(client.$queryRaw).not.toHaveBeenCalled();
    });

    it('al cambiar solo el DNI vuelve a sellar los tres con el CUIT y el tipo de la ficha', async () => {
      const out = await pii.withIdentity(db(), TENANT, 'p-1', current, { dni: '30111222' });
      expect(out.cuit).toBe('20123456786');
      expect(pii.open('cuit', TENANT, 'p-1', out.cuitEnc!)).toBe('20123456786');
      expect(pii.open('dni', TENANT, 'p-1', out.dniEnc!)).toBe('30111222');
      expect(out.dniBidx).toBe(pii.index(TENANT, 1, 'dni', '30111222'));
      expect(out.cuilDniBidx).toBe(pii.index(TENANT, 1, 'dni', '12345678'));
    });

    it('al pasar a persona jurídica se vacían los índices de DNI', async () => {
      const out = await pii.withIdentity(db(), TENANT, 'p-1', current, { personType: 'Juridica' });
      expect(out.dniBidx).toBeNull();
      expect(out.cuilDniBidx).toBeNull();
      expect(out.cuitBidx).not.toBeNull();
    });

    it('vaciar el CUIT con null deja en null su cifrado y su índice', async () => {
      const out = await pii.withIdentity(db(), TENANT, 'p-1', { ...current, dni: '30111222' }, { cuit: null });
      expect(out.cuit).toBeNull();
      expect(out.cuitEnc).toBeNull();
      expect(out.cuitBidx).toBeNull();
      expect(out.dniEnc).not.toBeNull();
    });

    it('un alta (sin ficha actual) usa lo que trae el pedido', async () => {
      const out = await pii.withIdentity(db(), TENANT, 'p-9', null, { firstName: 'Ana', cuit: '20123456786' });
      expect(out.firstName).toBe('Ana');
      expect(pii.open('cuit', TENANT, 'p-9', out.cuitEnc!)).toBe('20123456786');
    });
  });

  describe('CP-4043 — cuentas bancarias', () => {
    it('sella cada campo con el id de la cuenta y deja afuera el que no viene', () => {
      const cbu = '0170099220000067797370';
      const out = pii.bankAccountData(TENANT, 'a-1', { cbu, alias: undefined, holder: 'Ana Pérez' });
      expect(out.cbu).toBe(cbu);
      expect(pii.open('cbu', TENANT, 'a-1', out.cbuEnc!)).toBe(cbu);
      expect(pii.open('holder', TENANT, 'a-1', out.holderEnc!)).toBe('Ana Pérez');
      expect('alias' in out).toBe(false);
      expect('aliasEnc' in out).toBe(false);
      expect(() => pii.open('cbu', TENANT, 'a-2', out.cbuEnc!)).toThrow();
    });

    it('null vacía el texto y el cifrado a la vez', () => {
      expect(pii.bankAccountData(TENANT, 'a-1', { alias: null })).toEqual({ alias: null, aliasEnc: null });
    });

    it('los datos asociados salen de la inmobiliaria, la tabla, la columna y la fila', () => {
      expect(fieldRef('cbu', TENANT, 'a-1')).toEqual({ tenantId: TENANT, table: 'person_bank_accounts', column: 'cbu', rowId: 'a-1' });
      expect(fieldRef('dni', TENANT, 'p-1')).toEqual({ tenantId: TENANT, table: 'persons', column: 'dni', rowId: 'p-1' });
    });
  });
});
