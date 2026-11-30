// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/today', () => ({ today: () => '2026-11-30' }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { ApiRequestError } from '@/lib/api-client';
import { HandoverDialog } from './handover-dialog';

const REPORT = { recalculatedPeriods: [], keptPeriods: [], settledMonth: null, deposit: null };

beforeEach(() => apiClient.mockReset());

describe('HandoverDialog — entrega forzada a la última fecha posible (CP-3327)', () => {
  it('con otro alquiler que ya ocupa la propiedad, explica, enlaza a ese contrato y registra la entrega en la última fecha guardando la real como informada', async () => {
    apiClient
      .mockRejectedValueOnce(
        new ApiRequestError(409, 'HANDOVER_OVERLAPS_CONTRACT', 'overlap', { contract: { id: 'c2', startDate: '2026-11-15' }, latestHandover: '2026-11-14' }),
      )
      .mockResolvedValueOnce({ handover: { ...REPORT, reportedDeliveredAt: '2026-11-28' } });
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderEs(<HandoverDialog contractId="c1" startDate="2026-09-01" onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Fecha de entrega/), { target: { value: '2026-11-28' } });
    await user.type(screen.getByLabelText(/Nota/), 'Entregó el 28');
    await user.click(screen.getByRole('button', { name: 'Registrar entrega' }));

    expect(await screen.findByText(/la entrega se puede registrar, como mucho, el 14\/11\/2026/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver ese contrato' })).toHaveAttribute('href', '/contracts/c2');
    expect(onSaved).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Registrar la entrega el 14/11/2026 y guardar la fecha real' }));
    expect(apiClient).toHaveBeenLastCalledWith('/contracts/c1/handover', {
      method: 'POST',
      body: JSON.stringify({ deliveredAt: '2026-11-14', reportedDeliveredAt: '2026-11-28', note: 'Entregó el 28' }),
    });
    expect(onSaved).toHaveBeenCalled();
    expect(await screen.findByText(/La fecha real de entrega informada \(28\/11\/2026\) quedó guardada/)).toBeInTheDocument();
  });

  it('sin superposición envía solo la fecha y, sin nada que avisar, cierra', async () => {
    apiClient.mockResolvedValueOnce({ handover: REPORT });
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderEs(<HandoverDialog contractId="c1" onClose={onClose} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Fecha de entrega/), { target: { value: '2026-11-20' } });
    await user.click(screen.getByRole('button', { name: 'Registrar entrega' }));
    expect(apiClient).toHaveBeenCalledWith('/contracts/c1/handover', { method: 'POST', body: JSON.stringify({ deliveredAt: '2026-11-20' }) });
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByText(/como mucho/)).not.toBeInTheDocument();
  });
});
