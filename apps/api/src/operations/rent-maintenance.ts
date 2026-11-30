import { Money, propertyLabel } from '@realfy/shared';

/**
 * Comando de operación del mantenimiento de alquileres (`POST /liquidaciones/maintenance/recalculate-drafts`)
 * para quien despliega: corre el MISMO mantenimiento que el endpoint, con acceso a la base y a la
 * configuración de la API y sin credenciales de usuario, para todas las inmobiliarias activas o para una,
 * y escribe un informe legible. Por defecto es una prueba (no escribe nada); aplicar exige `--aplicar`.
 *
 *   node dist/main mantenimiento-alquileres [--inmobiliaria <id>] [--aplicar --base <nombre>] [--json] [--listar]
 *
 * En prueba abre la base en una sesión de solo lectura (cualquier escritura falla). Empieza diciendo a qué
 * base se conectó (sin usuario ni clave), cuántas inmobiliarias y contratos ve y qué versión corre. La
 * salida no lleva datos personales: identifica cada contrato por su id y la dirección de la propiedad.
 */
export const RENT_MAINTENANCE_COMMAND = 'mantenimiento-alquileres';

export const RENT_MAINTENANCE_USAGE = `Uso: node dist/main ${RENT_MAINTENANCE_COMMAND} [opciones]

Corre el mantenimiento de alquileres (el mismo de POST /api/liquidaciones/maintenance/recalculate-drafts)
en todas las inmobiliarias activas, o en una, e imprime el informe. Por defecto es una PRUEBA: abre la base
en solo lectura y no escribe nada. Usa solo DATABASE_URL (no lee ningún archivo .env).

  --inmobiliaria <id>  solo esa inmobiliaria (el id sale de --listar)
  --listar             lista las inmobiliarias (id, nombre, activa) y termina
  --json               el informe completo en JSON en lugar de texto
  --aplicar            aplica el recálculo de los borradores (escribe; deja la auditoría de siempre)
  --base <nombre>      con --aplicar, obligatorio: el nombre de la base a la que se conecta (lo dice la prueba)
  --ayuda              esta ayuda`;

export interface RentMaintenanceOptions {
  tenantId: string | null;
  /** Con `--aplicar`: el nombre de la base que quien lo corre espera (tiene que coincidir con la conectada). */
  base: string | null;
  apply: boolean;
  json: boolean;
  list: boolean;
  help: boolean;
}

/** Lee las opciones; una opción desconocida o sin valor es un error de uso. */
export function parseRentMaintenanceArgs(argv: string[]): RentMaintenanceOptions {
  const options: RentMaintenanceOptions = { tenantId: null, base: null, apply: false, json: false, list: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--aplicar') options.apply = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--listar') options.list = true;
    else if (arg === '--ayuda' || arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--inmobiliaria' || arg === '--base') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(arg === '--base' ? '--base necesita el nombre de la base' : '--inmobiliaria necesita el id de la inmobiliaria');
      if (arg === '--base') options.base = value;
      else options.tenantId = value;
    } else throw new Error(`Opción desconocida: ${arg}`);
  }
  return options;
}

/** Lo que devuelve el mantenimiento (`recalculateDrafts`), en la parte que usa el informe. */
export interface MaintenanceResult {
  dryRun: boolean;
  candidates: number;
  refreshed: number;
  adopted: number;
  unchanged: number;
  skipped: number;
  failed: { id: string; error: string }[];
  skippedDrafts: { id: string; contractId: string | null; period: string | null; reason: string; detail: string }[];
  changes: { id: string; contractId: string; period: string; totalBefore: string; totalAfter: string }[];
  emittedNotConforming: { id: string; contractId: string; period: string; status: string; currentTotal: string; restoredTotal: string | null }[];
  manualRentCharges: { id: string; contractId: string | null; amount: unknown; status: string; description: string }[];
  nextDifferences: {
    contractId: string;
    billedIn: string;
    period: string;
    amount: string;
    expected: string;
    base: string | null;
    charged: string;
    adjustmentId: string;
    liquidacionId: string | null;
  }[];
  toReview: any[];
}

export interface TenantRow {
  id: string;
  name: string;
  isActive: boolean;
}

export interface TenantReport {
  tenant: TenantRow;
  result: MaintenanceResult | null;
  /** Dirección de la propiedad de cada contrato que figura en el informe. */
  properties: Record<string, string>;
  error?: string;
}

