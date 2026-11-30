import {
  connectionLines,
  formatRentMaintenanceReport,
  formatTenantList,
  parseRentMaintenanceArgs,
  resultLine,
  resultName,
  runRentMaintenance,
  totalsOf,
  type MaintenanceResult,
  type RentMaintenanceDeps,
} from './rent-maintenance';
import { readOnlyUrl, rentMaintenanceCli, runRentMaintenanceCommand, serverOf } from './rent-maintenance.cli';

const result = (o: Partial<MaintenanceResult> = {}): MaintenanceResult => ({
  dryRun: true,
  candidates: 0,
  refreshed: 0,
  adopted: 0,
  unchanged: 0,
  skipped: 0,
  failed: [],
  skippedDrafts: [],
  changes: [],
  emittedNotConforming: [],
  manualRentCharges: [],
  nextDifferences: [],
  toReview: [],
  ...o,
});

function deps(results: Record<string, MaintenanceResult | Error>): RentMaintenanceDeps & { calls: { tenantId: string; body: unknown }[] } {
  const calls: { tenantId: string; body: unknown }[] = [];
  let current = '';
  return {
    calls,
    listTenants: async (tenantId) =>
      [
        { id: 't1', name: 'Uno', isActive: true },
        { id: 't2', name: 'Dos', isActive: true },
      ].filter((t) => !tenantId || t.id === tenantId),
    inTenant: async (tenantId, fn) => {
      current = tenantId;
      return fn();
    },
    recalculateDrafts: async (body) => {
      calls.push({ tenantId: current, body });
      const r = results[current];
      if (r instanceof Error) throw r;
      return r;
    },
    propertiesOf: async (ids) => ids.map((id) => ({ id, property: { title: `Casa ${id}` } })),
  };
}

