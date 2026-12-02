// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { OtherSessionsCard } from './other-sessions-card';

describe('OtherSessionsCard', () => {
  beforeEach(() => {
    apiClient.mockReset();
  });

  it.each([
    [0, 'No había otras sesiones abiertas'],
    [1, 'Se cerró 1 sesión'],
    [4, 'Se cerraron 4 sesiones'],
  ])('cierra las demás sesiones y avisa la cantidad (%i)', async (revoked, text) => {
    apiClient.mockResolvedValue({ revoked });
    const user = userEvent.setup();
    renderEs(<OtherSessionsCard />);
    await user.click(screen.getByRole('button', { name: 'Cerrar las demás sesiones' }));
    expect(await screen.findByRole('status')).toHaveTextContent(text);
    expect(apiClient.mock.calls[0][0]).toBe('/auth/sessions/revoke-others');
    expect(apiClient.mock.calls[0][1].method).toBe('POST');
  });

  it('muestra el error de la API', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(400, 'CURRENT_SESSION_REQUIRED', 'x'));
    const user = userEvent.setup();
    renderEs(<OtherSessionsCard />);
    await user.click(screen.getByRole('button', { name: 'Cerrar las demás sesiones' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo identificar tu sesión actual');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
