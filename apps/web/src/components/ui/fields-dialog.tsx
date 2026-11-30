'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { amountIssue, editableAmount, MONEY_POSITIVE, readAmount, WHOLE, withCurrency, type AmountSpec, type NumberLocale } from '@/lib/amount-input';
import { toast } from '@/lib/toast';
import { Dialog, DialogBody, DialogHeader } from './dialog';
import { ErrorNotice } from './error-notice';
import { FormDialogFooter } from './form-dialog-footer';
import { AmountInput } from './amount-input';
import { FormField } from './form-field';
import { Input } from './input';
import { Select } from './select';
import { Textarea } from './textarea';

export type FieldValues = Record<string, string>;

export interface FieldDef {
  name: string;
  label: string;
  /**
   * `amount` y `number` son números escritos como en el idioma de la interfaz: el diálogo los lee con `spec`
   * (por defecto, dinero mayor que cero; `number`, un entero mayor que cero) y le pasa a `request` el decimal con
   * punto. Sus valores iniciales son los de la API (`1500.00`): el diálogo los muestra en el idioma.
   */
  kind?: 'text' | 'textarea' | 'date' | 'amount' | 'number' | 'select';
  spec?: AmountSpec;
  /** Moneda del importe (`ARS`, `USD`...): con ella se acepta pegar su símbolo; sin ella, ninguno. */
  currency?: string;
  /** Nombre de otro campo del diálogo que elige la moneda del importe. */
  currencyField?: string;
  options?: ReadonlyArray<{ value: string; label: string }>;
  required?: boolean;
  hint?: string;
  /** El campo solo aparece (y se valida) si devuelve `true` con los valores actuales. */
  visible?: (values: FieldValues) => boolean;
  /** Validación propia de un valor no vacío: devuelve el mensaje de error o `null`. */
  validate?: (value: string) => string | null;
}

interface Props {
  title: string;
  description?: string;
  fields: readonly FieldDef[];
  initial?: FieldValues;
  submitLabel: string;
  successMessage: string;
  errorFallback: string;
  /** Contenido propio antes de los campos (por ejemplo, un buscador de propiedad). */
  extra?: ReactNode;
  /** Validación propia previa al envío: devuelve el mensaje de error o `null`. */
  precheck?: () => string | null;
  /** Hace el pedido con los valores ya validados; si falla, el error se muestra en el diálogo. */
  request: (values: FieldValues) => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
}

/**
 * Diálogo de un formulario corto: una lista de campos (texto, fecha, importe, número, lista o texto largo), su
 * validación mínima (obligatorio e importe positivo), el envío y el aviso. Lo usan las acciones de ventas y llaves
 * (cambiar de etapa, recibir o devolver una seña, sacar o devolver unas llaves), que solo difieren en los campos y
 * en el pedido.
 */
const specOf = (f: FieldDef, values: FieldValues): AmountSpec | null => {
  if (f.kind === 'number') return f.spec ?? { ...WHOLE, positive: true };
  if (f.kind !== 'amount') return null;
  return withCurrency(f.spec ?? MONEY_POSITIVE, f.currency ?? (f.currencyField ? values[f.currencyField] : undefined));
};

export function FieldsDialog({ title, description, fields, initial = {}, submitLabel, successMessage, errorFallback, extra, precheck, request, onClose, onDone }: Props) {
  const t = useTranslations('fieldsDialog');
  const tAll = useTranslations();
  const locale = useLocale() as NumberLocale;
  const [values, setValues] = useState<FieldValues>(() =>
    Object.fromEntries(fields.map((f) => [f.name, specOf(f, initial) ? editableAmount(initial[f.name], locale) : (initial[f.name] ?? '')])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [precheckError, setPrecheckError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const shown = fields.filter((f) => !f.visible || f.visible(values));

  function validate(): Record<string, string> {
    const found: Record<string, string> = {};
    for (const f of shown) {
      const value = (values[f.name] ?? '').trim();
      if (!value) {
        if (f.required) found[f.name] = t('required');
      } else if (specOf(f, values) && amountIssue(value, locale, specOf(f, values)!)) {
        found[f.name] = tAll(amountIssue(value, locale, specOf(f, values)!)!);
      } else {
        const custom = f.validate?.(value) ?? null;
        if (custom) found[f.name] = custom;
      }
    }
    return found;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validate();
    setErrors(found);
    const blocked = precheck?.() ?? null;
    setPrecheckError(blocked);
    if (blocked || Object.keys(found).length > 0) return;
    setSaving(true);
    setError(null);
    try {
      const clean = Object.fromEntries(
        shown.map((f) => {
          const text = (values[f.name] ?? '').trim();
          const spec = specOf(f, values);
          return [f.name, spec && text ? (readAmount(text, locale, spec) ?? text) : text];
        }),
      );
      await request(clean);
      toast.success(successMessage);
      onDone();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={onClose} busy={saving} size="md">
      <form onSubmit={(e) => void submit(e)} noValidate>
        <DialogHeader>
          <div>
            <h2 className="text-base font-semibold text-[var(--color-text)]">{title}</h2>
            {description && <p className="text-sm text-[var(--color-muted)]">{description}</p>}
          </div>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {precheckError && <p role="alert" className="text-sm text-[var(--color-danger)]">{precheckError}</p>}
          {error != null && <ErrorNotice error={error} fallback={errorFallback} />}
          {extra}
          {shown.map((f) => (
            <FormField key={f.name} label={f.label} hint={f.hint} error={errors[f.name]} required={f.required}>
              {(c) => {
                const value = values[f.name] ?? '';
                const set = (next: string) => setValues((prev) => ({ ...prev, [f.name]: next }));
                if (f.kind === 'select') {
                  return (
                    <Select {...c} value={value} onChange={(e) => set(e.target.value)}>
                      {!f.required && <option value="" />}
                      {(f.options ?? []).map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  );
                }
                if (f.kind === 'textarea') return <Textarea {...c} value={value} onChange={(e) => set(e.target.value)} />;
                const spec = specOf(f, values);
                if (spec) return <AmountInput {...c} spec={spec} value={value} onChange={set} />;
                return <Input {...c} type={f.kind === 'date' ? 'date' : 'text'} value={value} onChange={(e) => set(e.target.value)} />;
              }}
            </FormField>
          ))}
        </DialogBody>
        <FormDialogFooter onCancel={onClose} busy={saving} submitLabel={saving ? t('saving') : submitLabel} />
      </form>
    </Dialog>
  );
}
