'use client';

import { useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { amountIssue, editableAmount, MONEY_POSITIVE, readAmount, WHOLE, type AmountSpec, type NumberLocale } from '@/lib/amount-input';
import { AmountInput } from '@/components/ui/amount-input';
import { Dialog, DialogBody, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormDialogFooter } from '@/components/ui/form-dialog-footer';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export interface ActionField {
  name: string;
  label: string;
  /** `amount`: importe; `number`: entero mayor que cero. Los dos se escriben como en el idioma y `onSubmit` recibe el decimal con punto. */
  kind: 'text' | 'textarea' | 'date' | 'amount' | 'number';
  required?: boolean;
  hint?: string;
  maxLength?: number;
}

interface Props {
  title: string;
  description?: string;
  submitLabel: string;
  fields: ActionField[];
  initial?: Record<string, string>;
  /** Hace la llamada; si lanza, el error se muestra en el diálogo y no se cierra. */
  onSubmit: (values: Record<string, string>) => Promise<void>;
  onClose: () => void;
}

/**
 * Diálogo de una acción del caso de cobranza: un puñado de campos de texto, fecha o importe y la llamada a la
 * API. Valida lo obligatorio antes de enviar y muestra el error de la API sin cerrarse.
 */
const specOf = (f: ActionField): AmountSpec | null =>
  f.kind === 'amount' ? MONEY_POSITIVE : f.kind === 'number' ? { ...WHOLE, positive: true } : null;

export function CaseActionDialog({ title, description, submitLabel, fields, initial = {}, onSubmit, onClose }: Props) {
  const tv = useTranslations('validation');
  const tAll = useTranslations();
  const locale = useLocale() as NumberLocale;
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, specOf(f) ? editableAmount(initial[f.name], locale) : (initial[f.name] ?? '')])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const missing = Object.fromEntries(
      fields.filter((f) => f.required && !values[f.name]?.trim()).map((f) => [f.name, tv('required')]),
    );
    const unreadable = Object.fromEntries(
      fields.flatMap((f) => {
        const spec = specOf(f);
        const key = spec ? amountIssue(values[f.name], locale, spec) : null;
        return key ? [[f.name, tAll(key)]] : [];
      }),
    );
    const found = { ...missing, ...unreadable };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setFailure(null);
    try {
      const clean = Object.fromEntries(
        fields.map((f) => {
          const spec = specOf(f);
          const text = values[f.name] ?? '';
          return [f.name, spec && text.trim() ? (readAmount(text, locale, spec) ?? text) : text];
        }),
      );
      await onSubmit(clean);
      onClose();
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} busy={busy} size="md">
      <form onSubmit={(e) => void submit(e)} noValidate>
        <DialogHeader>
          <div>
            <h2 className="text-base font-semibold text-[var(--color-text)]">{title}</h2>
            {description && <p className="mt-1 text-sm text-[var(--color-muted)]">{description}</p>}
          </div>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {failure != null && <ErrorNotice error={failure} />}
          {fields.map((f) => (
            <FormField key={f.name} label={f.label} hint={f.hint} error={errors[f.name]} required={f.required}>
              {(c) =>
                f.kind === 'textarea' ? (
                  <Textarea
                    {...c}
                    rows={4}
                    maxLength={f.maxLength}
                    value={values[f.name]}
                    onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  />
                ) : specOf(f) ? (
                  <AmountInput
                    {...c}
                    spec={specOf(f)!}
                    value={values[f.name]}
                    onChange={(next) => setValues((v) => ({ ...v, [f.name]: next }))}
                  />
                ) : (
                  <Input
                    {...c}
                    type={f.kind === 'date' ? 'date' : 'text'}
                    maxLength={f.maxLength}
                    value={values[f.name]}
                    onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  />
                )
              }
            </FormField>
          ))}
        </DialogBody>
        <FormDialogFooter onCancel={onClose} busy={busy} submitLabel={submitLabel} />
      </form>
    </Dialog>
  );
}
