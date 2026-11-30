'use client';

import { useId, useState, type InputHTMLAttributes } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { NumberReadOptions } from '@realfy/shared';
import { amountIssue, type NumberLocale } from '@/lib/amount-input';
import { inputStyles } from './input';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'inputMode' | 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  /** Qué admite el campo (dinero, porcentaje, entero...): ver `lib/amount-input`. */
  spec: NumberReadOptions;
}

/**
 * Campo de texto para un importe, porcentaje o cantidad. El valor queda como lo escribió la persona; se lee con el
 * lector de números del idioma de la interfaz (en español «1.500» es mil quinientos y «65.5» se rechaza). Al salir del
 * campo avisa, con un ejemplo en el idioma activo, si no se entiende; el envío del formulario vuelve a validar.
 */
export function AmountInput({ value, onChange, spec, onBlur, className, ...rest }: Props) {
  const locale = useLocale() as NumberLocale;
  const t = useTranslations();
  const messageId = useId();
  const [shown, setShown] = useState(false);
  const key = shown ? amountIssue(value, locale, spec) : null;
  const outerInvalid = rest['aria-invalid'] === true || rest['aria-invalid'] === 'true';
  // Con un error del formulario ya marcado en el campo (aria-invalid) el aviso propio no se repite.
  const message = key && !outerInvalid ? t(key) : null;

  return (
    <>
      <input
        {...rest}
        type="text"
        inputMode="decimal"
        autoComplete={rest.autoComplete ?? 'off'}
        value={value}
        className={className ?? inputStyles({ invalid: Boolean(message) || outerInvalid })}
        aria-invalid={Boolean(message) || outerInvalid ? true : undefined}
        aria-describedby={message ? messageId : rest['aria-describedby']}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => {
          setShown(true);
          onBlur?.(e);
        }}
      />
      {message && (
        <p id={messageId} role="alert" className="mt-1 text-xs text-[var(--color-danger)]">
          {message}
        </p>
      )}
    </>
  );
}
