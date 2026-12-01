// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';
import { ApiRequestError } from '@/lib/api-client';
import { formatErrorParams } from './error-text';
import { useErrorText } from './use-error-text';

const inLocale = (locale: 'es' | 'en') =>
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
        {children}
      </NextIntlClientProvider>
    );
  };

function text(locale: 'es' | 'en', code: string, body: Record<string, unknown>, message = 'mensaje del servidor') {
  const { result } = renderHook(() => useErrorText(), { wrapper: inLocale(locale) });
  return result.current(new ApiRequestError(409, code, message, { error: code, message, ...body }), 'respaldo');
}

describe('errores con datos variables (CP-3496)', () => {
  it('el motivo de ARCA va tal cual, debajo del texto traducido', () => {
    const body = { detail: 'Rechazado por ARCA: el CUIT del receptor no está inscripto' };
    expect(text('es', 'LESSOR_INVOICE_FAILED', body)).toBe('No se pudo emitir la factura del locador.\nRechazado por ARCA: el CUIT del receptor no está inscripto');
    expect(text('en', 'LESSOR_INVOICE_FAILED', body)).toBe('The lessor invoice could not be issued.\nRechazado por ARCA: el CUIT del receptor no está inscripto');
  });

  it('la lista de documentación que falta se interpola en la traducción', () => {
    const body = { params: { missing: ['Boleto', 'DNI del comprador'] } };
    expect(text('es', 'DOCS_PENDING', body)).toBe('Falta documentación obligatoria: Boleto, DNI del comprador.');
    expect(text('en', 'DOCS_PENDING', body)).toBe('Required documentation is missing: Boleto, DNI del comprador.');
  });

  it('un importe se escribe con el formato del idioma y la misma moneda', () => {
    const body = { params: { balanceMoney: '1500.5', currency: 'ARS' } };
    expect(text('es', 'PAYMENT_EXCEEDS_BALANCE', body).replace(/\s/g, ' ')).toBe('El importe supera el saldo pendiente ($ 1.500,50).');
    expect(text('en', 'PAYMENT_EXCEEDS_BALANCE', body)).toBe('The amount exceeds the pending balance ($1,500.50).');
  });

  it('un mes se escribe con el nombre del mes en el idioma de la pantalla', () => {
    const body = { params: { period: '2026-11' } };
    expect(text('es', 'NOT_SETTLED', body)).toBe('El mes de noviembre de 2026 no está saldado.');
    expect(text('en', 'NOT_SETTLED', body)).toBe('The month of November 2026 is not settled.');
  });

  it('una fecha se escribe sin ambigüedad en inglés', () => {
    const body = { params: { startDate: '2026-12-03', latestDate: '2026-12-02' } };
    expect(text('es', 'HANDOVER_OVERLAPS_CONTRACT', body)).toContain('03/12/2026');
    expect(text('en', 'HANDOVER_OVERLAPS_CONTRACT', body)).toContain('03 Dec 2026');
  });

  it('una traducción con variantes elige según el dato', () => {
    expect(text('en', 'NOTHING_TO_SETTLE', { params: { period: '2026-11', reason: 'none' } })).toBe('The month of November 2026 has no pending rent difference.');
    expect(text('en', 'NOTHING_TO_SETTLE', { params: { period: '2026-11', reason: 'settled' } })).toBe('The month of November 2026 is already settled.');
  });

  it('si la respuesta no trae los datos que pide la traducción, queda el mensaje del servidor', () => {
    expect(text('es', 'NOT_SETTLED', {}, 'El mes 2026-11 no está saldado.')).toBe('El mes 2026-11 no está saldado.');
  });

  it('un código sin datos variables sigue traduciéndose igual', () => {
    expect(text('en', 'LIQUIDACION_NOT_FOUND', {})).toBe('The settlement no longer exists.');
  });

  it('el formato de los datos sigue el sufijo del nombre', () => {
    expect(formatErrorParams({ list: ['a', 'b'], taxPct: '10.5', countNumber: '2500', name: 'x', n: 3 }, 'en')).toEqual({
      list: 'a, b',
      taxPct: '10.5 %',
      countNumber: '2,500',
      name: 'x',
      n: 3,
    });
  });
});

describe('estados, roles y tipos dentro de un error (CP-4163)', () => {
  it('el valor del enum se muestra con su nombre en el idioma de la pantalla', () => {
    const body = { params: { status: 'PresupuestoAprobado' } };
    expect(text('es', 'TICKET_NOT_ESTIMABLE', body)).toContain('Presupuesto aprobado');
    expect(text('en', 'TICKET_NOT_ESTIMABLE', body)).toContain('Quote approved');
  });

  it('un valor sin traducción propia queda tal cual (un código de moneda, un estado desconocido)', () => {
    expect(text('en', 'RATE_REQUIRED', { params: { from: 'USD', to: 'ARS' } })).toContain('USD');
    expect(text('en', 'TICKET_NOT_ESTIMABLE', { params: { status: 'gone' } })).toContain('gone');
  });

  it('el rol de la persona se nombra con el glosario', () => {
    expect(text('es', 'ROLE_ALREADY_ASSIGNED', { params: { role: 'Lead' } })).toContain('Interesado');
    expect(text('en', 'ROLE_ALREADY_ASSIGNED', { params: { role: 'Propietario' } })).toContain('Lessor');
  });
});

describe('códigos nuevos con datos (CP-4164)', () => {
  it('faltan valores del índice: lista los meses con su nombre', () => {
    const body = { params: { indexType: 'IPC', periods: ['2026-09', '2026-10'], count: 2 } };
    expect(text('es', 'MISSING_INDEX_DATA', body)).toBe('Faltan los valores del índice IPC de septiembre de 2026, octubre de 2026 para calcular el ajuste.');
    expect(text('en', 'MISSING_INDEX_DATA', body)).toBe('The IPC index values for September 2026, October 2026 are missing to calculate the adjustment.');
  });

  it('el ajuste que baja el alquiler muestra los importes en la moneda del contrato', () => {
    const body = { params: { previousRentMoney: '100000', newRentMoney: '95000', changePct: '-5.0000', currency: 'ARS' } };
    expect(text('en', 'RENT_DECREASE_REQUIRES_REVIEW', body)).toContain('$100,000');
    expect(text('es', 'RENT_DECREASE_REQUIRES_REVIEW', body).replace(/\s/g, ' ')).toContain('$ 95.000');
  });

  it('los códigos de los tickets, de la bandeja y de los motores de cálculo tienen texto sin datos', () => {
    for (const code of ['TICKET_NEEDS_PROVIDER', 'TICKET_NEEDS_ESTIMATE', 'TICKET_USE_OWN_FLOW', 'NO_REPLY_CHANNEL', 'WHATSAPP_WINDOW_CLOSED', 'INVALID_TERM', 'INVALID_RENT', 'AGENT_NOT_FOUND']) {
      expect(text('en', code, {}), code).not.toBe('respaldo');
      expect(text('en', code, {}), code).not.toBe('mensaje del servidor');
      expect(text('es', code, {}), code).not.toBe('mensaje del servidor');
    }
  });
});
