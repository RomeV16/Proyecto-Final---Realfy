// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';
import { useRowErrorTranslator } from './use-error-text';

const inLocale = (locale: 'es' | 'en') =>
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
        {children}
      </NextIntlClientProvider>
    );
  };

function row(locale: 'es' | 'en', error: { code: string; message: string; params?: Record<string, unknown> }) {
  const { result } = renderHook(() => useRowErrorTranslator(), { wrapper: inLocale(locale) });
  return result.current(error);
}

describe('errores por fila de la importación (CP-3499)', () => {
  it('una referencia que no existe lleva la referencia en la traducción', () => {
    const error = { code: 'REFERENCE_NOT_FOUND', message: 'Person with externalRef "P-9" not found', params: { kind: 'externalRef', ref: 'P-9' } };
    expect(row('es', error)).toBe('No se encontró la referencia «P-9».');
    expect(row('en', error)).toBe('The reference "P-9" was not found.');
  });

  it('una fila repetida en el lote dice cuál', () => {
    const error = { code: 'DUPLICATE_IN_BATCH', message: 'x', params: { kind: 'row', key: 'C-1' } };
    expect(row('es', error)).toBe('La fila «C-1» aparece más de una vez en el lote.');
    expect(row('en', error)).toBe('The row "C-1" appears more than once in the batch.');
  });

  it('el historial de ajustes dice el período y los importes', () => {
    const error = { code: 'ADJUSTMENT_HISTORY_INVALID', message: 'x', params: { kind: 'chain', period: 3, from: 120000, to: 110000 } };
    expect(row('es', error)).toBe('El período 3 parte de 120000, pero el ajuste anterior terminó en 110000.');
    expect(row('en', error)).toBe('Period 3 starts from 120000, but the previous adjustment ended at 110000.');
  });

  it('un contrato en curso que no cambia nombra el estado y los campos', () => {
    const error = { code: 'CONTRACT_NOT_DRAFT', message: 'x', params: { kind: 'fieldsLocked', status: 'Activo', fields: ['startDate', 'propertyId'] } };
    expect(row('en', error)).toBe(
      'A Activo contract does not change startDate, propertyId by an import: use an adjustment, an agreement, an extension or a renewal.',
    );
  });

  it('un porcentaje que no cierra se escribe con el formato del idioma', () => {
    const error = { code: 'LESSOR_SHARES_INVALID', message: 'x', params: { sumPct: 95 } };
    expect(row('es', error)).toBe('Un contrato activo necesita locadores que sumen 100 %: estos suman 95 %.');
    expect(row('en', error)).toBe('An active contract needs lessors adding up to 100 %: these add up to 95 %.');
  });

  it('un error de esquema (sin situación) lleva el texto general y debajo el mensaje original', () => {
    const error = { code: 'VALIDATION_ERROR', message: 'Date must be YYYY-MM-DD or ISO 8601' };
    expect(row('es', error)).toBe('La fila no pasa la validación.\nDate must be YYYY-MM-DD or ISO 8601');
    expect(row('en', error)).toBe('The row does not pass validation.\nDate must be YYYY-MM-DD or ISO 8601');
  });

  it('una fila guardada antes de que se mandaran los datos conserva su mensaje', () => {
    const error = { code: 'REFERENCE_NOT_FOUND', message: 'Person with externalRef "P-9" not found' };
    expect(row('en', error)).toBe('The reference was not found.\nPerson with externalRef "P-9" not found');
  });

  it('un código con un solo caso y sin datos se traduce tal cual', () => {
    expect(row('es', { code: 'MISSING_INQUILINO', message: 'An active rental needs at least one tenant' })).toBe('Un alquiler activo necesita al menos un inquilino.');
  });

  it('un código desconocido queda sin traducción', () => {
    expect(row('es', { code: 'NO_EXISTE', message: 'x' })).toBeNull();
  });
});