describe('mantenimiento de alquileres: el comando de operación', () => {
  it('CP-3218 — las opciones: prueba por defecto, aplicar explícito y los errores de uso', () => {
    expect(parseRentMaintenanceArgs([])).toEqual({ tenantId: null, base: null, apply: false, json: false, list: false, help: false });
    expect(parseRentMaintenanceArgs(['--inmobiliaria', 't1', '--aplicar', '--json'])).toMatchObject({ tenantId: 't1', apply: true, json: true });
    expect(parseRentMaintenanceArgs(['--listar'])).toMatchObject({ list: true });
    expect(parseRentMaintenanceArgs(['-h'])).toMatchObject({ help: true });
    expect(() => parseRentMaintenanceArgs(['--inmobiliaria'])).toThrow('--inmobiliaria necesita el id');
    expect(() => parseRentMaintenanceArgs(['--inmobiliaria', '--aplicar'])).toThrow('--inmobiliaria necesita el id');
    expect(() => parseRentMaintenanceArgs(['--dry-run=false'])).toThrow('Opción desconocida: --dry-run=false');
  });

  it('CP-3218 — corre en cada inmobiliaria con dryRun según la opción; una que falla se informa y no corta a las demás', async () => {
    const d = deps({ t1: new Error('sin conexión'), t2: result({ candidates: 1 }) });
    const report = await runRentMaintenance(d, parseRentMaintenanceArgs([]), new Date('2026-11-30T12:00:00.000Z'));
    expect(d.calls).toEqual([
      { tenantId: 't1', body: { dryRun: true } },
      { tenantId: 't2', body: { dryRun: true } },
    ]);
    expect(report.totals).toMatchObject({ tenants: 2, failedTenants: 1 });
    expect(formatRentMaintenanceReport(report)).toContain('ERROR: sin conexión');
    const applied = await runRentMaintenance(deps({ t1: result() }), parseRentMaintenanceArgs(['--inmobiliaria', 't1', '--aplicar']));
    expect(applied.dryRun).toBe(false);
    await expect(runRentMaintenance(deps({}), parseRentMaintenanceArgs(['--inmobiliaria', 'nada']))).rejects.toThrow('No existe la inmobiliaria nada');
  });

  it('CP-3219 — el informe: cada lista con contrato, dirección, mes e importes, y los totales', async () => {
    const r = result({
      candidates: 3,
      refreshed: 1,
      adopted: 1,
      skipped: 1,
      failed: [{ id: 'l9', error: 'RENT_CHECK_FAILED' }],
      skippedDrafts: [{ id: 'l1', contractId: 'c1', period: '2026-12', reason: 'NOT_BILLED', detail: 'el contrato ya no liquida ese mes' }],
      changes: [{ id: 'l2', contractId: 'c2', period: '2026-12', totalBefore: '100.00', totalAfter: '110.00' }],
      emittedNotConforming: [{ id: 'l3', contractId: 'c3', period: '2026-11', status: 'Enviada', currentTotal: '90.00', restoredTotal: null }],
      manualRentCharges: [{ id: 'k1', contractId: null, amount: '5.00', status: 'Pendiente', description: 'a mano' }],
      nextDifferences: [{ contractId: 'c1', billedIn: '2027-02', period: '2027-01', amount: '510.00', expected: '105060.00', base: '104550.00', charged: '0.00', adjustmentId: 'a1', liquidacionId: 'l4' }],
      toReview: [
        {
          kind: 'LEGACY_MONTH',
          contractId: 'c4',
          period: '2026-05',
          status: 'Enviada',
          issuedAt: '2026-08-12T15:00:00.000Z',
          emitted: '550000.00',
          expectedNow: '642159.36',
          generatedThen: '550000.00',
          collectedBefore: '0.00',
          suggested: '92159.36',
          provisionalRent: null,
          lateAdjustments: [{ id: 'a5', adjustmentDate: '2026-05-01T00:00:00.000Z', newAmount: '642159.36', appliedAt: '2026-10-29T10:00:00.000Z' }],
          alreadyCollected: [],
          possible: [{ kind: 'charge' }],
        },
        {
          kind: 'LEGACY_MONTH',
          contractId: 'c4',
          period: '2026-06',
          status: 'Enviada',
          issuedAt: '2026-08-12T15:00:00.000Z',
          emitted: '104550.00',
          expectedNow: '105060.00',
          generatedThen: '104550.00',
          collectedBefore: '510.00',
          suggested: '0.00',
          provisionalRent: '104550',
          officialRent: '105060',
          provisionalAppliedAt: '2026-06-01T10:00:00.000Z',
          officialAppliedAt: '2026-07-15T10:00:00.000Z',
          lateAdjustments: [],
          alreadyCollected: [{ kind: 'line' }],
          possible: [],
          coveredByOld: true,
        },
        { kind: 'ADJUSTMENT_PREVIEW_FAILED', contractId: 'c5', period: '2027-02', detail: '2027-02: MISSING_INDEX_DATA' },
      ],
    });
    const report = await runRentMaintenance(deps({ t1: r, t2: result() }), parseRentMaintenanceArgs([]), new Date('2026-11-30T12:00:00.000Z'));
    const text = formatRentMaintenanceReport(report);
    expect(text).toContain('Mantenimiento de alquileres — PRUEBA (no escribió nada) — 2026-11-30T12:00:00.000Z');
    expect(text).toContain('Borradores: 3 (cambiarían 1, se anota la huella 1, ya coinciden 0, omitidos 1, fallaron 1)');
    expect(text).toContain('- omitido l1 · contrato c1 · Casa c1 · mes 2026-12 · NOT_BILLED: el contrato ya no liquida ese mes');
    expect(text).toContain('- falló l9: RENT_CHECK_FAILED');
    expect(text).toContain('- liquidación l2 · contrato c2 · Casa c2 · mes 2026-12 · total 100.00 -> 110.00');
    expect(text).toContain('- liquidación l3 · contrato c3 · Casa c3 · mes 2026-11 · Enviada · emitido 90.00 · por contrato —');
    expect(text).toContain('- cargo k1 · contrato sin contrato · 5.00 · Pendiente · a mano');
    expect(text).toContain('- contrato c1 · Casa c1 · mes 2027-01 · se cobraría en 2027-02 · importe 510.00 (corresponde 105060.00 − base 104550.00 − ya cobrado 0.00) · ajuste a1 · liquidación l4');
    expect(text).toContain(
      '- LEGACY_MONTH · contrato c4 · Casa c4 · mes 2026-05 · Enviada · emitida el 2026-08-12 · emitido 550000.00 · corresponde 642159.36 (se generaba 550000.00) · ya cobrado 0.00 · sugerido 92159.36 · motivo: ajuste aplicado después de emitir (2026-05-01 a 642159.36, aplicado el 2026-10-29); 1 importe(s) del mecanismo anterior que podrían ser de este mes (no descontados)',
    );
    expect(text).toContain('provisorio aplicado el 2026-06-01, definitivo el 2026-07-15 · motivo: provisorio 104550 corregido a 105060; 1 importe(s) del mecanismo anterior ya descontado(s); se puede saldar en 0');
    expect(text).toContain('- ADJUSTMENT_PREVIEW_FAILED · contrato c5 · Casa c5 · mes 2027-02 · 2027-02: MISSING_INDEX_DATA');
    expect(text).toContain('Total sugerido de los LEGACY_MONTH: 92159.36');
    // La otra inmobiliaria: un nextDifferences vacío se dice, no queda en blanco.
    expect(text).toContain('Próxima generación (nextDifferences): ninguna diferencia. Es un resultado válido');
    expect(totalsOf(report.tenants)).toEqual({
      tenants: 2,
      failedTenants: 0,
      nextDifferences: { count: 1, amount: '510.00' },
      legacyMonths: { count: 2, contracts: 1, suggested: '92159.36' },
      previewFailed: 1,
      emittedNotConforming: 1,
      manualRentCharges: 1,
      skippedDrafts: 1,
    });
    expect(text).toContain('LEGACY_MONTH: 2 en 1 contratos, total sugerido 92159.36');
  });

  it('CP-3219 — la lista de inmobiliarias y una inactiva o sin dirección', async () => {
    expect(formatTenantList([{ id: 't1', name: 'Uno', isActive: true }, { id: 't2', name: 'Dos', isActive: false }])).toBe('t1\tactiva\tUno\nt2\tinactiva\tDos\n');
    const d = deps({ t9: result({ nextDifferences: [{ contractId: 'c1', billedIn: '2027-02', period: '2027-01', amount: '1.00', expected: '1.00', base: null, charged: '0.00', adjustmentId: 'a1', liquidacionId: null }] }) });
    d.listTenants = async () => [{ id: 't9', name: 'Nueve', isActive: false }];
    d.propertiesOf = async () => [];
    const text = formatRentMaintenanceReport(await runRentMaintenance(d, parseRentMaintenanceArgs(['--inmobiliaria', 't9'])));
    expect(text).toContain('== Inmobiliaria «Nueve» (t9) [inactiva]');
    expect(text).toContain('- contrato c1 · sin dirección · mes 2027-01 · se cobraría en 2027-02 · importe 1.00 (corresponde 1.00 − base — − ya cobrado 0.00) · ajuste a1 · liquidación —');
  });

  it('CP-3234 — la URL de la prueba abre la sesión en solo lectura y conserva las demás opciones', () => {
    expect(readOnlyUrl('postgresql://u:p@db:5432/realfy')).toBe('postgresql://u:p@db:5432/realfy?options=-c%20default_transaction_read_only%3Don');
    expect(readOnlyUrl('postgresql://u:p@db:5432/realfy?schema=public')).toBe('postgresql://u:p@db:5432/realfy?schema=public&options=-c%20default_transaction_read_only%3Don');
    expect(readOnlyUrl('postgresql://u:p@db/realfy?options=-c%20statement_timeout%3D5000')).toBe(
      'postgresql://u:p@db/realfy?options=-c%20statement_timeout%3D5000%20-c%20default_transaction_read_only%3Don',
    );
  });

  it('CP-3235 — de la URL de conexión solo sale el servidor y el puerto, nunca el usuario ni la clave', () => {
    const url = 'postgresql://usuario_centinela_7f3a:clave_centinela_91be@db.interno.example:6543/realfy_e2e?sslmode=require';
    expect(serverOf(url)).toEqual({ host: 'db.interno.example', port: '6543' });
    expect(serverOf('postgresql://usuario_centinela_7f3a:clave_centinela_91be@db.interno.example/realfy')).toEqual({ host: 'db.interno.example', port: '5432' });
    expect(serverOf('no es una url')).toEqual({ host: 'desconocido', port: '5432' });
    const line = connectionLines({ ...serverOf(url), database: 'realfy_e2e', readOnly: true, tenants: 1, activeTenants: 1, contracts: 1, codeMigration: null, dbMigration: null, deployment: null, commit: null }).join('\n');
    expect(line).toMatch(/^Base: db\.interno\.example:6543\/realfy_e2e · sesión de solo lectura$/m);
    expect(line).not.toContain('centinela');
  });

  it('CP-3235 — --base se lee como opción con valor', () => {
    expect(parseRentMaintenanceArgs(['--aplicar', '--base', 'realfy'])).toMatchObject({ apply: true, base: 'realfy' });
    expect(() => parseRentMaintenanceArgs(['--aplicar', '--base'])).toThrow('--base necesita el nombre de la base');
    const c = { host: 'db', port: '5432', database: 'realfy', readOnly: true, tenants: 3, activeTenants: 2, contracts: 9, codeMigration: '20261130000000_b', dbMigration: '20261129000000_a', deployment: null, commit: null };
    expect(connectionLines(c)).toEqual([
      'Base: db:5432/realfy · sesión de solo lectura',
      'Ve: 3 inmobiliarias (2 activas) y 9 contratos',
      'Versión: última migración del código 20261130000000_b · última aplicada en la base 20261129000000_a · despliegue — · commit no informado',
      'ATENCIÓN: la última migración de la base no es la del código: ¿es la base y la versión que corresponden?',
    ]);
    expect(connectionLines({ ...c, readOnly: false, dbMigration: c.codeMigration, deployment: 'd1', commit: 'abc' })).toHaveLength(3);
  });

  it('CP-3470 — toda salida en texto termina en una línea RESULTADO que dice cómo terminó, porque railway ssh no devuelve el código', async () => {
    expect(resultName(0)).toBe('OK');
    expect(resultName(1)).toBe('CON_FALLAS');
    expect(resultName(2)).toBe('ERROR');
    expect(resultLine(0)).toBe('RESULTADO: OK');
    expect(resultLine(1)).toBe('RESULTADO: CON_FALLAS (alguna inmobiliaria falló: ver su sección)');
    expect(resultLine(2)).toBe('RESULTADO: ERROR (no se hizo nada)');

    const run = async (...argv: string[]) => {
      let out = '';
      const code = await runRentMaintenanceCommand({} as never, argv, (text) => (out += text));
      return { code, last: out.trimEnd().split('\n').at(-1), out };
    };
    // Un error de uso sale con 2 y lo dice en la última línea (un 2 llega como 1 por railway ssh).
    expect(await run('--opcion-que-no-existe')).toMatchObject({ code: 2, last: 'RESULTADO: ERROR (no se hizo nada)' });
    expect(await run('--ayuda')).toMatchObject({ code: 0, last: 'RESULTADO: OK' });
  });

  it('CP-3470 — sin DATABASE_URL el comando sale con 2 y termina en RESULTADO: ERROR', async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      let out = '';
      expect(await rentMaintenanceCli([], (text) => (out += text))).toBe(2);
      expect(out).toContain('Falta DATABASE_URL');
      expect(out.trimEnd().split('\n').at(-1)).toBe('RESULTADO: ERROR (no se hizo nada)');
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
  });
});
