import { readdirSync, readFileSync, statSync } from 'fs';
import { basename, join } from 'path';
import { LineItemType, RentLineOrigin } from '@realfy/shared';
import {
  LINE_TYPE_CLASS,
  SOURCE_TYPE_CLASS,
  failedRentCheckView,
  MANUAL_SOURCE,
  actualEntries,
  compareRentLines,
  entryOf,
  expectedEntries,
  expectedHash,
  isApprovable,
  isGeneratedRentLine,
  isRentLine,
  linesHash,
  natureToKeep,
  provenanceOf,
  rentCheckView,
  rentFingerprint,
  rentOriginOf,
  rentStateOf,
} from './rent-lines';
import type { RentEntry } from './rent-lines';

const DEC = new Date('2026-12-01T00:00:00.000Z');

const row = (type: string, amount: string, extra: Record<string, unknown> = {}) => ({
  id: `${type}-${amount}`,
  type,
  amount,
  currency: 'ARS',
  description: `${type} ${amount}`,
  sourceType: null as string | null,
  ...extra,
});

const entry = (type: string, amount: string, over: Partial<RentEntry> = {}): RentEntry => ({
  lineItemId: null,
  type,
  period: '2026-12',
  amount,
  currency: 'ARS',
  description: '',
  rentOrigin: RentLineOrigin.Rent,
  provenance: 'generated',
  ...over,
});

