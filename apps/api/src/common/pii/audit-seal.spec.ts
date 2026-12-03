import { DataKeyUnavailableError } from '../file-crypto/errors';
import { type Json, SEALED_KEYS, UNREADABLE, isUnreadable, openAudit, sealAudit } from './audit-seal';
import { PiiKeyRegistry } from './pii-key-registry';
import { testRegistry } from './pii.testing';

const AUDIT = 'audit-1';

const CHANGES: Json = {
  name: { from: 'Ana', to: 'Ana María' },
  dni: { from: '12345678', to: '12345679' },
  banks: [
    { cbu: '0170000040000000123456', alias: 'mi.alias.cuenta', bankName: 'Banco Ejemplo', holder: 'Ana Pérez' },
    { cbu: null, alias: '' },
  ],
  nested: { deep: { cuit: ['20123456786', { from: 'x' }], count: 3, active: true } },
  bankAlias: 'otro.alias',
};

describe('sellado de la auditoría', () => {
  const keys = testRegistry();

  describe('CP-3879 — qué se sella', () => {
    it('sella solo las claves sensibles, anidadas y en listas, y deja el resto intacto', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, CHANGES) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(sealed.name).toEqual({ from: 'Ana', to: 'Ana María' });
      expect(sealed.dni.from.$sealed).toEqual(expect.any(String));
      expect(sealed.dni.to.$sealed).toEqual(expect.any(String));
      expect(sealed.banks[0].cbu.$sealed).toEqual(expect.any(String));
      expect(sealed.banks[0].alias.$sealed).toEqual(expect.any(String));
      expect(sealed.banks[0].holder.$sealed).toEqual(expect.any(String));
      expect(sealed.banks[0].bankName).toBe('Banco Ejemplo');
      // null y cadena vacía no son datos: quedan como están.
      expect(sealed.banks[1]).toEqual({ cbu: null, alias: '' });
      expect(sealed.nested.deep.cuit[0].$sealed).toEqual(expect.any(String));
      expect(sealed.nested.deep.cuit[1].from.$sealed).toEqual(expect.any(String));
      expect(sealed.nested.deep.count).toBe(3);
      expect(sealed.nested.deep.active).toBe(true);
      expect(sealed.bankAlias.$sealed).toEqual(expect.any(String));
      const text = JSON.stringify(sealed);
      for (const secret of ['12345678', '0170000040000000123456', 'mi.alias.cuenta', 'Ana Pérez', '20123456786', 'otro.alias']) {
        expect(text).not.toContain(secret);
      }
    });

    it('CP-4782 — el CBU de un locador de una importación de contratos (bankAccountCbu) también se sella', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { body: { lessors: [{ personExternalRef: 'P', bankAccountCbu: '0110599520000012345678' }] } } as Json) as any;
      expect(sealed.body.lessors[0].bankAccountCbu.$sealed).toEqual(expect.any(String));
      expect(JSON.stringify(sealed)).not.toContain('0110599520000012345678');
      expect(sealed.body.lessors[0].personExternalRef).toBe('P');
    });

    it('las claves sensibles son las del plan', () => {
      expect([...SEALED_KEYS].sort((a, b) => a.localeCompare(b))).toEqual(['alias', 'bankAccountCbu', 'bankAlias', 'cbu', 'cuil', 'cuit', 'dni', 'docNro', 'holder', 'holderName', 'issuerCuit']);
    });

    it('no modifica el original', () => {
      const original = JSON.parse(JSON.stringify(CHANGES)) as Json;
      sealAudit(keys, 'tenant-a', AUDIT, original);
      expect(original).toEqual(CHANGES);
    });

    it('valores que no son JSON de objetos pasan sin tocarse', () => {
      for (const value of [null, 3, true, 'dni', [], {}] as Json[]) expect(sealAudit(keys, 'tenant-a', AUDIT, value)).toEqual(value);
    });
  });

  describe('CP-3880 — ida y vuelta y atadura a la inmobiliaria y a la clave', () => {
    it('abrir lo sellado devuelve el original', () => {
      expect(openAudit(keys, 'tenant-a', AUDIT, sealAudit(keys, 'tenant-a', AUDIT, CHANGES))).toEqual(CHANGES);
    });

    it('otra inmobiliaria no abre: queda ilegible y el resto del documento sigue', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, CHANGES);
      const opened = openAudit(keys, 'tenant-b', AUDIT, sealed) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(opened.dni).toEqual({ from: UNREADABLE, to: UNREADABLE });
      expect(opened.name).toEqual({ from: 'Ana', to: 'Ana María' });
    });

    it('mover un sellado a otra clave (el CBU pasado por DNI) no abre', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { cbu: '0170000040000000123456' }) as { cbu: Json };
      expect(openAudit(keys, 'tenant-a', AUDIT, { dni: sealed.cbu })).toEqual({ dni: UNREADABLE });
    });

    it('un sellado fuera de una clave sensible, o alterado, falla', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { dni: '12345678' }) as { dni: { $sealed: string } };
      expect(openAudit(keys, 'tenant-a', AUDIT, { nota: sealed.dni })).toEqual({ nota: UNREADABLE });
      const bytes = Buffer.from(sealed.dni.$sealed, 'base64');
      bytes[bytes.length - 1] ^= 1;
      expect(openAudit(keys, 'tenant-a', AUDIT, { dni: { $sealed: bytes.toString('base64') } })).toEqual({ dni: UNREADABLE });
    });

    it('un objeto con $sealed y otras claves no es un sellado', () => {
      const value = { dni: { $sealed: 'x', otro: 1 } } as Json;
      expect(openAudit(keys, 'tenant-a', AUDIT, value)).toEqual(value);
    });
  });

  describe('CP-3920 — la entrada no se confía: la forma {"$sealed": …} se escapa', () => {
    it('un {"$sealed"} de afuera bajo una clave sensible se sella igual y vuelve idéntico', () => {
      const evil = { dni: { $sealed: '12345678' } } as Json;
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, evil);
      expect(JSON.stringify(sealed)).not.toContain('12345678');
      expect(openAudit(keys, 'tenant-a', AUDIT, sealed)).toEqual(evil);
    });

    it('un {"$sealed"} de afuera con basura, fuera de clave sensible, no vuelve ilegible el documento', () => {
      const input = { nota: { $sealed: 'basura' }, dni: '12345678', $unreadable: true } as Json;
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, input);
      expect(openAudit(keys, 'tenant-a', AUDIT, sealed)).toEqual(input);
    });

    it('N3: un {"$unreadable": true} de la entrada no se confunde con el marcador y un sellado roto deja registro', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { dni: '12345678', nota: { $unreadable: true } }) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      sealed.dni = { $sealed: 'AAAA' };
      const events: unknown[] = [];
      const opened = openAudit(keys, 'tenant-a', AUDIT, sealed, (e) => events.push(e)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(isUnreadable(opened.dni)).toBe(true);
      expect(isUnreadable(opened.nota)).toBe(false);
      expect(opened.nota).toEqual({ $unreadable: true });
      expect(events).toEqual([{ auditId: AUDIT, tenantId: 'tenant-a', path: 'dni', reason: expect.any(String) }]);
      expect(JSON.stringify(opened.dni)).toBe('{"$unreadable":true}');
    });

    it('sellar dos veces ya no es idempotente: lo sellado se trata como entrada y se escapa', () => {
      const once = sealAudit(keys, 'tenant-a', AUDIT, { dni: '12345678' });
      const twice = sealAudit(keys, 'tenant-a', AUDIT, once);
      expect(openAudit(keys, 'tenant-a', AUDIT, openAudit(keys, 'tenant-a', AUDIT, twice))).toEqual({ dni: '12345678' });
    });

    it('claves con $ y __proto__ viajan sin perderse', () => {
      const input = JSON.parse('{"__proto__": {"x": 1}, "$$a": 2, "$b": {"cbu": "0170000040000000123456"}}') as Json;
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, input);
      expect(Object.keys(sealed as object)).toEqual(['__proto__', '$$$a', '$$b']);
      const opened = openAudit(keys, 'tenant-a', AUDIT, sealed);
      expect(Object.keys(opened as object)).toEqual(['__proto__', '$$a', '$b']);
      expect(JSON.stringify(opened)).toBe(JSON.stringify(input));
    });

    it('un sellado inválido marca solo ese valor como ilegible y el resto se abre', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { dni: '12345678', cbu: '0170000040000000123456' }) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      sealed.dni = { $sealed: 'AAAA' };
      expect(openAudit(keys, 'tenant-a', AUDIT, sealed)).toEqual({ dni: UNREADABLE, cbu: '0170000040000000123456' });
    });
  });

  describe('CP-3921 — cada valor sellado usa su propio nonce', () => {
    it('el mismo texto dos veces en un mismo registro da sellados distintos', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { dni: { from: '12345678', to: '12345678' } }) as { dni: { from: { $sealed: string }; to: { $sealed: string } } };
      const nonce = (v: { $sealed: string }) => Buffer.from(v.$sealed, 'base64').subarray(7, 19).toString('hex');
      expect(nonce(sealed.dni.from)).not.toBe(nonce(sealed.dni.to));
    });

    it('pasar un nonce en las opciones no lo fija', () => {
      const options = { nonce: Buffer.alloc(12, 7) } as never;
      const a = sealAudit(keys, 'tenant-a', AUDIT, { dni: '12345678' }, options);
      expect(a).not.toEqual(sealAudit(keys, 'tenant-a', AUDIT, { dni: '12345678' }, options));
    });
  });

  describe('CP-3923 — los datos asociados llevan el registro y la posición', () => {
    it('un sellado copiado a otro registro de auditoría no abre', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { cbu: '0170000040000000123456' });
      expect(openAudit(keys, 'tenant-a', 'audit-2', sealed)).toEqual({ cbu: UNREADABLE });
    });

    it('intercambiar from con to dentro del mismo registro no abre', () => {
      const s = sealAudit(keys, 'tenant-a', AUDIT, { dni: { from: '11111111', to: '22222222' } }) as { dni: { from: Json; to: Json } };
      expect(openAudit(keys, 'tenant-a', AUDIT, { dni: { from: s.dni.to, to: s.dni.from } })).toEqual({ dni: { from: UNREADABLE, to: UNREADABLE } });
    });

    it('mover un sellado de una posición de una lista a otra no abre', () => {
      const s = sealAudit(keys, 'tenant-a', AUDIT, { banks: [{ cbu: '0170000040000000123456' }, { cbu: '0170000040000000654321' }] }) as { banks: Json[] };
      expect(openAudit(keys, 'tenant-a', AUDIT, { banks: [s.banks[1], s.banks[0]] })).toEqual({ banks: [{ cbu: UNREADABLE }, { cbu: UNREADABLE }] });
    });

    it('claves con caracteres no ASCII o con punto no rompen ni chocan', () => {
      const input = { 'ñ.dni': { dni: '12345678' }, 'ñ': { '.dni': { dni: '12345678' } } } as Json;
      expect(openAudit(keys, 'tenant-a', AUDIT, sealAudit(keys, 'tenant-a', AUDIT, input))).toEqual(input);
    });
  });

  describe('CP-3927 — números, claves por entidad', () => {
    it('un número bajo clave sensible se sella (y vuelve como texto)', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { dni: 12345678 });
      expect(JSON.stringify(sealed)).not.toContain('12345678');
      expect(openAudit(keys, 'tenant-a', AUDIT, sealed)).toEqual({ dni: '12345678' });
    });

    it('titular de nombre y CUIL se sellan', () => {
      const sealed = JSON.stringify(sealAudit(keys, 'tenant-a', AUDIT, { holderName: 'Ana Pérez', cuil: '20123456786' }));
      expect(sealed).not.toMatch(/Ana|20123456786/);
    });

    it('en llaves y en la inmobiliaria las claves holder y cuit no son datos personales', () => {
      expect(sealAudit(keys, 'tenant-a', AUDIT, { holder: 'Oficina' }, { entityType: 'KeySet' })).toEqual({ holder: 'Oficina' });
      expect(sealAudit(keys, 'tenant-a', AUDIT, { cuit: '30123456789' }, { entityType: 'Tenant' })).toEqual({ cuit: '30123456789' });
      expect(JSON.stringify(sealAudit(keys, 'tenant-a', AUDIT, { holder: 'Ana' }, { entityType: 'SalesDeposit' }))).not.toContain('Ana');
    });
  });

  describe('CP-3868 — sin clave, falla cerrado también en la auditoría', () => {
    it('sellar o abrir con el registro vacío es DataKeyUnavailableError', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { dni: '12345678' });
      expect(() => sealAudit(new PiiKeyRegistry(), 'tenant-a', AUDIT, { dni: '12345678' })).toThrow(DataKeyUnavailableError);
      expect(() => openAudit(new PiiKeyRegistry(), 'tenant-a', AUDIT, sealed)).toThrow(DataKeyUnavailableError);
    });
  });

  describe('CP-4777 — una fila sellada con un texto en claro bajo una clave sensible es ilegible (requisito N1 del ADR-0027)', () => {
    const events = () => {
      const seen: Array<{ path: string; reason: string }> = [];
      return { seen, on: (e: { path: string; reason: string }) => seen.push(e) };
    };

    it('en una fila sellada, un dni o un cuit en claro (bajado a texto por quien escribe la base) se informa y no se muestra', () => {
      const sealed = sealAudit(keys, 'tenant-a', AUDIT, { before: { dni: '12345678' }, after: { dni: '30111222' } }) as any;
      sealed.after.dni = '30111222'; // alguien reemplazó el sellado por el valor
      const { seen, on } = events();
      const opened = openAudit(keys, 'tenant-a', AUDIT, sealed, on, { sealedRow: true }) as any;
      expect(opened.before.dni).toBe('12345678');
      expect(isUnreadable(opened.after.dni)).toBe(true);
      expect(JSON.stringify(opened)).not.toContain('30111222');
      expect(seen).toEqual([{ auditId: AUDIT, tenantId: 'tenant-a', path: 'after.dni', reason: 'plaintext-in-sealed-row' }]);
    });

    it('una fila anterior al sellado (sealedRow ausente) se muestra como estaba, y vacío o null en una sellada no es un hallazgo', () => {
      const old = { dni: '12345678', cuit: '' , holder: null };
      expect(openAudit(keys, 'tenant-a', AUDIT, old as any)).toEqual(old);
      const { seen, on } = events();
      expect(openAudit(keys, 'tenant-a', AUDIT, old as any, on, { sealedRow: true })).toMatchObject({ cuit: '', holder: null });
      expect(seen).toHaveLength(1);
    });

    it('las claves que en la entidad no son datos personales (llaves, inmobiliaria) no se marcan', () => {
      const { seen, on } = events();
      expect(openAudit(keys, 'tenant-a', AUDIT, { holder: 'Oficina' }, on, { sealedRow: true, entityType: 'KeySet' })).toEqual({ holder: 'Oficina' });
      expect(openAudit(keys, 'tenant-a', AUDIT, { cuit: '30123456789' }, on, { sealedRow: true, entityType: 'Tenant' })).toEqual({ cuit: '30123456789' });
      expect(seen).toEqual([]);
    });
  });
});
