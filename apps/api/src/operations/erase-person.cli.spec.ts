import { type ErasureReport } from './erase-person';
import { formatErasureReport, formatOutcome, parseEraseArgs, runErasePersonCommand } from './erase-person.cli';

const report: ErasureReport = {
  tenant: 'inmo',
  persons: [{ id: 'p-1', mode: 'retain' }],
  rows: [{ table: 'persons', action: 'anonymize', count: 1 }],
  kept: [{ table: 'owner_statements', count: 2, reason: 'liquidaciones al titular (obligación fiscal)' }],
  unlinked: [{ table: 'inbound_messages', action: 'delete', count: 1 }],
  optOuts: 1,
  retainUntil: '2036-05-01',
  objects: { private: 2, public: 0 },
  blockers: [],
  forced: [],
  hash: 'a'.repeat(64),
  code: 'a'.repeat(16),
};
const options = parseEraseArgs(['--tenant', 'inmo', '--person', 'p-1']);

describe('ops:erase-person: argumentos y salida', () => {
  it('CP-4665 — acepta simulación (por defecto) y ejecución con código y pedido, y rechaza lo que falta o sobra', () => {
    expect(options).toMatchObject({ apply: false, confirm: null, request: null });
    expect(parseEraseArgs(['--tenant', 'a', '--person', 'b', '--apply', '--confirm', 'c', '--request', 'PED-1', '--json'])).toMatchObject({
      apply: true, confirm: 'c', request: 'PED-1', json: true, forceRetain: false,
    });
    expect(parseEraseArgs(['--tenant', 'a', '--person', 'b', '--force-retain']).forceRetain).toBe(true);
    expect(() => parseEraseArgs(['--person', 'b'])).toThrow('Falta --tenant');
    expect(() => parseEraseArgs(['--tenant', 'a'])).toThrow('Falta --person');
    expect(() => parseEraseArgs(['--tenant', 'a', '--person', 'b', '--apply', '--dry-run'])).toThrow('no van juntos');
    expect(() => parseEraseArgs(['--tenant', 'a', '--person', 'b', '--confirm', 'c'])).toThrow('solo va con --apply');
    expect(() => parseEraseArgs(['--tenant', 'a', '--person'])).toThrow('necesita un valor');
    expect(() => parseEraseArgs(['--tenant', 'a', '--person', 'b', '--x'])).toThrow('Opción desconocida');
  });

  it('CP-4666 — el informe en texto lleva filas, lo conservado con su motivo, los objetos, el hash y el aviso de las copias, sin datos personales', () => {
    const text = formatErasureReport(report, 'Simulación');
    expect(text).toContain('persons  se anonimizan  1');
    expect(text).toContain('owner_statements  2  liquidaciones al titular (obligación fiscal)');
    expect(text).toContain('Objetos: 2 privados y 0 públicos');
    expect(text).toContain('inbound_messages  se borran  1');
    expect(text).toContain('HMAC de la dirección: 1');
    expect(text).toContain('hasta el 2036-05-01');
    const forced = formatErasureReport({ ...report, forced: ['p-1: PERSON_HAS_BALANCE — saldo'], rows: [{ table: 'message_outbox', action: 'cancel', count: 2 }] }, 'Simulación');
    expect(forced).toContain('message_outbox  se cancelan  2');
    expect(forced).toContain('Protecciones saltadas con --force-retain');
    expect(text).toContain(`Código de confirmación: ${report.code}`);
    expect(text).toContain('Railway 89 días, R2 12 meses, servidor 14 días');
  });

  it('CP-4667 — el código de salida distingue lo aplicado (0), lo rechazado (1 o 2), una persona ya suprimida (0) y una pedida que no existe (2)', () => {
    const code = (outcome: Parameters<typeof formatOutcome>[0]) => formatOutcome(outcome, options).code;
    expect(code({ kind: 'dry-run', report })).toBe(0);
    expect(code({ kind: 'applied', report, orphans: [] })).toBe(0);
    expect(code({ kind: 'applied', report, orphans: ['private:f-1'] })).toBe(1);
    expect(code({ kind: 'confirm-missing', report })).toBe(2);
    expect(code({ kind: 'confirm-mismatch', report })).toBe(1);
    expect(code({ kind: 'blocked', report: { ...report, blockers: ['x'] } })).toBe(1);
    expect(code({ kind: 'already', at: new Date(0), retried: { done: 0, pending: [] } })).toBe(0);
    expect(code({ kind: 'already', at: new Date(0), retried: { done: 2, pending: [] } })).toBe(0);
    expect(code({ kind: 'already', at: new Date(0), retried: { done: 1, pending: ['public:m/x.jpg'] } })).toBe(1);
    expect(code({ kind: 'not-found' })).toBe(2);
    expect(code({ kind: 'merged', into: 'p-2' })).toBe(2);
    expect(formatOutcome({ kind: 'dry-run', report }, { ...options, json: true }).text).toContain('"hash"');
  });

  it('CP-4668 — el comando pasa las opciones al servicio, imprime la ayuda y responde 2 ante un error de uso', async () => {
    const run = jest.fn().mockResolvedValue({ kind: 'dry-run', report });
    const out: string[] = [];
    expect(await runErasePersonCommand({ run }, ['--tenant', 'inmo', '--person', 'p-1', '--request', 'PED-2'], (t) => out.push(t))).toBe(0);
    expect(run).toHaveBeenCalledWith({ tenantSlug: 'inmo', personId: 'p-1', apply: false, confirm: null, request: 'PED-2', forceRetain: false });
    out.length = 0;
    expect(await runErasePersonCommand({ run }, ['--ayuda'], (t) => out.push(t))).toBe(0);
    expect(out.join('')).toContain('Uso: node dist/main ops:erase-person');
    expect(await runErasePersonCommand({ run }, ['--tenant', 'inmo'], (t) => out.push(t))).toBe(2);
  });
});
