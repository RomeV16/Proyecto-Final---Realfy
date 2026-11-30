import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COUNT,
  EXCHANGE_RATE_SPEC,
  INDEX_VALUE,
  INVOICE_QUANTITY,
  INVOICE_UNIT_PRICE,
  MONEY,
  MONEY_POSITIVE,
  MONEY_SIGNED,
  PERCENT,
  PERCENT_4,
  PERCENT_OPEN,
  QUANTITY_3,
  RATE,
  WHOLE,
  readAmount,
  type AmountSpec,
} from '@/lib/amount-input';
import { MULTIPLIER, RULE_AMOUNT, RULE_PERCENT } from '@/lib/penalty-rule';

/**
 * CP-2965: inventario de los campos de importe, porcentaje y cantidad de la web. La tabla de `docs/calidad/13-inventario-de-importes.md`
 * se genera acá: la columna «ahora» sale de correr el lector con cada perfil, y la de «antes» describe lo que hacía
 * `main` según la familia de formulario. Si un perfil o un campo cambia, la prueba falla hasta regenerar el documento
 * (`UPDATE_INVENTORY=1 pnpm exec vitest run test/inventario-de-importes.spec.ts`).
 */
const DOC = join(__dirname, '../../../docs/calidad/13-inventario-de-importes.md');

const INPUTS = ['1.500', '1,5', '65.5', '1.234,56', '1,234.56'] as const;

/** Qué hacía `main` con cada entrada, por familia (la lectura que usaba el formulario). */
const MAIN: Record<string, readonly [string, string, string, string, string]> = {
  /** `toDecimalString`: la primera coma pasa a punto y hasta 6 decimales. */
  decimal: ['1,5 (lo lee como 1.500)', '1,5', '65,5', 'rechazado', 'rechazado'],
  /** `toDecimalString` más un tope de 2 decimales (importes de caja, boletas, depósitos, contratos). */
  dinero: ['rechazado (3 decimales)', '1,5', '65,5', 'rechazado', 'rechazado'],
  /** `<input type="number">`: lo interpreta el navegador, que toma el punto como decimal. */
  numero: ['1,5 (según el navegador)', 'según el navegador', '65,5', 'no se puede escribir', 'no se puede escribir'],
  /** Texto con coma o punto decimal, sin separador de miles. */
  libre: ['1,5', '1,5', '65,5', 'rechazado', 'rechazado'],
  /** Campo que no existía en `main`: nace con el lector. */
  nuevo: ['campo nuevo', 'campo nuevo', 'campo nuevo', 'campo nuevo', 'campo nuevo'],
};

interface Row {
  file: string;
  field: string;
  profile: string;
  spec: AmountSpec;
  api: string;
  main: keyof typeof MAIN;
}

