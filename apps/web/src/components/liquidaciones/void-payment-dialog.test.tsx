// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient, role } = vi.hoisted(() => ({ apiClient: vi.fn(), role: { current: 'Liquidaciones' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: role.current, firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: role.current, firstName: 'Ana', lastName: 'Prueba' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/liquidaciones/l-1',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

import { ApiRequestError } from '@/lib/api-client';
import { VoidPaymentDialog } from './void-payment-dialog';

const nb = (s: string | null) => (s ?? '').replace(/[\u00A0\u202F]/g, ' ');

const HAS_INVOICE = new ApiRequestError(409, 'PAYMENT_HAS_INVOICE', 'El cobro tiene un comprobante vigente', {
  error: 'PAYMENT_HAS_INVOICE',
  message: 'El cobro tiene un comprobante vigente',
  invoices: [{ id: 'fc-1', type: 'FacturaC', cbteTipo: 11, puntoDeVenta: 1, numero: 3, currency: 'ARS', total: '10000.00', credited: '3000.00', pending: '7000.00' }],
});

function setup() {
  const onVoided = vi.fn();
  render(
    <NextIntlClientProvider locale="es" messages={es}>
      <VoidPaymentDialog
        liquidacionId="l-1"
        payment={{ id: 'pay-1', amount: '10000', paidAt: '2026-01-08T12:00:00.000Z', receipt: null }}
        onClose={vi.fn()}
        onVoided={onVoided}
      />
    </NextIntlClientProvider>,
  );
  return { onVoided };
}

async function submit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole('textbox'), 'cheque rechazado');
  await user.click(screen.getByRole('button', { name: 'Anular cobro' }));
}

describe('VoidPaymentDialog con un comprobante vigente (DEF-530)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    role.current = 'Liquidaciones';
  });

  it('CP-2895 — muestra lo pendiente de cada comprobante y «Anular comprobante» emite la nota con una clave estable; después se anula el cobro', async () => {
    const user = userEvent.setup();
    const { onVoided } = setup();
    apiClient.mockRejectedValueOnce(HAS_INVOICE);
    await submit(user);

    const alert = await screen.findByText(/comprobantes vigentes/);
    expect(alert).toBeTruthy();
    expect(nb(screen.getByText(/pendiente de acreditar/).textContent)).toContain('7.000,00');
    expect(screen.getByRole('link', { name: 'Factura C 0001-00000003' }).getAttribute('href')).toContain('/invoices/fc-1');

    // La primera nota falla (por ejemplo, ARCA no respondió): el reintento usa la misma clave.
    apiClient.mockRejectedValueOnce(new ApiRequestError(504, 'ARCA_OUTCOME_UNKNOWN', 'ARCA no respondió'));
    await user.click(screen.getByRole('button', { name: 'Anular comprobante' }));
    await screen.findByText(/ARCA no contestó/);
    apiClient.mockResolvedValueOnce({ id: 'nc-1' });
    await user.click(screen.getByRole('button', { name: 'Anular comprobante' }));
    await screen.findByText(/acreditado por completo/);
    const calls = apiClient.mock.calls.filter(([path]) => path === '/invoices/fc-1/void');
    expect(calls).toHaveLength(2);
    const keys = calls.map(([, init]) => JSON.parse((init as { body: string }).body).clientRequestId);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(screen.getByText(/podés anular el cobro/)).toBeTruthy();

    apiClient.mockResolvedValueOnce({});
    await user.click(screen.getByRole('button', { name: 'Anular cobro' }));
    await waitFor(() => expect(onVoided).toHaveBeenCalled());
  });

  it('CP-2896 — sin permiso para facturar no ofrece el botón: dice a quién pedírselo', async () => {
    role.current = 'Lectura';
    const user = userEvent.setup();
    setup();
    apiClient.mockRejectedValueOnce(HAS_INVOICE);
    await submit(user);
    await screen.findByText(/comprobantes vigentes/);
    expect(screen.queryByRole('button', { name: 'Anular comprobante' })).toBeNull();
    expect(screen.getByText(/Pedile a quien factura/)).toBeTruthy();
  });
});