/** A qué base se conectó el comando y qué versión corre (sin usuario ni clave). */
export interface ConnectionInfo {
  host: string;
  port: string;
  database: string;
  readOnly: boolean;
  tenants: number;
  activeTenants: number;
  contracts: number;
  codeMigration: string | null;
  dbMigration: string | null;
  deployment: string | null;
  commit: string | null;
}

export function connectionLines(c: ConnectionInfo): string[] {
  const lines = [
    `Base: ${c.host}:${c.port}/${c.database} · ${c.readOnly ? 'sesión de solo lectura' : 'sesión con escritura'}`,
    `Ve: ${c.tenants} inmobiliarias (${c.activeTenants} activas) y ${c.contracts} contratos`,
    `Versión: última migración del código ${c.codeMigration ?? 'desconocida'} · última aplicada en la base ${c.dbMigration ?? 'ninguna'} · despliegue ${c.deployment ?? '—'} · commit ${c.commit ?? 'no informado'}`,
  ];
  if (c.codeMigration && c.dbMigration && c.codeMigration !== c.dbMigration) {
    lines.push('ATENCIÓN: la última migración de la base no es la del código: ¿es la base y la versión que corresponden?');
  }
  return lines;
}

export interface RentMaintenanceReport {
  connection?: ConnectionInfo;
  dryRun: boolean;
  ranAt: string;
  tenants: TenantReport[];
  totals: RentMaintenanceTotals;
}

export interface RentMaintenanceTotals {
  tenants: number;
  failedTenants: number;
  nextDifferences: { count: number; amount: string };
  legacyMonths: { count: number; contracts: number; suggested: string };
  previewFailed: number;
  emittedNotConforming: number;
  manualRentCharges: number;
  skippedDrafts: number;
}

/** Todo lo que necesita el comando de la aplicación: así la prueba lo corre con su propio contexto. */
export interface RentMaintenanceDeps {
  listTenants(tenantId: string | null): Promise<TenantRow[]>;
  /** Corre `fn` dentro del contexto de la inmobiliaria (como los procesos programados). */
  inTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T>;
  recalculateDrafts(body: { dryRun: boolean }): Promise<MaintenanceResult>;
  /** Las propiedades de esos contratos (de la inmobiliaria del contexto). */
  propertiesOf(contractIds: string[]): Promise<{ id: string; property: any }[]>;
}

const sum = (values: string[]) => values.reduce((acc, v) => acc.plus(v), new Money(0)).toFixed(2);

/** Los contratos que nombra el resultado, para buscar su dirección. */
function contractsIn(result: MaintenanceResult): string[] {
  const ids = [
    ...result.nextDifferences.map((d) => d.contractId),
    ...result.toReview.map((r) => r.contractId),
    ...result.changes.map((c) => c.contractId),
    ...result.emittedNotConforming.map((e) => e.contractId),
    ...result.skippedDrafts.map((s) => s.contractId),
    ...result.manualRentCharges.map((c) => c.contractId),
  ];
  return [...new Set(ids.filter((id): id is string => !!id))];
}

export function totalsOf(tenants: TenantReport[]): RentMaintenanceTotals {
  const ok = tenants.filter((t) => t.result).map((t) => t.result!);
  const legacy = ok.flatMap((r) => r.toReview.filter((x) => x.kind === 'LEGACY_MONTH'));
  return {
    tenants: tenants.length,
    failedTenants: tenants.filter((t) => t.error).length,
    nextDifferences: { count: ok.reduce((n, r) => n + r.nextDifferences.length, 0), amount: sum(ok.flatMap((r) => r.nextDifferences.map((d) => d.amount))) },
    legacyMonths: { count: legacy.length, contracts: new Set(legacy.map((x) => x.contractId)).size, suggested: sum(legacy.map((x) => x.suggested)) },
    previewFailed: ok.reduce((n, r) => n + r.toReview.filter((x) => x.kind === 'ADJUSTMENT_PREVIEW_FAILED').length, 0),
    emittedNotConforming: ok.reduce((n, r) => n + r.emittedNotConforming.length, 0),
    manualRentCharges: ok.reduce((n, r) => n + r.manualRentCharges.length, 0),
    skippedDrafts: ok.reduce((n, r) => n + r.skippedDrafts.length, 0),
  };
}

