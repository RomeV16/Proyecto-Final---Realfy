import { assertLegacyKey, implicitThumbKey } from './files-migration.service';
import { parseDecryptArgs, parseMigrateArgs, parseRewrapArgs } from './files-ops.cli';

describe('comandos de archivos: argumentos', () => {
  describe('ops:migrate-files', () => {
    it('pide un modo', () => {
      expect(() => parseMigrateArgs([])).toThrow('Falta el modo');
      expect(() => parseMigrateArgs(['--tenant', 'x'])).toThrow('Falta el modo');
    });

    it('los modos que escriben no se combinan con lo que no corresponde', () => {
      expect(() => parseMigrateArgs(['--apply', '--delete-legacy'])).toThrow('no se combinan');
      expect(() => parseMigrateArgs(['--apply', '--dry-run'])).toThrow('no se combinan');
    });

    it('lee el modo, la base, las clases y el lote', () => {
      expect(parseMigrateArgs(['--apply', '--base', 'realfy', '--kind', 'photos,bills', '--kind', 'persons', '--batch', '20', '--tenant', 'inmo'])).toMatchObject({
        mode: 'apply', dryRun: false, base: 'realfy', kinds: ['photos', 'bills', 'persons'], batch: 20, tenant: 'inmo',
      });
      expect(parseMigrateArgs(['--delete-legacy', '--dry-run'])).toMatchObject({ mode: 'delete-legacy', dryRun: true });
      expect(parseMigrateArgs(['--env-check'])).toMatchObject({ mode: 'env-check', dryRun: true });
      expect(parseMigrateArgs(['--env-check', '--dry-run'])).toMatchObject({ mode: 'dry-run', envCheck: true });
    });

    it('rechaza lo desconocido y los valores inválidos', () => {
      expect(() => parseMigrateArgs(['--dry-run', '--kind', 'otra'])).toThrow('--kind no admite');
      expect(() => parseMigrateArgs(['--dry-run', '--batch', '0'])).toThrow('--batch');
      expect(() => parseMigrateArgs(['--dry-run', '--batch', '501'])).toThrow('--batch');
      expect(() => parseMigrateArgs(['--dry-run', '--nada'])).toThrow('Opción desconocida');
      expect(() => parseMigrateArgs(['--dry-run', '--base'])).toThrow('necesita un valor');
      expect(() => parseMigrateArgs(['--dry-run', '--base', 'a', '--base', 'b'])).toThrow('más de una vez');
    });

    it('lee la huella de la base, la cantidad confirmada y la edad mínima', () => {
      expect(parseMigrateArgs(['--delete-legacy', '--base', 'r', '--huella-base', 'abc', '--confirm', '12', '--min-age', '0', '--operator', 'q'])).toMatchObject({
        huellaBase: 'abc', confirm: 12, minAge: 0, operator: 'q',
      });
      expect(parseMigrateArgs(['--dry-run'])).toMatchObject({ huellaBase: null, confirm: null, minAge: null });
      expect(() => parseMigrateArgs(['--delete-legacy', '--confirm', 'doce'])).toThrow('--confirm');
      expect(() => parseMigrateArgs(['--delete-legacy', '--min-age', '-1'])).toThrow('--min-age');
    });

    it('la ayuda no exige modo', () => {
      expect(parseMigrateArgs(['--ayuda']).help).toBe(true);
      expect(parseMigrateArgs(['-h']).help).toBe(true);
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
