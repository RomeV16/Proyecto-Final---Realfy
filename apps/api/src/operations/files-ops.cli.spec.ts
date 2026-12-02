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
});
