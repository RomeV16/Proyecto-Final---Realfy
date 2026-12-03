import { formatBackfill, formatVerify, parsePiiBackfillArgs, PII_BACKFILL_USAGE, runPiiBackfillCommand } from './pii-backfill.cli';

describe('cifrar-datos-personales (opciones y salida)', () => {
  it('CP-4048 — lee las opciones y rechaza las desconocidas o sin valor válido', () => {
    expect(parsePiiBackfillArgs([])).toEqual({ verify: false, batch: null, json: false, help: false });
    expect(parsePiiBackfillArgs(['--verificar', '--lote', '50', '--json'])).toEqual({ verify: true, batch: 50, json: true, help: false });
    expect(parsePiiBackfillArgs(['--ayuda']).help).toBe(true);
    expect(() => parsePiiBackfillArgs(['--lote'])).toThrow('--lote');
    expect(() => parsePiiBackfillArgs(['--lote', '2000'])).toThrow('--lote');
    expect(() => parsePiiBackfillArgs(['--otra'])).toThrow('Opción desconocida');
  });

  it('el informe dice cantidades, tablas e ids, nunca valores', () => {
    expect(formatBackfill({ persons: 2, bankAccounts: 1, auditLogs: 3, pendingAudit: 0, failed: 0, failures: [], pending: { persons: 0, bankAccounts: 0 } })).toContain('Cifradas: 2 personas y 1 cuentas. Auditoría sellada: 3 registros.');
    const failed = formatBackfill({ persons: 0, bankAccounts: 0, auditLogs: 0, pendingAudit: 4, failed: 1, failures: [{ table: 'person_bank_accounts', id: 'a-1', field: 'holder' }], pending: { persons: 0, bankAccounts: 1 } });
    expect(failed).toContain('  person_bank_accounts a-1 holder');
    const text = formatVerify({
      checked: 4,
      pending: { persons: 0, bankAccounts: 0 },
      mismatches: Array.from({ length: 52 }, (_, i) => ({ table: 'persons' as const, id: `p-${i}`, field: 'cuit' })),
    });
    expect(text).toContain('Discrepancias: 52.');
    expect(text).toContain('... y 2 más');
  });

  it('la ayuda sale con 0 y un error de uso con 2; sin clave lista no escribe', async () => {
    const out: string[] = [];
    const app = { get: jest.fn().mockReturnValue({ verify: jest.fn().mockResolvedValue('key-missing') }) };
    expect(await runPiiBackfillCommand(app as any, ['--ayuda'], (t) => out.push(t))).toBe(0);
    expect(out.join('')).toContain(PII_BACKFILL_USAGE);
    expect(await runPiiBackfillCommand(app as any, ['--nada'], (t) => out.push(t))).toBe(2);
    expect(await runPiiBackfillCommand(app as any, [], (t) => out.push(t))).toBe(2);
    expect(out.join('')).toContain('no está lista (key-missing)');
  });
});