/** Corre el mantenimiento en cada inmobiliaria; una que falla se informa y no corta a las demás. */
export async function runRentMaintenance(deps: RentMaintenanceDeps, options: RentMaintenanceOptions, now: Date = new Date()): Promise<RentMaintenanceReport> {
  const tenants = await deps.listTenants(options.tenantId);
  if (options.tenantId && tenants.length === 0) throw new Error(`No existe la inmobiliaria ${options.tenantId}`);
  const reports: TenantReport[] = [];
  for (const tenant of tenants) {
    try {
      reports.push(
        await deps.inTenant(tenant.id, async () => {
          const result = await deps.recalculateDrafts({ dryRun: !options.apply });
          const rows = await deps.propertiesOf(contractsIn(result));
          return { tenant, result, properties: Object.fromEntries(rows.map((r) => [r.id, propertyLabel(r.property)])) };
        }),
      );
    } catch (err) {
      reports.push({ tenant, result: null, properties: {}, error: (err as Error).message });
    }
  }
  return { dryRun: !options.apply, ranAt: now.toISOString(), tenants: reports, totals: totalsOf(reports) };
}

const day = (value: unknown) => (value ? new Date(value as string).toISOString().slice(0, 10) : '—');

function legacyReason(item: any): string {
  const parts: string[] = [];
  if (item.provisionalRent) parts.push(`provisorio ${item.provisionalRent} corregido a ${item.officialRent}`);
  if (item.lateAdjustments?.length) parts.push(`ajuste aplicado después de emitir (${item.lateAdjustments.map((a: any) => `${day(a.adjustmentDate)} a ${a.newAmount}, aplicado el ${day(a.appliedAt)}`).join('; ')})`);
  if (item.alreadyCollected?.length) parts.push(`${item.alreadyCollected.length} importe(s) del mecanismo anterior ya descontado(s)`);
  if (item.possible?.length) parts.push(`${item.possible.length} importe(s) del mecanismo anterior que podrían ser de este mes (no descontados)`);
  if (item.coveredByOld) parts.push('se puede saldar en 0');
  return parts.join('; ');
}

function tenantSection(t: TenantReport): string[] {
  const lines = [`== Inmobiliaria «${t.tenant.name}» (${t.tenant.id})${t.tenant.isActive ? '' : ' [inactiva]'}`];
  if (!t.result) return [...lines, `   ERROR: ${t.error}`, ''];
  const r = t.result;
  const where = (contractId: string | null) => (contractId ? `${contractId} · ${t.properties[contractId] || 'sin dirección'}` : 'sin contrato');

  lines.push(`   Borradores: ${r.candidates} (cambiarían ${r.refreshed}, se anota la huella ${r.adopted}, ya coinciden ${r.unchanged}, omitidos ${r.skipped}, fallaron ${r.failed.length})`);
  for (const s of r.skippedDrafts) lines.push(`   - omitido ${s.id} · contrato ${where(s.contractId)} · mes ${s.period ?? '—'} · ${s.reason}: ${s.detail}`);
  for (const f of r.failed) lines.push(`   - falló ${f.id}: ${f.error}`);

  lines.push(`   Cambios en borradores (changes): ${r.changes.length === 0 ? 'ninguno' : r.changes.length}`);
  for (const c of r.changes) lines.push(`   - liquidación ${c.id} · contrato ${where(c.contractId)} · mes ${c.period} · total ${c.totalBefore} -> ${c.totalAfter}`);

  lines.push(`   Emitidas que no coinciden con el contrato (emittedNotConforming): ${r.emittedNotConforming.length === 0 ? 'ninguna' : r.emittedNotConforming.length}`);
  for (const e of r.emittedNotConforming) lines.push(`   - liquidación ${e.id} · contrato ${where(e.contractId)} · mes ${e.period} · ${e.status} · emitido ${e.currentTotal} · por contrato ${e.restoredTotal ?? '—'}`);

  lines.push(`   Cargos de ajuste retroactivo cargados a mano (manualRentCharges): ${r.manualRentCharges.length === 0 ? 'ninguno' : r.manualRentCharges.length}`);
  for (const c of r.manualRentCharges) lines.push(`   - cargo ${c.id} · contrato ${where(c.contractId)} · ${String(c.amount)} · ${c.status} · ${c.description}`);

  if (r.nextDifferences.length === 0) {
    lines.push('   Próxima generación (nextDifferences): ninguna diferencia. Es un resultado válido: la próxima generación no agrega ninguna corrección de provisorios.');
  } else {
    lines.push(`   Próxima generación (nextDifferences): ${r.nextDifferences.length}, total ${sum(r.nextDifferences.map((d) => d.amount))}`);
    for (const d of r.nextDifferences) {
      lines.push(`   - contrato ${where(d.contractId)} · mes ${d.period} · se cobraría en ${d.billedIn} · importe ${d.amount} (corresponde ${d.expected} − base ${d.base ?? '—'} − ya cobrado ${d.charged}) · ajuste ${d.adjustmentId} · liquidación ${d.liquidacionId ?? '—'}`);
    }
  }

  const legacy = r.toReview.filter((x) => x.kind === 'LEGACY_MONTH');
  const failedPreview = r.toReview.filter((x) => x.kind === 'ADJUSTMENT_PREVIEW_FAILED');
  lines.push(`   A revisar a mano (toReview): ${legacy.length} LEGACY_MONTH, ${failedPreview.length} ADJUSTMENT_PREVIEW_FAILED`);
  for (const x of legacy) {
    lines.push(
      `   - LEGACY_MONTH · contrato ${where(x.contractId)} · mes ${x.period} · ${x.status} · emitida el ${day(x.issuedAt)} · emitido ${x.emitted} · corresponde ${x.expectedNow} (se generaba ${x.generatedThen}) · ya cobrado ${x.collectedBefore} · sugerido ${x.suggested}${x.provisionalAppliedAt ? ` · provisorio aplicado el ${day(x.provisionalAppliedAt)}, definitivo el ${day(x.officialAppliedAt)}` : ''} · motivo: ${legacyReason(x)}`,
    );
  }
  for (const x of failedPreview) lines.push(`   - ADJUSTMENT_PREVIEW_FAILED · contrato ${where(x.contractId)} · mes ${x.period} · ${x.detail}`);
  if (legacy.length > 0) lines.push(`   Total sugerido de los LEGACY_MONTH: ${sum(legacy.map((x) => x.suggested))} (una sugerencia: lo decide Admin o Gerente en la pestaña Ajustes de cada contrato)`);
  lines.push('');
  return lines;
}

