// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '@/i18n/messages/en.json';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/download', () => ({ downloadFile: vi.fn() }));

import { MoveOutWizard } from './move-out-wizard';

const PREVIEW = {
  contractId: 'c1',
  date: '2026-06-01',
  currency: 'ARS',
  items: [
    { kind: 'AlquilerPendiente', description: 'May rent', amount: '1250.50', included: true, sourceType: 'Liquidacion', sourceId: 'l1' },
  ],
  deposit: {
    id: 'd1',
    amount: '100000',
    currency: 'ARS',
    heldBy: 'Inmobiliaria',
    refundRule: 'PesosActualizado',
    refundInstallments: 1,
    refundDueDate: '2026-07-01',
    refundable: '100000.00',
    collected: '100000.00',
  },
};

describe('CP-1559: el egreso muestra los importes con el formato del idioma activo', () => {
  beforeEach(() => {
    apiClient.mockReset();
    apiClient.mockImplementation(async (path: string) => {
      if (path.includes('/move-out/preview')) return PREVIEW;
      if (path.endsWith('/move-out')) return { settlement: null };
      return {};
    });
  });

  it('en inglés la confirmación usa punto decimal y coma de miles', async () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <ConfirmProvider>
          <MoveOutWizard contractId="c1" onClose={() => {}} onDone={() => {}} />
        </ConfirmProvider>
      </NextIntlClientProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Show the settlement' }));
    await screen.findByText('Total owed');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm settlement' }));
    const title = await screen.findByText('Confirm the move-out settlement');
    const dialog = within(title.closest('[role="dialog"]') as HTMLElement);
    expect(dialog.getByText(/ARS 98,749\.50 are refunded to the tenant and ARS 0\.00 remain owed/)).toBeInTheDocument();
  });
});