const ROWS: Row[] = [
  { file: 'cash/movement-form.tsx', field: 'Importe del movimiento', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales (`cash.schema`)', main: 'dinero' },
  { file: 'cash/conversion-form.tsx', field: 'Importe que sale', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales', main: 'dinero' },
  { file: 'cash/conversion-form.tsx', field: 'Tipo de cambio', profile: 'RATE', spec: RATE, api: '`rate` positivo, 6 decimales', main: 'decimal' },
  { file: 'cash/custody-panel.tsx', field: 'Importe a entregar', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales', main: 'dinero' },
  { file: 'opening-balance/opening-balance-dialog-base.tsx', field: 'Saldo inicial', profile: 'MONEY_SIGNED', spec: MONEY_SIGNED, api: '`amount` con signo, 2 decimales', main: 'dinero' },
  { file: 'cash/cash-ledger.tsx', field: 'Arqueo (lo contado)', profile: 'MONEY', spec: MONEY, api: 'no viaja (comparación en pantalla)', main: 'libre' },
  { file: 'owner-accounts/payout-dialog.tsx', field: 'Pago al locador', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales', main: 'dinero' },
  { file: 'tickets/repair-quotes.tsx, repair-authorization.tsx, repair-payments.tsx', field: 'Presupuesto, estimado, tope y pago', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales (`ticket.schema`)', main: 'dinero' },
  { file: 'tickets/repair-payments.tsx', field: 'Honorario de gestión (%)', profile: 'PERCENT', spec: PERCENT, api: '`pct` número de 0 a 100', main: 'libre' },
  { file: 'contracts/contract-form.tsx, contract-edit.tsx', field: 'Alquiler mensual', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`rentAmount` positivo, 2 decimales', main: 'dinero' },
  { file: 'contracts/contract-form.tsx', field: 'Depósito', profile: 'MONEY', spec: MONEY, api: '`depositAmount`, 2 decimales', main: 'dinero' },
  { file: 'contracts/contract-form.tsx', field: 'Límite de reparaciones', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`repairPreauthLimitAmount`, 2 decimales', main: 'dinero' },
  { file: 'contracts/contract-form-fields.tsx', field: 'Porcentaje de ajuste', profile: 'PERCENT_OPEN', spec: PERCENT_OPEN, api: '`customAdjustmentPct`, 2 decimales', main: 'numero' },
  { file: 'contracts/contract-form-fields.tsx', field: 'Importe de la garantía', profile: 'MONEY', spec: MONEY, api: '`amount` de la garantía, 2 decimales', main: 'dinero' },
  { file: 'contracts/contract-form.tsx, parties/lessors-editor.tsx', field: 'Porcentaje de cobro de un locador', profile: 'PERCENT_4', spec: PERCENT_4, api: '`payoutPct`, 4 decimales, de 0 a 100', main: 'libre' },
  { file: 'contracts/commission-config.tsx', field: 'Porcentaje, honorario de reparación (%)', profile: 'PERCENT', spec: PERCENT, api: '`percentageString`, 2 decimales, hasta 100', main: 'numero' },
  { file: 'contracts/commission-config.tsx', field: 'Monto fijo y gastos de administración', profile: 'MONEY', spec: MONEY, api: '`decimalString`, 2 decimales', main: 'numero' },
  { file: 'contracts/contract-agreements.tsx', field: 'Descuento (%)', profile: 'PERCENT', spec: PERCENT, api: '`discountPct`, 2 decimales', main: 'libre' },
  { file: 'contracts/contract-agreements.tsx', field: 'Alquiler acordado y descuento (importe)', profile: 'MONEY', spec: MONEY, api: '`rentOverride`, `discountAmount`, 2 decimales', main: 'libre' },
  { file: 'contracts/contract-charge-rules.tsx', field: 'Porcentaje que le toca al inquilino', profile: 'PERCENT', spec: PERCENT, api: '`tenantSharePct`, 2 decimales, hasta 100', main: 'libre' },
  { file: 'contracts/post-termination-charge.tsx', field: 'Cargo por la ocupación posterior a la rescisión', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales (`PostTerminationChargeSchema`)', main: 'nuevo' },
  { file: 'contracts/contract-charge-rules.tsx', field: 'Importe fijo por boleta', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`fixedAmount`, 2 decimales', main: 'dinero' },
  { file: 'deposits/contract-deposit.tsx', field: 'Importe del depósito', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales', main: 'dinero' },
  { file: 'deposits/contract-deposit.tsx', field: 'Cuotas y días', profile: 'COUNT / WHOLE', spec: COUNT, api: 'enteros', main: 'numero' },
  { file: 'deposits/move-out-wizard.tsx', field: 'Renglones de la liquidación de egreso', profile: 'MONEY_SIGNED', spec: MONEY_SIGNED, api: '`amount` con signo, 2 decimales', main: 'dinero' },
  { file: 'deposits/move-out-wizard.tsx', field: 'Tipo de cambio del egreso', profile: 'RATE', spec: RATE, api: '`rate`, 6 decimales', main: 'decimal' },
  { file: 'fees/fee-draft-editor.tsx', field: 'Base del honorario', profile: 'MONEY', spec: MONEY, api: '`baseAmount`, 2 decimales', main: 'decimal' },
  { file: 'fees/fee-draft-editor.tsx, fee-detail-dialog.tsx', field: 'Porcentajes del honorario (%, IVA, partes, coorretaje, personal)', profile: 'PERCENT_4', spec: PERCENT_4, api: '`pct`, 4 decimales, hasta 100', main: 'decimal' },
  { file: 'fees/fee-pay-dialog.tsx', field: 'Importe del cobro de una cuota', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales', main: 'dinero' },
  { file: 'follow-ups/renew-dialog.tsx', field: 'Alquiler nuevo y honorarios', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`rent`, `fee.amount`, 2 decimales', main: 'dinero' },
  { file: 'follow-ups/renew-dialog.tsx', field: 'Porcentaje por ajuste', profile: 'PERCENT_OPEN', spec: PERCENT_OPEN, api: '`customPct`, 2 decimales', main: 'libre' },
  { file: 'leads/lead-list.tsx, lead-modals.tsx', field: 'Presupuesto', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`budget` positivo, 2 decimales', main: 'dinero' },
  { file: 'sales/sales-*.tsx (diálogos de campos)', field: 'Precio, seña, reserva', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount`, `price`, 2 decimales', main: 'dinero' },
  { file: 'sales/sales-fee-section.tsx', field: 'Porcentaje del honorario de venta', profile: 'PERCENT_4', spec: { ...PERCENT_4, positive: true }, api: '`pct`, 4 decimales', main: 'dinero' },
  { file: 'sales/sales-parties-dialog.tsx', field: 'Parte de cada lado (%)', profile: 'PERCENT_4', spec: { ...PERCENT_4, positive: true }, api: '`sharePct`, 4 decimales', main: 'libre' },
  { file: 'parties/property-ownerships.tsx', field: 'Porcentaje de titularidad', profile: 'PERCENT_4', spec: PERCENT_4, api: '`sharePct`, 4 decimales', main: 'libre' },
  { file: 'service-bills/*', field: 'Importe de la boleta', profile: 'MONEY', spec: MONEY, api: '`amount`, 2 decimales (`service.schema`)', main: 'dinero' },
  { file: 'service-bills/*', field: 'Consumo (total y por unidad)', profile: 'QUANTITY_3', spec: QUANTITY_3, api: '`consumption`, 3 decimales', main: 'dinero' },
  { file: 'index-data/index-value-dialog.tsx, lib/index-values.ts', field: 'Valor de un índice (formulario y pegado)', profile: 'INDEX_VALUE', spec: INDEX_VALUE, api: '`value`, con signo, 6 decimales', main: 'decimal' },
  { file: 'penalties/penalty-rule-fields.tsx', field: 'Tasa diaria (%)', profile: 'RULE_PERCENT', spec: RULE_PERCENT, api: '`value` decimal (fracción = % / 100)', main: 'decimal' },
  { file: 'penalties/penalty-rule-fields.tsx', field: 'Monto fijo por día', profile: 'RULE_AMOUNT', spec: RULE_AMOUNT, api: '`value` decimal', main: 'decimal' },
  { file: 'penalties/penalty-rule-fields.tsx', field: 'Tope y tasa BNA (multiplicadores)', profile: 'MULTIPLIER', spec: MULTIPLIER, api: '`maxMultiplier`, `bnaMultiplier` decimales', main: 'decimal' },
  { file: 'settings/operational-defaults-form.tsx', field: 'Porcentajes y honorarios por defecto', profile: 'PERCENT_4', spec: PERCENT_4, api: 'número, hasta 100', main: 'libre' },
  { file: 'settings/operational-defaults-form.tsx', field: 'Valuación y tope de reparaciones', profile: 'MONEY', spec: MONEY, api: 'número ≥ 0', main: 'libre' },
  { file: 'settings/operational-defaults-form.tsx', field: 'Días, horas, cuotas', profile: 'WHOLE', spec: WHOLE, api: 'entero con rango', main: 'libre' },
  { file: 'invoices/new-invoice/step-items.tsx', field: 'Cantidad del renglón', profile: 'INVOICE_QUANTITY', spec: INVOICE_QUANTITY, api: '`cantidad`, 9 enteros y 4 decimales (`DECIMAL_RE`)', main: 'libre' },
  { file: 'invoices/new-invoice/step-items.tsx', field: 'Precio unitario del renglón', profile: 'INVOICE_UNIT_PRICE', spec: INVOICE_UNIT_PRICE, api: '`precioUnitario`, 9 enteros y 4 decimales', main: 'libre' },
  { file: 'invoices/new-invoice/step-items.tsx', field: 'Cotización', profile: 'EXCHANGE_RATE', spec: EXCHANGE_RATE_SPEC, api: '`monCotiz`, 6 enteros y 6 decimales (`RATE_RE`)', main: 'libre' },
  { file: 'invoices/new-invoice/step-advanced.tsx', field: 'Base e importe de un tributo', profile: 'MONEY', spec: { ...MONEY, pad: false }, api: '`tributos[].baseImp`, `importe`, 2 decimales', main: 'libre' },
  { file: 'invoices/nc-invoice/nc-invoice-form.tsx', field: 'Importe a acreditar', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`impTotal`, 2 decimales', main: 'libre' },
  { file: 'liquidaciones/payment-form.tsx', field: 'Monto del cobro de la liquidación', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales (`liquidacion.schema`)', main: 'dinero' },
  { file: 'liquidaciones/liquidacion-detail.tsx', field: 'Importe de un renglón manual', profile: 'MONEY', spec: MONEY, api: '`amount` decimal, hasta 13 enteros y 2 decimales', main: 'dinero' },
  { file: 'liquidaciones/compensation-dialog.tsx', field: 'Importe de la compensación', profile: 'MONEY_POSITIVE', spec: MONEY_POSITIVE, api: '`amount` positivo, 2 decimales (`cash.schema`)', main: 'dinero' },
  { file: 'charges/charge-quick-add.tsx', field: 'Importe del cargo', profile: 'CHARGE_AMOUNT (MONEY_SIGNED)', spec: MONEY_SIGNED, api: '`amount` con signo, distinto de cero, 2 decimales (`pending-charge.schema`)', main: 'dinero' },
  { file: 'charges/charge-bulk-entry.tsx', field: 'Importe de cada fila de la carga masiva', profile: 'CHARGE_AMOUNT (MONEY_SIGNED)', spec: MONEY_SIGNED, api: '`amount` con signo, distinto de cero, 2 decimales', main: 'dinero' },
  { file: 'contracts/rent-differences.tsx', field: 'Importe del cargo por una diferencia de alquiler', profile: 'CHARGE_AMOUNT (MONEY_SIGNED)', spec: MONEY_SIGNED, api: '`amount` con signo, distinto de cero, 2 decimales (`liquidacion.schema`)', main: 'dinero' },
  { file: 'portal-publico/property-filters.tsx', field: 'Precio mínimo y máximo del filtro', profile: 'MONEY (sin relleno)', spec: { ...MONEY, pad: false }, api: 'parámetro de la consulta', main: 'numero' },
];

const show = (value: string | null) => (value === null ? 'rechazado' : value);

function cell(spec: AmountSpec, input: string): string {
  const es = show(readAmount(input, 'es', spec));
  const en = show(readAmount(input, 'en', spec));
  return `es: ${es}<br>en: ${en}`;
}

function build(): string {
  const head = [
    '# Inventario de campos de importe, porcentaje y cantidad',
    '',
    'Generado por `apps/web/test/inventario-de-importes.spec.ts` (CP-2965): la columna «ahora» sale de correr el lector con el perfil de cada campo; la de «antes» describe la lectura que usaba `main` según la familia del formulario. Para regenerarlo: `UPDATE_INVENTORY=1 pnpm exec vitest run test/inventario-de-importes.spec.ts`.',
    '',
    'Familias de `main`: **decimal** (`toDecimalString`: la primera coma pasa a punto, hasta 6 decimales), **dinero** (`toDecimalString` con tope de 2 decimales), **número** (`<input type="number">`, lo interpreta el navegador), **libre** (texto con coma o punto decimal y sin separador de miles) y **nuevo** (campo que no existía en `main`). La columna «antes» está leída del código de `main`, no ejecutada; la de «ahora» sí se ejecuta.',
    '',
    `| Archivo | Campo | Perfil | Esquema de la API | ${INPUTS.map((i) => `«${i}» antes → ahora`).join(' | ')} |`,
    `|---|---|---|---|${INPUTS.map(() => '---').join('|')}|`,
  ];
  const body = ROWS.map((r) => {
    const cells = INPUTS.map((input, i) => `${MAIN[r.main][i]} → ${cell(r.spec, input)}`);
    return `| \`${r.file}\` | ${r.field} | \`${r.profile}\` | ${r.api} | ${cells.join(' | ')} |`;
  });
  const tail = [
    '',
    'Ningún campo de importe, porcentaje o cantidad queda con la lectura anterior: la lista de excepciones de `test/importes-sin-lector-viejo.spec.ts` no tiene pendientes.',
    '',
  ];
  return [...head, ...body, ...tail].join('\n');
}

describe('CP-2965 inventario de campos de importe', () => {
  it('el documento coincide con lo que leen hoy los perfiles', () => {
    const generated = build();
    if (process.env.UPDATE_INVENTORY === '1') writeFileSync(DOC, generated);
    expect(existsSync(DOC)).toBe(true);
    expect(readFileSync(DOC, 'utf8')).toBe(generated);
  });

  it('cada perfil lee «1.500» según su regla: dinero como mil quinientos, el resto con la regla del grupo único', () => {
    expect(readAmount('1.500', 'es', MONEY)).toBe('1500.00');
    expect(readAmount('1.500', 'es', INDEX_VALUE)).toBeNull();
    expect(readAmount('1.500', 'es', COUNT)).toBe('1500');
  });
});
