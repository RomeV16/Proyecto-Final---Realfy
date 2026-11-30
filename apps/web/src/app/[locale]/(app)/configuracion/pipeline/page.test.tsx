// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const apiClient = vi.fn();
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/permissions', () => ({ useCan: () => true }));

import { ApiRequestError } from '@/lib/api-client';
import PipelineSettingsPage from './page';

const stage = (id: string, name: string, sortOrder: number, leads: number) => ({
  id,
  name,
  sortOrder,
  staleDays: null,
  isDefault: sortOrder === 0,
  _count: { leads },
});

const PIPELINES = [
  {
    id: 'p1',
    type: 'Alquiler',
    name: 'Alquiler',
    isActive: true,
    stages: [stage('s1', 'Consulta nueva', 0, 3), stage('s2', 'Contactado', 1, 0), stage('s3', 'Visita', 2, 0)],
  },
];

function deleteCalls() {
  return apiClient.mock.calls.filter(([, init]) => init?.method === 'DELETE');
}

describe('CP-1601: eliminar una etapa desde la configuración del embudo', () => {
  beforeEach(() => {
    apiClient.mockReset();
    apiClient.mockImplementation(async (path: string, init?: { method?: string }) =>
      init?.method === 'DELETE' ? { deleted: true } : path === '/pipelines' ? PIPELINES : {},
    );
  });

  /** Abre el diálogo de la etapa en esa posición (la primera copia es la de la tabla de escritorio). */
  async function openDelete(user: ReturnType<typeof userEvent.setup>, index: number) {
    await screen.findAllByText('Consulta nueva');
    await user.click(screen.getAllByRole('button', { name: 'Eliminar etapa' })[index]);
  }

  it('una etapa con interesados pide la etapa de destino y la manda al borrar', async () => {
    const user = userEvent.setup();
    renderEs(<PipelineSettingsPage />);
    await openDelete(user, 0);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('tiene 3 interesados');
    await user.selectOptions(within(dialog).getByRole('combobox'), 's2');
    await user.click(within(dialog).getByRole('button', { name: 'Mover y eliminar etapa' }));

    await waitFor(() => expect(deleteCalls()).toHaveLength(1));
    expect(deleteCalls()[0][0]).toBe('/pipelines/p1/stages/s1?moveLeadsTo=s2');
  });

  it('una etapa sin interesados se elimina sin destino', async () => {
    const user = userEvent.setup();
    renderEs(<PipelineSettingsPage />);
    await openDelete(user, 2);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar' }));

    await waitFor(() => expect(deleteCalls()).toHaveLength(1));
    expect(deleteCalls()[0][0]).toBe('/pipelines/p1/stages/s3');
  });

  it('si la API responde que la etapa tiene interesados, avisa con el mensaje del código', async () => {
    apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') throw new ApiRequestError(409, 'STAGE_HAS_LEADS', 'x', { params: { count: 2 } });
      return path === '/pipelines' ? PIPELINES : {};
    });
    const user = userEvent.setup();
    renderEs(<PipelineSettingsPage />);
    await openDelete(user, 2);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar' }));

    expect(await screen.findByText(/La etapa tiene 2 interesados: elegí a qué etapa moverlos/)).toBeInTheDocument();
  });
});
