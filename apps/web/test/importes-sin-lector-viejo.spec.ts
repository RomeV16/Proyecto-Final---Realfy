import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CP-2960: los importes, porcentajes y cantidades que escribe una persona se leen con `readUserNumber` (vía
 * `lib/amount-input`), que sabe del idioma. Esta prueba falla si aparece un uso nuevo de la lectura vieja o de un atajo
 * que se salta el lector: `toDecimalString`, `parsePositiveAmount(`, `parseChargeAmount(`, `parseFloat(`,
 * `Number(` de un valor de formulario, `replace(` de comas o puntos, un `<input type="number">`, un
 * `inputMode="decimal"` fuera de `AmountInput` o el texto crudo de un importe (`g.amount.trim()`) que viaja sin leerse.
 *
 * Cada excepción se declara por archivo, texto de la línea y cantidad de apariciones: una línea nueva igual en el mismo
 * archivo, o una más de las declaradas, hace fallar la prueba. La lista tiene que ser exacta (si una excepción ya no
 * existe en el código, se saca).
 */
const SRC = join(__dirname, '../src');

const RULES: Record<string, RegExp> = {
  toDecimalString: /\btoDecimalString\b/,
  'parsePositiveAmount(': /\bparsePositiveAmount\(/,
  'parseChargeAmount(': /\bparseChargeAmount\(/,
  'inputMode="decimal"': /inputMode=["{]*["']decimal/,
  'parseFloat(': /\bparseFloat\(/,
  'Number(valor de formulario)': /\bNumber\(\s*(?:form|values|draft|v|g|l|r)\.[\w.]+\s*\)/,
  'replace(coma o punto)': /\.replace(?:All)?\(\s*(?:'[,.]'|"[,.]")\s*,/,
  'importe crudo .trim()': /\b\w+\.(?:amount|pct|price|rent\w*|deposit\w*|budget|sharePct|payoutPct|baseAmount|fixedAmount|customPct)\.trim\(\)/,
  'type="number"': /type=["']number["']|type:\s*['"]number['"]/,
};

/** El único lugar donde vive el `inputMode="decimal"` de los campos de importe. */
const ALLOWED_FILES: Record<string, string[]> = { 'components/ui/amount-input.tsx': ['inputMode="decimal"'] };

interface Exception {
  file: string;
  rule: string;
  line: string;
  count: number;
  why: string;
}

const EXCEPTIONS: Exception[] = [
  { file: 'app/[locale]/(app)/configuracion/pipeline/page.tsx', rule: 'type="number"', line: 'type="number"', count: 3, why: 'entero (días, horas, número de punto de venta, orden): no es un importe ni un porcentaje' },
  { file: 'components/adjustments/monthly-adjustments.tsx', rule: 'Number(valor de formulario)', line: 'const chosenBefore = chosen.reduce((sum, r) => sum + Number(r.currentRent), 0);', count: 1, why: 'cálculo para mostrar un valor que devolvió la API, no un texto escrito' },
  { file: 'components/adjustments/monthly-adjustments.tsx', rule: 'replace(coma o punto)', line: '? formatDate(`${period}-01`, { month: \'short\', year: \'numeric\' }, locale).replace(\'.\', \'\')', count: 1, why: 'formato de una fecha o de un texto, no un número escrito' },
  { file: 'components/charges/charge-bulk-entry.tsx', rule: 'parseChargeAmount(', line: 'validate: (value) => (parseChargeAmount(value) === null ? \'charges.bulk.validation.amount\' : null),', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'components/charges/charge-quick-add.tsx', rule: 'inputMode="decimal"', line: '<Input {...c} inputMode="decimal" placeholder="8000,50" value={values.amount} onChange={(e) => set(\'amount\', e.target.value)} />', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'components/collections/case-detail.tsx', rule: 'Number(valor de formulario)', line: 'const penalties = data.debt.reduce((sum, l) => sum + Number(l.penalty), 0);', count: 1, why: 'cálculo para mostrar un valor que devolvió la API, no un texto escrito' },
  { file: 'components/collections/case-detail.tsx', rule: 'Number(valor de formulario)', line: 'termDays: Number(v.termDays),', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/collections/case-detail.tsx', rule: 'importe crudo .trim()', line: 'amount: v.amount.trim(),', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/collections/case-detail.tsx', rule: 'importe crudo .trim()', line: '{ payOn: v.payOn, ...(v.amount.trim() ? { amount: v.amount.trim() } : {}), ...optional(v.note) },', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/contracts/contract-agreements.tsx', rule: 'Number(valor de formulario)', line: 'if (form.dueDay !== \'\' && !(Number(form.dueDay) >= 1 && Number(form.dueDay) <= 28)) found.dueDay = t(\'dueDayInvalid\');', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/contracts/contract-agreements.tsx', rule: 'Number(valor de formulario)', line: 'if (form.dueDay !== \'\') patch.dueDay = Number(form.dueDay);', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/contracts/contract-agreements.tsx', rule: 'Number(valor de formulario)', line: 'if (form.indexLagMonths !== \'\' && !(Number(form.indexLagMonths) >= 0 && Number(form.indexLagMonths) <= 12)) {', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/contracts/contract-agreements.tsx', rule: 'Number(valor de formulario)', line: 'if (form.indexLagMonths !== \'\') patch.indexLagMonths = Number(form.indexLagMonths);', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/contracts/contract-edit.tsx', rule: 'importe crudo .trim()', line: 'currency: g.amount.trim() ? g.currency : null,', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/contracts/contract-edit.tsx', rule: 'importe crudo .trim()', line: 'currency: g.amount.trim() ? g.currency : undefined,', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/contracts/contract-edit.tsx', rule: 'importe crudo .trim()', line: 'if (form.rentAmount.trim() !== original.rentAmount) body.rentAmount = readAmount(form.rentAmount, locale, MONEY_POSITIVE);', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/contracts/contract-form-fields.tsx', rule: 'importe crudo .trim()', line: 'if (g.amount.trim() && amountIssue(g.amount, locale, MONEY)) errors.amount = \'amountInvalid\';', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/contracts/contract-form.tsx', rule: 'Number(valor de formulario)', line: '...(form.upfrontThresholdFees.trim() !== \'\' ? { upfrontThresholdFees: Number(form.upfrontThresholdFees) } : {}),', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/contracts/contract-form.tsx', rule: 'importe crudo .trim()', line: 'const depositIssue = form.depositAmount.trim() ? amountIssue(form.depositAmount, locale, MONEY) : null;', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/contracts/contract-form.tsx', rule: 'importe crudo .trim()', line: 'currency: g.amount.trim() ? g.currency : undefined,', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/contracts/contract-penalties.tsx', rule: 'Number(valor de formulario)', line: 'const waivableTotal = waivable.reduce((acc, r) => acc + Number(r.amount), 0);', count: 1, why: 'cálculo para mostrar un valor que devolvió la API, no un texto escrito' },
  { file: 'components/dashboard/portfolio-analytics.tsx', rule: 'replace(coma o punto)', line: 'label: formatDate(`${point.month}-01`, { month: \'short\', year: \'2-digit\' }).replace(\'.\', \'\'),', count: 1, why: 'formato de una fecha o de un texto, no un número escrito' },
  { file: 'components/dashboard/portfolio-analytics.tsx', rule: 'type="number"', line: 'type="number"', count: 1, why: 'eje de un gráfico' },
  { file: 'components/fees/fee-draft-editor.tsx', rule: 'Number(valor de formulario)', line: 'count: Number(draft.installments),', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/inbox/inbox-settings.tsx', rule: 'type="number"', line: 'type="number"', count: 4, why: 'entero (días, horas, número de punto de venta, orden): no es un importe ni un porcentaje' },
  { file: 'components/index-data/index-value-dialog.tsx', rule: 'inputMode="decimal"', line: 'inputMode="decimal"', count: 1, why: 'campo que ya se lee con el lector de números (readUserNumber / parseConsumptionInput / readIndexValue)' },
  { file: 'components/invoices/fiscal/emission-recovery-section.tsx', rule: 'type="number"', line: 'type="number"', count: 1, why: 'entero (días, horas, número de punto de venta, orden): no es un importe ni un porcentaje' },
  { file: 'components/invoices/fiscal/pdv-section.tsx', rule: 'type="number"', line: 'type="number"', count: 1, why: 'entero (días, horas, número de punto de venta, orden): no es un importe ni un porcentaje' },
  { file: 'components/leads/lead-list.tsx', rule: 'importe crudo .trim()', line: 'const budget = form.budget.trim() ? readPositiveAmount(form.budget, locale) : null;', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/leads/lead-list.tsx', rule: 'importe crudo .trim()', line: 'if (form.budget.trim() && !budget) {', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/leads/lead-modals.tsx', rule: 'importe crudo .trim()', line: 'const budgetText = form.budget.trim();', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/liquidaciones/compensation-dialog.tsx', rule: 'inputMode="decimal"', line: '{(c) => <Input {...c} inputMode="decimal" value={values.amount} onChange={(e) => set(\'amount\', e.target.value)} />}', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'components/liquidaciones/liquidacion-detail.tsx', rule: 'inputMode="decimal"', line: 'inputMode="decimal"', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'components/liquidaciones/liquidacion-detail.tsx', rule: 'toDecimalString', line: 'const amount = toDecimalString(liAmount);', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'components/liquidaciones/liquidacion-detail.tsx', rule: 'toDecimalString', line: 'import { toDecimalString } from \'@/lib/index-values\';', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'components/liquidaciones/payment-form.tsx', rule: 'parsePositiveAmount(', line: 'const parsedAmount = parsePositiveAmount(amount);', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'components/liquidaciones/payment-form.tsx', rule: 'type="number"', line: 'type="number"', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'components/listings/portals-settings-dialog.tsx', rule: 'type="number"', line: 'type="number"', count: 1, why: 'entero (días, horas, número de punto de venta, orden): no es un importe ni un porcentaje' },
  { file: 'components/parties/lessors-editor.tsx', rule: 'replace(coma o punto)', line: '{t(\'invalidDate\', { date: formatDate(d.date, \'numeric\', locale), sum: locale === \'es\' ? d.sum.replace(\'.\', \',\') : d.sum })}', count: 2, why: 'formato de una fecha o de un texto, no un número escrito' },
  { file: 'components/parties/property-ownerships.tsx', rule: 'importe crudo .trim()', line: 'sharePct: v.sharePct.trim() === \'\' ? null : readAmount(v.sharePct, locale, PERCENT_4),', count: 1, why: 'solo pregunta si el campo está vacío, o ya se leyó con el lector antes de enviar' },
  { file: 'components/properties/property-form.tsx', rule: 'inputMode="decimal"', line: 'inputMode="decimal"', count: 1, why: 'campo que ya se lee con el lector de números (readUserNumber / parseConsumptionInput / readIndexValue)' },
  { file: 'components/properties/property-service-dialog.tsx', rule: 'Number(valor de formulario)', line: 'amount: Number(values.amount),', count: 1, why: 'el esquema de la API pide un número para el importe del servicio; el valor ya viene leído (decimal con punto)' },
  { file: 'components/properties/property-service-dialog.tsx', rule: 'Number(valor de formulario)', line: 'dueDay: Number(values.dueDay),', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/properties/property-valuations.tsx', rule: 'Number(valor de formulario)', line: 'const sparkData = sameCurrency.map((v) => Number(v.value));', count: 1, why: 'cálculo para mostrar un valor que devolvió la API, no un texto escrito' },
  { file: 'components/properties/property-valuations.tsx', rule: 'inputMode="decimal"', line: 'inputMode="decimal"', count: 1, why: 'campo que ya se lee con el lector de números (readUserNumber / parseConsumptionInput / readIndexValue)' },
  { file: 'components/reports/report-chart.tsx', rule: 'type="number"', line: '<XAxis type="number" tickFormatter={formatAxis} tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} />', count: 1, why: 'eje de un gráfico' },
  { file: 'components/sales/sales-fee-section.tsx', rule: 'Number(valor de formulario)', line: 'installments: Number(v.installments),', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/service-bills/unit-consumptions-panel.tsx', rule: 'inputMode="decimal"', line: 'inputMode="decimal"', count: 1, why: 'campo que ya se lee con el lector de números (readUserNumber / parseConsumptionInput / readIndexValue)' },
  { file: 'components/settings/read-policy-manager.tsx', rule: 'replace(coma o punto)', line: 'const resourceKey = (resource: ReadResource) => resource.replace(\'.\', \'_\');', count: 1, why: 'formato de una fecha o de un texto, no un número escrito' },
  { file: 'components/settings/ticket-categories-manager.tsx', rule: 'Number(valor de formulario)', line: 'const order = Number(draft.sortOrder);', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'components/settings/ticket-categories-manager.tsx', rule: 'type="number"', line: 'type="number"', count: 1, why: 'entero (días, horas, número de punto de venta, orden): no es un importe ni un porcentaje' },
  { file: 'hooks/use-editable-grid.ts', rule: 'toDecimalString', line: '/** `decimal` se lee con `spec` en el idioma de la interfaz; sin `spec` se lee como siempre (`toDecimalString`: coma decimal y `%`); `select` exige una opción de la lista. */', count: 1, why: 'columna decimal sin spec: conserva la lectura de main (carga masiva de cargos, zona reservada)' },
  { file: 'hooks/use-editable-grid.ts', rule: 'toDecimalString', line: 'import { toDecimalString } from \'@/lib/index-values\';', count: 1, why: 'columna decimal sin spec: conserva la lectura de main (carga masiva de cargos, zona reservada)' },
  { file: 'hooks/use-editable-grid.ts', rule: 'toDecimalString', line: '} else if (toDecimalString(text) === null) {', count: 1, why: 'columna decimal sin spec: conserva la lectura de main (carga masiva de cargos, zona reservada)' },
  { file: 'lib/amount-input.ts', rule: 'replace(coma o punto)', line: 'const plain = text.trim().replace(\',\', \'.\');', count: 1, why: 'conversión de un borrador del formato anterior (decimal con punto o coma), solo lo inequívoco' },
  { file: 'lib/cash.ts', rule: 'parsePositiveAmount(', line: '...((v.amount ?? \'\').trim() === \'\' ? {} : { amount: parsePositiveAmount(v.amount) ?? v.amount }),', count: 1, why: 'parsePositiveAmount obsoleta: la usa solo liquidaciones/payment-form y compensationFormSchema (zona reservada)' },
  { file: 'lib/cash.ts', rule: 'parsePositiveAmount(', line: 'const a = locale ? readPositiveAmount(amount, locale) : parsePositiveAmount(amount);', count: 1, why: 'parsePositiveAmount obsoleta: la usa solo liquidaciones/payment-form y compensationFormSchema (zona reservada)' },
  { file: 'lib/cash.ts', rule: 'parsePositiveAmount(', line: 'export function parsePositiveAmount(raw: string): string | null {', count: 1, why: 'parsePositiveAmount obsoleta: la usa solo liquidaciones/payment-form y compensationFormSchema (zona reservada)' },
  { file: 'lib/cash.ts', rule: 'toDecimalString', line: '* en español); sin `locale` conserva la lectura de siempre (`toDecimalString`) para quien todavía no la migró (la rama', count: 1, why: 'parsePositiveAmount obsoleta: la usa solo liquidaciones/payment-form y compensationFormSchema (zona reservada)' },
  { file: 'lib/cash.ts', rule: 'toDecimalString', line: 'const text = toDecimalString(raw ?? \'\');', count: 2, why: 'parsePositiveAmount obsoleta: la usa solo liquidaciones/payment-form y compensationFormSchema (zona reservada)' },
  { file: 'lib/cash.ts', rule: 'toDecimalString', line: 'import { toDecimalString } from \'./index-values\';', count: 1, why: 'parsePositiveAmount obsoleta: la usa solo liquidaciones/payment-form y compensationFormSchema (zona reservada)' },
  { file: 'lib/charges.ts', rule: 'parseChargeAmount(', line: 'amount: parseChargeAmount(values.amount ?? \'\') ?? \'\',', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'lib/charges.ts', rule: 'parseChargeAmount(', line: 'export function parseChargeAmount(raw: string): string | null {', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'lib/charges.ts', rule: 'toDecimalString', line: 'const text = toDecimalString(raw);', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'lib/charges.ts', rule: 'toDecimalString', line: 'import { toDecimalString } from \'./index-values\';', count: 1, why: 'zona reservada (liquidaciones y centro de carga): se migra después de que entre la otra rama' },
  { file: 'lib/contract-template-catalog.ts', rule: 'replace(coma o punto)', line: 'return name.replaceAll(\'.\', \'_\');', count: 1, why: 'formato de una fecha o de un texto, no un número escrito' },
  { file: 'lib/fees.ts', rule: 'Number(valor de formulario)', line: 'const count = Number(draft.installments);', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'lib/fees.ts', rule: 'Number(valor de formulario)', line: 'installments: Number(draft.installments),', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
  { file: 'lib/format.ts', rule: 'replace(coma o punto)', line: 'return `${sign}${symbol}${(abs / 1_000_000).toFixed(1).replace(\'.\', decimalSeparator)}M`;', count: 1, why: 'formato de una fecha o de un texto, no un número escrito' },
  { file: 'lib/format.ts', rule: 'replace(coma o punto)', line: 'return formatDate(value, { month: \'short\' }, locale).replace(\'.\', \'\');', count: 1, why: 'formato de una fecha o de un texto, no un número escrito' },
  { file: 'lib/index-values.ts', rule: 'replace(coma o punto)', line: 'const text = raw.trim().replace(/%$/, \'\').trim().replace(\',\', \'.\');', count: 1, why: 'definición de la función obsoleta toDecimalString' },
  { file: 'lib/index-values.ts', rule: 'toDecimalString', line: 'export function toDecimalString(raw: string): string | null {', count: 1, why: 'definición de la función obsoleta toDecimalString' },
  { file: 'lib/lessor-invoicing.ts', rule: 'Number(valor de formulario)', line: 'vatPct: form.vatPct === INHERIT ? null : Number(form.vatPct),', count: 1, why: 'alícuota elegida de una lista cerrada' },
  { file: 'lib/penalty-rule.ts', rule: 'Number(valor de formulario)', line: 'candidate.yearDays = Number(form.yearDays);', count: 1, why: 'cantidad entera (cuotas, días, meses, orden) o elegida de una lista' },
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Cantidad de apariciones por archivo, regla y texto de línea. */
function scan(): Map<string, number> {
  const found = new Map<string, number>();
  for (const path of sources(SRC)) {
    const file = relative(SRC, path);
    for (const text of readFileSync(path, 'utf8').split('\n')) {
      for (const [rule, pattern] of Object.entries(RULES)) {
        if (!pattern.test(text) || (ALLOWED_FILES[file] ?? []).includes(rule)) continue;
        const key = JSON.stringify([file, rule, text.trim()]);
        found.set(key, (found.get(key) ?? 0) + 1);
      }
    }
  }
  return found;
}

describe('CP-2960 lectura de importes: sin atajos que se salten el lector', () => {
  const found = scan();
  const declared = new Map(EXCEPTIONS.map((e) => [JSON.stringify([e.file, e.rule, e.line]), e.count]));

  it('no hay usos nuevos: todo lo que aparece está declarado, con la misma cantidad', () => {
    const extra = [...found].filter(([key, n]) => n > (declared.get(key) ?? 0)).map(([key, n]) => `${key} x${n}`);
    expect(extra).toEqual([]);
  });

  it('la lista de excepciones es exacta: cada una sigue en el código con su cantidad', () => {
    const stale = [...declared].filter(([key, n]) => (found.get(key) ?? 0) !== n).map(([key]) => key);
    expect(stale).toEqual([]);
  });

  it('cada excepción dice por qué', () => {
    expect(EXCEPTIONS.filter((e) => e.why.trim().length < 15).map((e) => e.file)).toEqual([]);
  });

  it('las reglas encuentran lo que tienen que encontrar (la prueba no es ciega)', () => {
    const probes: [string, string][] = [
      ['toDecimalString', 'const x = toDecimalString(raw);'],
      ['parsePositiveAmount(', 'parsePositiveAmount(v.amount)'],
      ['parseChargeAmount(', 'parseChargeAmount(value)'],
      ['inputMode="decimal"', '<input inputMode="decimal" />'],
      ['parseFloat(', 'parseFloat(text)'],
      ['Number(valor de formulario)', 'Number(form.rentAmount)'],
      ['replace(coma o punto)', "text.replace(',', '.')"],
      ['replace(coma o punto)', 'text.replaceAll(".", "")'],
      ['importe crudo .trim()', 'amount: g.amount.trim() || undefined,'],
      ['type="number"', '<input type="number" />'],
    ];
    for (const [rule, text] of probes) expect(RULES[rule].test(text), `${rule}: ${text}`).toBe(true);
  });
});
