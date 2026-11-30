// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/contracts/c-1',
}));
vi.mock('./closure-summary', () => ({ ClosureSummary: () => null }));
vi.mock('./contract-rules', () => ({ ContractRules: () => null }));
vi.mock('@/components/follow-ups/contract-expiration', () => ({ ContractExpiration: () => null }));
vi.mock('./contract-charge-rules', () => ({ ContractChargeRules: () => null }));
vi.mock('@/components/fees/contract-fees', () => ({ ContractFees: () => null }));
vi.mock('@/components/collections/contract-collection', () => ({ ContractCollection: () => null }));
vi.mock('./commission-config', () => ({ CommissionConfig: () => null }));
vi.mock('./generate-document-modal', () => ({ GenerateDocumentModal: () => null }));
vi.mock('./adjustment-timeline', () => ({ AdjustmentTimeline: () => null }));

import { ApiRequestError } from '@/lib/api-client';
import { ContractDetailView } from './contract-detail';

function contract(status: string) {
  return {
    id: 'c-1',
    contractType: 'Alquiler',
    status,
    startDate: '2026-01-01T00:00:00.000Z',
    endDate: '2028-01-01T00:00:00.000Z',
    rentAmount: '100000',
    rentCurrency: 'ARS',
    isActive: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    property: { id: 'p-1', title: 'Depto de prueba' },
    persons: [],
    guarantees: [],
    adjustments: [],
    schedules: [],
  };
}

let current = 'Borrador';
let patch: () => Promise<unknown> = () => Promise.resolve({});

function mockApi() {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method === 'PATCH') return patch();
    if (path === '/contracts/c-1') return Promise.resolve(contract(current));
    return Promise.resolve({});
  });
}

async function renderDetail() {
  renderEs(<ContractDetailView contractId="c-1" />);
  await screen.findByRole('heading', { name: 'Depto de prueba' });
  return userEvent.setup();
}

describe('ContractDetailView — descartar un borrador', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
    current = 'Borrador';
    patch = () => Promise.resolve({});
    mockApi();
  });

  it.each(['Admin', 'Gerente', 'Ventas'])('CP-1482 — %s descarta el borrador tras confirmar y se vuelve a leer', async (role) => {
    auth.role = role;
    patch = () => {
      current = 'Archivado';
      return Promise.resolve({});
    };
    const user = await renderDetail();
    await user.click(screen.getByRole('button', { name: 'Descartar borrador' }));
    // Cancelar no llama a la API.
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalledWith('/contracts/c-1', expect.objectContaining({ method: 'PATCH' }));

    await user.click(screen.getByRole('button', { name: 'Descartar borrador' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Descartar borrador' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/contracts/c-1', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'Archivado' }),
      }),
    );
    expect(await screen.findByText('Borrador descartado')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Descartar borrador' })).not.toBeInTheDocument());
  });

  it('un error de la API al descartar se muestra', async () => {
    patch = () => Promise.reject(new ApiRequestError(400, 'INVALID_TRANSITION', 'No se puede pasar de Borrador a Archivado.', { params: { from: 'Borrador', to: 'Archivado' } }));
    const user = await renderDetail();
    await user.click(screen.getByRole('button', { name: 'Descartar borrador' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Descartar borrador' }));
    expect(await screen.findByText('No se puede pasar de Borrador a Archivado.')).toBeInTheDocument();
  });

  it.each(['Lectura', 'Liquidaciones', 'Soporte'])('%s no ve la acción', async (role) => {
    auth.role = role;
    await renderDetail();
    expect(screen.queryByRole('button', { name: 'Descartar borrador' })).not.toBeInTheDocument();
  });

  it.each(['Activo', 'Vencido', 'Archivado'])('no se ofrece en un contrato %s', async (status) => {
    current = status;
    await renderDetail();
    expect(screen.queryByRole('button', { name: 'Descartar borrador' })).not.toBeInTheDocument();
  });
});
