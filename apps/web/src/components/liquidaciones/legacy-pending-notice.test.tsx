// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { LegacyPendingNotice } from './legacy-pending-notice';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('LegacyPendingNotice: los meses anteriores al cambio sin resolver, en la pantalla de generar', () => {
  it('CP-3214 — al abrir, dice cuántos meses y en cuántos contratos, con el enlace a la pestaña Ajustes de cada uno', async () => {
    apiClient.mockResolvedValue({
      count: 3,
      contracts: [
        { contractId: 'c-1', property: 'Unidad 1', periods: ['2026-05', '2026-06'] },
        { contractId: 'c-2', property: '', periods: ['2026-05'] },
      ],
    });
    renderEs(<LegacyPendingNotice open />);
    expect(await screen.findByText('3 meses anteriores al cambio sin resolver en 2 contratos: no se cobran ni se acreditan solos.')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/rent-differences/pending-review');
    expect(screen.getByRole('link', { name: 'Unidad 1' }).getAttribute('href')).toContain('/contracts/c-1?tab=ajustes');
    // Sin dirección, el enlace dice «Contrato».
    expect(screen.getByRole('link', { name: 'Contrato' }).getAttribute('href')).toContain('/contracts/c-2?tab=ajustes');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Unidad 1: 05/2026, 06/2026', 'Contrato: 05/2026']);
  });

  it('CP-3237 — muestra cuándo se contaron y «Recalcular» los vuelve a contar', async () => {
    apiClient.mockImplementation(async (path: string) =>
      path.endsWith('?refresh=true')
        ? { count: 0, contracts: [], computedAt: '2026-11-30T12:00:00.000Z' }
        : { count: 1, contracts: [{ contractId: 'c-1', property: 'Unidad 1', periods: ['2026-12'] }], computedAt: '2026-11-30T10:00:00.000Z' },
    );
    renderEs(<LegacyPendingNotice open />);
    expect(await screen.findByText(/^Contados el /)).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/rent-differences/pending-review');
    fireEvent.click(screen.getByRole('button', { name: 'Recalcular' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/liquidaciones/rent-differences/pending-review?refresh=true'));
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  });

  it('CP-3214 — un mes en un contrato, en singular', async () => {
    apiClient.mockResolvedValue({ count: 1, contracts: [{ contractId: 'c-1', property: 'Unidad 1', periods: ['2026-12'] }] });
    renderEs(<LegacyPendingNotice open />);
    expect(await screen.findByText('1 mes anterior al cambio sin resolver en 1 contrato: no se cobran ni se acreditan solos.')).toBeInTheDocument();
  });

  it('CP-3214 — cerrada no consulta; sin meses pendientes o si la consulta falla, no muestra nada', async () => {
    const closed = renderEs(<LegacyPendingNotice open={false} />);
    expect(apiClient).not.toHaveBeenCalled();
    closed.unmount();

    apiClient.mockResolvedValueOnce({ count: 0, contracts: [] });
    const empty = renderEs(<LegacyPendingNotice open />);
    await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    empty.unmount();

    apiClient.mockRejectedValueOnce(new Error('caída'));
    renderEs(<LegacyPendingNotice open />);
    await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
