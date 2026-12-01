// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'Ventas' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: 'Ventas' } }),
}));

import { ApiRequestError } from '@/lib/api-client';
import { sentBody } from '@/test-support/api-body';
import { CreateLeadModal } from './lead-list';

const pipelines = [{ id: 'pi-1', name: 'Alquiler', stages: [{ id: 'st-1', name: 'Nuevo', sortOrder: 1 }] }];
const duplicate = () =>
  new ApiRequestError(409, 'PERSON_POSSIBLE_DUPLICATE', 'x', {
    error: 'PERSON_POSSIBLE_DUPLICATE',
    warnings: [{ personId: 'p-1', displayName: 'Ana Interesada', field: 'email', roles: ['Inquilino'], deleted: false }],
  });

async function fillAndSubmit() {
  const user = userEvent.setup();
  renderEs(<CreateLeadModal open onClose={vi.fn()} onCreated={vi.fn()} pipelines={pipelines} users={[]} />);
  await user.type(screen.getByPlaceholderText('Ej: María'), 'Ana');
  await user.type(screen.getByPlaceholderText('Ej: García'), 'Interesada');
  await user.type(screen.getByPlaceholderText('Ej: maria@ejemplo.com'), 'ana@lead.test');
  await user.click(screen.getByRole('button', { name: 'Crear interesado' }));
  return user;
}

describe('Alta de interesado con duplicados (CP-3651)', () => {
  beforeEach(() => apiClient.mockReset());

  it('CP-3651 — «Usar esta persona» reintenta con su id, sin los datos de contacto', async () => {
    apiClient.mockRejectedValueOnce(duplicate()).mockResolvedValueOnce({ id: 'l-1' });
    const user = await fillAndSubmit();
    expect(await screen.findByText('Ana Interesada')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Usar esta persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(2));
    const body = sentBody(apiClient.mock.calls, '/leads', 'POST');
    expect(body).toMatchObject({ personId: 'p-1', pipelineId: 'pi-1' });
    expect(body).not.toHaveProperty('email');
    expect(body).not.toHaveProperty('firstName');
  });

  it('CP-3651 — «Es otra persona» deja crear la nueva confirmando el id', async () => {
    apiClient.mockRejectedValueOnce(duplicate()).mockResolvedValueOnce({ id: 'l-2' });
    const user = await fillAndSubmit();
    await screen.findByText('Ana Interesada');
    const create = screen.getByRole('button', { name: 'Crear interesado' });
    expect(create).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Es otra persona: crearla igual' }));
    await user.click(create);
    await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(2));
    expect(sentBody(apiClient.mock.calls, '/leads', 'POST')).toMatchObject({ email: 'ana@lead.test', acknowledgeDuplicates: ['p-1'] });
  });
});