/** Cómo se llama cada código de salida del comando: 0 bien, 1 alguna inmobiliaria falló, 2 no se hizo nada. */
export function resultName(code: number): 'OK' | 'CON_FALLAS' | 'ERROR' {
  if (code === 0) return 'OK';
  return code === 1 ? 'CON_FALLAS' : 'ERROR';
}

/**
 * La última línea de toda salida en texto. `railway ssh` no devuelve el código del comando (un 2 llega como 1),
 * así que el resultado se lee de acá y no del código.
 */
export function resultLine(code: number): string {
  const name = resultName(code);
  const detail = { OK: '', CON_FALLAS: ' (alguna inmobiliaria falló: ver su sección)', ERROR: ' (no se hizo nada)' }[name];
  return `RESULTADO: ${name}${detail}`;
}

/** El informe legible: por inmobiliaria y, al final, los totales. */
export function formatRentMaintenanceReport(report: RentMaintenanceReport): string {
  const mode = report.dryRun ? 'PRUEBA (no escribió nada)' : 'APLICADO (recalculó los borradores)';
  const t = report.totals;
  return [
    `Mantenimiento de alquileres — ${mode} — ${report.ranAt}`,
    ...(report.connection ? connectionLines(report.connection) : []),
    'Vale para hoy: el proceso de las 07:00 crea definitivos y cambia nextDifferences; repetirlo antes de aprobar lo generado después de un definitivo nuevo.',
    '',
    ...report.tenants.flatMap(tenantSection),
    '== Totales',
    `   Inmobiliarias: ${t.tenants} (con error: ${t.failedTenants})`,
    `   nextDifferences: ${t.nextDifferences.count}, total ${t.nextDifferences.amount}`,
    `   LEGACY_MONTH: ${t.legacyMonths.count} en ${t.legacyMonths.contracts} contratos, total sugerido ${t.legacyMonths.suggested}`,
    `   ADJUSTMENT_PREVIEW_FAILED: ${t.previewFailed} · emittedNotConforming: ${t.emittedNotConforming} · manualRentCharges: ${t.manualRentCharges} · borradores omitidos: ${t.skippedDrafts}`,
    '',
  ].join('\n');
}

export function formatTenantList(tenants: TenantRow[]): string {
  return [...tenants.map((t) => `${t.id}\t${t.isActive ? 'activa' : 'inactiva'}\t${t.name}`), ''].join('\n');
}
