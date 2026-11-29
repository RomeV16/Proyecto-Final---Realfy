// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { PropertyMediaUpload } from './property-media-upload';

const media = [
  { id: 'm-1', url: 'https://archivos.prueba.test/a.jpg', isPrimary: true, sortOrder: 0 },
  { id: 'm-2', url: 'https://archivos.prueba.test/b.jpg', isPrimary: false, sortOrder: 1 },
];

describe('PropertyMediaUpload', () => {
  beforeEach(() => {
    apiClient.mockReset();
    apiClient.mockResolvedValue({});
  });

  it('CP-1482 — eliminar una imagen pide confirmación y cancelar no llama a la API', async () => {
    const onMediaChange = vi.fn();
    renderEs(<PropertyMediaUpload propertyId="p-1" media={media} onMediaChange={onMediaChange} />);
    const user = userEvent.setup();

    await user.click(screen.getAllByRole('button', { name: 'Eliminar imagen' })[0]);
    expect(await screen.findByText('¿Eliminar esta imagen de la propiedad?')).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalled();
    expect(onMediaChange).not.toHaveBeenCalled();

    await user.click(screen.getAllByRole('button', { name: 'Eliminar imagen' })[0]);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar imagen' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/properties/p-1/media/m-1', { method: 'DELETE' }),
    );
    await waitFor(() => expect(onMediaChange).toHaveBeenCalledWith([media[1]]));
  });

  it('CP-1633 — un error de la API al subir se muestra traducido por su código, no con el mensaje en inglés', async () => {
    class FakeXhr {
      status = 400;
      statusText = 'Bad Request';
      responseText = JSON.stringify({ error: 'HEIC_NOT_SUPPORTED', message: 'HEIC photos are not supported' });
      withCredentials = false;
      upload: { onprogress?: unknown } = {};
      onload?: () => void;
      onerror?: () => void;
      open = vi.fn();
      send = () => this.onload?.();
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    URL.createObjectURL = vi.fn(() => 'blob:vista');
    URL.revokeObjectURL = vi.fn();
    const { container } = renderEs(<PropertyMediaUpload propertyId="p-1" media={[]} onMediaChange={vi.fn()} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.setup().upload(input, new File(['x'], 'iphone.heic', { type: 'image/heic' }));
    expect(await screen.findByText(/Las fotos HEIC \(iPhone\) no se pueden subir/)).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