/** Archivos `.ts` de un directorio, sin las pruebas. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sources(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') && !path.endsWith('.testing.ts') ? [path] : [];
  });
}

describe('la clasificación de los renglones', () => {
  it('todo tipo de renglón está clasificado como alquiler, bonificación o cargo ajeno', () => {
    expect(Object.keys(LINE_TYPE_CLASS).sort()).toEqual(Object.values(LineItemType).sort());
    expect(Object.entries(LINE_TYPE_CLASS).filter(([, c]) => c !== 'charge').map(([t]) => t).sort()).toEqual([
      'Ajuste',
      'AjusteRetroactivo',
      'Alquiler',
      'Descuento',
    ]);
  });

  it('todo sourceType que escriben los módulos que arman renglones de la liquidación está clasificado', () => {
    // Los que arman renglones: el generador y las líneas de cargos, boletas, punitorios y correcciones.
    const shared = join(__dirname, '..', '..', '..', '..', '..', 'packages', 'shared', 'src');
    const roots = [
      __dirname,
      join(__dirname, '..', 'services'),
      join(__dirname, '..', 'penalties'),
      join(__dirname, '..', 'charges'),
      join(shared, 'liquidation-builder'),
      join(shared, 'pending-charge'),
      join(shared, 'charge-split'),
    ];
    // La anulación de un cobro escribe movimientos de caja y de la cuenta del locador, no renglones.
    const notLineWriters = new Set(['payment-void.service.ts']);
    const written = new Set<string>();
    for (const file of roots.flatMap(sources).filter((f) => !notLineWriters.has(basename(f)))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/sourceType\s*(?::|===|!==|=)\s*'([A-Za-z]+)'/g)) written.add(m[1]);
    }
    expect(written.size).toBeGreaterThan(5);
    expect([...written].filter((t) => !(t in SOURCE_TYPE_CLASS))).toEqual([]);
  });

  it('un Ajuste o un ajuste retroactivo cargados a mano son alquiler; los de otro módulo, no', () => {
    expect(isRentLine(row('Ajuste', '1', { sourceType: MANUAL_SOURCE }))).toBe(true);
    expect(isRentLine(row('AjusteRetroactivo', '1', { sourceType: MANUAL_SOURCE }))).toBe(true);
    expect(isRentLine(row('Ajuste', '1'))).toBe(true);
    expect(isRentLine(row('AjusteRetroactivo', '1', { sourceType: 'ContractAdjustment' }))).toBe(false);
    expect(isRentLine(row('AjusteRetroactivo', '1', { sourceType: 'PendingCharge' }))).toBe(false);
    expect(natureToKeep({ type: 'Ajuste', sourceType: MANUAL_SOURCE })).toBe('ManualRent');
    for (const type of ['Extra', 'Multa', 'Impuesto', 'Servicio', 'Cargo', 'Honorario']) {
      expect(isRentLine(row(type, '1', { sourceType: MANUAL_SOURCE }))).toBe(false);
    }
  });
});

describe('la naturaleza de un renglón', () => {
  it('la toma de rentOrigin y, en los renglones anteriores a la columna, de cómo los dejaba el generador', () => {
    expect(rentOriginOf(row('Cargo', '1', { rentOrigin: 'Rent', sourceType: MANUAL_SOURCE }))).toBe(RentLineOrigin.Rent);
    expect(rentOriginOf(row('Alquiler', '1'))).toBe(RentLineOrigin.Rent);
    expect(rentOriginOf(row('Alquiler', '1', { sourceType: 'DeferredFirstMonth' }))).toBe(RentLineOrigin.DeferredFirstMonth);
    expect(rentOriginOf(row('Descuento', '1', { sourceType: 'ContractTermsVersion' }))).toBe(RentLineOrigin.ContractDiscount);
    expect(rentOriginOf(row('Alquiler', '1', { sourceType: MANUAL_SOURCE }))).toBeNull();
    expect(rentOriginOf(row('Alquiler', '1', { rentOrigin: 'Otra cosa', sourceType: MANUAL_SOURCE }))).toBeNull();
  });

  it('cuentan el alquiler en cualquier forma, lo que nació del alquiler y las bonificaciones que no vienen de otro módulo', () => {
    expect(isRentLine(row('Alquiler', '1', { sourceType: 'PendingCharge' }))).toBe(true);
    expect(isRentLine(row('Cargo', '1', { rentOrigin: 'Rent', sourceType: MANUAL_SOURCE }))).toBe(true);
    expect(isRentLine(row('Descuento', '1', { sourceType: MANUAL_SOURCE }))).toBe(true);
    expect(isRentLine(row('Descuento', '1', { sourceType: 'ContractAdjustment' }))).toBe(false);
    expect(isRentLine(row('Descuento', '1', { sourceType: 'PendingCharge' }))).toBe(false);
    expect(isRentLine(row('Cargo', '1', { sourceType: MANUAL_SOURCE }))).toBe(false);
    expect(isRentLine(row('Servicio', '1', { sourceType: 'ServiceBillAllocation' }))).toBe(false);
  });

  it('lo cargado a mano como alquiler o bonificación guarda esa naturaleza y una edición no la saca', () => {
    expect(natureToKeep({ type: 'Alquiler', sourceType: MANUAL_SOURCE })).toBe('ManualRent');
    expect(natureToKeep({ type: 'Descuento', sourceType: MANUAL_SOURCE })).toBe('ManualDiscount');
    expect(natureToKeep({ type: 'Cargo', sourceType: MANUAL_SOURCE })).toBeNull();
    expect(natureToKeep({ type: 'Cargo', sourceType: MANUAL_SOURCE, rentOrigin: 'ManualRent' })).toBe('ManualRent');
    expect(natureToKeep({ type: 'Alquiler', sourceType: null })).toBe(RentLineOrigin.Rent);
    expect(natureToKeep({ type: 'Descuento', sourceType: 'ContractAdjustment' })).toBeNull();
    expect(isRentLine(row('Cargo', '1', { sourceType: MANUAL_SOURCE, rentOrigin: 'ManualRent' }))).toBe(true);
    expect(provenanceOf(row('Cargo', '1', { sourceType: MANUAL_SOURCE, rentOrigin: 'ManualRent' }))).toBe('manual');
    expect(entryOf(row('Cargo', '1', { sourceType: MANUAL_SOURCE, rentOrigin: 'ManualRent' }), DEC)).toMatchObject({
      period: '2026-12',
      rentOrigin: null,
    });
  });

  it('distingue el generado, el editado, el cargado a mano y el de otro módulo', () => {
    expect(provenanceOf(row('Alquiler', '1', { rentOrigin: 'Rent' }))).toBe('generated');
    expect(isGeneratedRentLine(row('Alquiler', '1', { rentOrigin: 'Rent' }))).toBe(true);
    expect(provenanceOf(row('Alquiler', '1', { rentOrigin: 'Rent', sourceType: MANUAL_SOURCE }))).toBe('edited');
    expect(isGeneratedRentLine(row('Alquiler', '1', { rentOrigin: 'Rent', sourceType: MANUAL_SOURCE }))).toBe(false);
    expect(provenanceOf(row('Alquiler', '1', { sourceType: MANUAL_SOURCE }))).toBe('manual');
    expect(provenanceOf(row('Alquiler', '1', { sourceType: 'PendingCharge' }))).toBe('other');
  });

  it('el primer mes diferido corresponde al mes anterior; el importe va con dos decimales', () => {
    expect(entryOf(row('Alquiler', '50000', { sourceType: 'DeferredFirstMonth' }), DEC)).toMatchObject({
      period: '2026-11',
      amount: '50000.00',
    });
    expect(entryOf(row('Alquiler', '105060.5'), DEC)).toMatchObject({ period: '2026-12', amount: '105060.50' });
  });

  it('lo esperado sale de los renglones del generador que dependen del alquiler', () => {
    const expected = expectedEntries(
      [
        { type: 'Alquiler' as any, description: 'Alquiler 12/2026', amount: '100000.00', rentOrigin: RentLineOrigin.Rent },
        { type: 'Alquiler' as any, description: 'Alquiler 11/2026', amount: '50000.00', rentOrigin: RentLineOrigin.DeferredFirstMonth },
        { type: 'Cargo' as any, description: 'Reparación', amount: '1.00', rentOrigin: null },
      ],
      DEC,
      'ARS',
    );
    expect(expected.map((e) => [e.type, e.period, e.amount])).toEqual([
      ['Alquiler', '2026-12', '100000.00'],
      ['Alquiler', '2026-11', '50000.00'],
    ]);
  });
});

describe('la comparación como multiconjunto', () => {
  it('coinciden aunque cambien el orden y la descripción', () => {
    const expected = [entry('Alquiler', '40000.00'), entry('Alquiler', '60000.00')];
    const actual = [entry('Alquiler', '60000.00', { description: 'otro texto' }), entry('Alquiler', '40000.00')];
    expect(compareRentLines(expected, actual)).toEqual({ conforming: true, surplus: [], missing: [] });
  });

  it('un alquiler de más sobra; uno de menos falta; uno con otro importe sobra y falta', () => {
    const expected = [entry('Alquiler', '105060.00')];
    expect(compareRentLines(expected, [...expected, entry('Alquiler', '7000.00')]).surplus.map((e) => e.amount)).toEqual(['7000.00']);
    expect(compareRentLines(expected, []).missing.map((e) => e.amount)).toEqual(['105060.00']);
    const edited = compareRentLines(expected, [entry('Alquiler', '99000.00')]);
    expect(edited).toMatchObject({ conforming: false });
    expect(edited.surplus.map((e) => e.amount)).toEqual(['99000.00']);
    expect(edited.missing.map((e) => e.amount)).toEqual(['105060.00']);
  });

  it('las repeticiones cuentan: dos tramos iguales no se cubren con uno', () => {
    const expected = [entry('Alquiler', '50000.00'), entry('Alquiler', '50000.00')];
    const result = compareRentLines(expected, [entry('Alquiler', '50000.00')]);
    expect(result.missing).toHaveLength(1);
    expect(compareRentLines([entry('Alquiler', '50000.00')], expected).surplus).toHaveLength(1);
  });

  it('el tipo, el mes y la moneda cuentan', () => {
    const expected = [entry('Alquiler', '100.00')];
    expect(compareRentLines(expected, [entry('Cargo', '100.00')]).conforming).toBe(false);
    expect(compareRentLines(expected, [entry('Alquiler', '100.00', { period: '2026-11' })]).conforming).toBe(false);
    expect(compareRentLines(expected, [entry('Alquiler', '100.00', { currency: 'USD' })]).conforming).toBe(false);
  });
});

describe('la huella', () => {
  const expected = [entry('Alquiler', '105060.00'), entry('Descuento', '1000.00', { rentOrigin: RentLineOrigin.ContractDiscount })];
  const actual = [...expected, entry('Alquiler', '7000.00', { provenance: 'manual', rentOrigin: null })];
  const base = rentFingerprint(expected, actual);

  it('es determinista y no depende del orden, la descripción, el id ni el origen', () => {
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(rentFingerprint([...expected].reverse(), [...actual].reverse())).toBe(base);
    const relabeled = actual.map((e) => ({ ...e, description: 'x', lineItemId: 'otro', provenance: 'edited' as const }));
    expect(rentFingerprint(expected, relabeled)).toBe(base);
  });

  it('cambia con cada campo que cuenta, en lo esperado y en lo que hay', () => {
    const variants: [RentEntry[], RentEntry[]][] = [
      [expected, [...actual.slice(0, 2), { ...actual[2], amount: '7000.01' }]],
      [expected, [...actual.slice(0, 2), { ...actual[2], type: 'Cargo' }]],
      [expected, [...actual.slice(0, 2), { ...actual[2], period: '2026-11' }]],
      [expected, [...actual.slice(0, 2), { ...actual[2], currency: 'USD' }]],
      [expected, actual.slice(0, 2)],
      [[{ ...expected[0], amount: '110000.00' }, expected[1]], actual],
      [expected.slice(0, 1), actual],
    ];
    for (const [e, a] of variants) expect(rentFingerprint(e, a)).not.toBe(base);
  });

  it('lo mismo en el lado esperado y en el actual no se confunde', () => {
    expect(rentFingerprint([entry('Alquiler', '1.00')], [])).not.toBe(rentFingerprint([], [entry('Alquiler', '1.00')]));
  });

  it('la huella de lo esperado sola y la de los renglones con su id', () => {
    expect(expectedHash(expected)).toBe(expectedHash([...expected].reverse()));
    expect(expectedHash(expected)).not.toBe(expectedHash(expected.slice(0, 1)));
    const lines = [row('Alquiler', '1'), row('Cargo', '2')];
    expect(linesHash(lines)).toBe(linesHash([...lines].reverse()));
    expect(linesHash(lines)).not.toBe(linesHash([lines[0], { ...lines[1], amount: '3' }]));
    expect(linesHash(lines)).not.toBe(linesHash([lines[0], { ...lines[1], id: 'otro' }]));
  });
});

describe('el estado del borrador', () => {
  const lines = [
    row('Alquiler', '105060', { rentOrigin: 'Rent' }),
    row('Cargo', '5000', { sourceType: MANUAL_SOURCE }),
    row('Alquiler', '7000', { sourceType: MANUAL_SOURCE }),
  ];
  const expected = [entry('Alquiler', '105060.00')];
  const state = rentStateOf({ period: DEC, lines, expected, contractBillsPeriod: true });

  it('trae lo que hay, lo que sobra, el total actual y el que queda al restablecer', () => {
    expect(actualEntries(lines, DEC)).toHaveLength(2);
    expect(state.comparison.surplus.map((e) => [e.amount, e.provenance])).toEqual([['7000.00', 'manual']]);
    expect(state.currentTotal).toBe('117060.00');
    expect(state.restoredTotal).toBe('110060.00');
  });

  it('una confirmación vale solo para la huella confirmada', () => {
    expect(isApprovable({}, state)).toBe(false);
    expect(isApprovable({ rentConfirmationHash: state.fingerprint }, state)).toBe(true);
    expect(isApprovable({ rentConfirmationHash: 'f'.repeat(64) }, state)).toBe(false);
    const conforming = rentStateOf({ period: DEC, lines: lines.slice(0, 2), expected, contractBillsPeriod: true });
    expect(isApprovable({}, conforming)).toBe(true);
  });

  it('la vista lleva la confirmación con quién, cuándo, el motivo y si sigue vigente', () => {
    const at = new Date('2026-11-29T10:00:00.000Z');
    const view = rentCheckView(
      { rentConfirmationHash: state.fingerprint, rentConfirmationReason: 'pactado', rentConfirmedById: 'u-1', rentConfirmedAt: at },
      state,
      [{ id: 'u-1', firstName: 'Lía', lastName: 'Pérez' }],
    );
    expect(view).toMatchObject({
      conforming: false,
      approvable: true,
      confirmation: { valid: true, reason: 'pactado', confirmedAt: at, confirmedBy: { id: 'u-1', name: 'Lía Pérez' } },
    });
    expect(rentCheckView({ rentConfirmationHash: 'a'.repeat(64), rentConfirmedById: 'u-9' }, state).confirmation).toMatchObject({
      valid: false,
      confirmedBy: { id: 'u-9', name: null },
    });
    expect(rentCheckView({}, state).confirmation).toBeNull();
  });

  it('con otra moneda en el contrato no se aprueba ni con confirmación; una comprobación fallida tampoco', () => {
    const mismatch = rentStateOf({ period: DEC, lines, expected, contractBillsPeriod: true, currencyMismatch: true });
    expect(isApprovable({ rentConfirmationHash: mismatch.fingerprint }, mismatch)).toBe(false);
    expect(rentCheckView({}, mismatch)).toMatchObject({ conforming: false, approvable: false, currencyMismatch: true });
    expect(failedRentCheckView()).toMatchObject({ checkFailed: true, approvable: false, conforming: false });
  });
});
