import { assertLegacyKey, implicitThumbKey } from './files-purge.service';
import { parseDecryptArgs, parsePurgeArgs, parseRewrapArgs } from './files-ops.cli';

describe('comandos de archivos: argumentos', () => {
  describe('ops:purge-legacy-files', () => {
    it('sin --confirm es una pasada en seco', () => {
      expect(parsePurgeArgs([])).toMatchObject({ dryRun: true, confirm: null, envCheck: false });
      expect(parsePurgeArgs(['--env-check'])).toMatchObject({ envCheck: true, dryRun: true });
    });

    it('con --confirm borra de verdad y lee la base, la huella, el operador, la edad mínima y el lote', () => {
      expect(parsePurgeArgs(['--confirm', '12', '--base', 'r', '--huella-base', 'abc', '--operator', 'q', '--min-age', '0', '--batch', '20', '--tenant', 'inmo'])).toMatchObject({
        dryRun: false, confirm: 12, base: 'r', huellaBase: 'abc', operator: 'q', minAge: 0, batch: 20, tenant: 'inmo',
      });
    });

    it('rechaza lo desconocido y los valores inválidos', () => {
      expect(() => parsePurgeArgs(['--confirm', 'doce'])).toThrow('--confirm');
      expect(() => parsePurgeArgs(['--min-age', '-1'])).toThrow('--min-age');
      expect(() => parsePurgeArgs(['--batch', '0'])).toThrow('--batch');
      expect(() => parsePurgeArgs(['--batch', '501'])).toThrow('--batch');
      expect(() => parsePurgeArgs(['--apply'])).toThrow('Opción desconocida');
      expect(() => parsePurgeArgs(['--base'])).toThrow('necesita un valor');
      expect(() => parsePurgeArgs(['--base', 'a', '--base', 'b'])).toThrow('más de una vez');
    });

    it('la ayuda no exige nada', () => {
      expect(parsePurgeArgs(['--ayuda']).help).toBe(true);
      expect(parsePurgeArgs(['-h']).help).toBe(true);
    });
  });

  describe('ops:rewrap', () => {
    it('exige las dos versiones', () => {
      expect(() => parseRewrapArgs(['--from-version', '1'])).toThrow('Faltan');
      expect(parseRewrapArgs(['--from-version', '1', '--to-version', '2', '--operator', 'x', '--dry-run'])).toMatchObject({ from: 1, to: 2, operator: 'x', dryRun: true });
      expect(() => parseRewrapArgs(['--from-version', 'a', '--to-version', '2'])).toThrow('--from-version');
      expect(parseRewrapArgs(['--ayuda']).help).toBe(true);
    });
  });

  describe('ops:decrypt-file', () => {
    it('exige el archivo y el destino', () => {
      expect(() => parseDecryptArgs(['--file', 'a'])).toThrow('Faltan');
      expect(parseDecryptArgs(['--file', 'a', '--out', '/tmp/x', '--confirm', 'a', '--operator', 'q'])).toEqual({
        file: 'a', out: '/tmp/x', confirm: 'a', operator: 'q', help: false,
      });
    });
  });

  describe('claves del bucket anterior', () => {
    const t = 'tenant-1';
    it('acepta cualquier extensión, mayúsculas o ninguna, de la inmobiliaria de la fila', () => {
      for (const key of [`${t}/persons/p/d.PDF`, `${t}/persons/p/d`, `${t}/persons/p/d.escaneado`, `bill-documents/${t}/abc.pdf`, `fiscal/${t}/2026-01.xlsx`]) {
        expect(() => assertLegacyKey(key, t)).not.toThrow();
      }
    });

    it('rechaza segmentos vacíos o con puntos, caracteres de control y otra inmobiliaria', () => {
      for (const key of [`${t}//x.pdf`, `${t}/../x.pdf`, `${t}/./x.pdf`, `${t}/x\\y.pdf`, `${t}/x\n.pdf`, 'solo.pdf', '']) {
        expect(() => assertLegacyKey(key, t)).toThrow('LEGACY_KEY_UNEXPECTED');
      }
      expect(() => assertLegacyKey('otra/persons/p/d.pdf', t)).toThrow('LEGACY_KEY_FOREIGN_TENANT');
    });

    it('la miniatura implícita de un documento de persona es la hermana thumb.jpg del original', () => {
      expect(implicitThumbKey('t/persons/p/d/original.jpg')).toBe('t/persons/p/d/thumb.jpg');
      expect(implicitThumbKey('t/persons/p/d/original.PNG')).toBe('t/persons/p/d/thumb.jpg');
      expect(implicitThumbKey('t/persons/p/d.pdf')).toBeNull();
      expect(implicitThumbKey(null)).toBeNull();
    });
  });
});
