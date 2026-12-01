// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { PropertyMediaUpload } from './property-media-upload';

interface Item {
  id: string;
  url?: string | null;
  fileId?: string | null;
  isPrimary: boolean;
  sortOrder: number;
}

const media: Item[] = [
  { id: 'm-1', url: 'https://archivos.prueba.test/a.jpg', isPrimary: true, sortOrder: 0 },
  { id: 'm-2', url: 'https://archivos.prueba.test/b.jpg', isPrimary: false, sortOrder: 1 },
];

/** La ficha guarda la lista en un estado, como la pantalla real. */
function Harness({ initial = media }: { initial?: Item[] }) {
  const [items, setItems] = useState(initial);
  return <PropertyMediaUpload propertyId="p-1" media={items} onMediaChange={setItems} />;
}

const image = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

describe('PropertyMediaUpload', () => {
  beforeEach(() => {
    apiClient.mockReset();
    apiClient.mockResolvedValue({});
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:prueba', revokeObjectURL: () => undefined }));
  });

  it('CP-1482 — eliminar una imagen pide confirmación y cancelar no llama a la API', async () => {
    renderEs(<Harness />);
    const user = userEvent.setup();

    await user.click(screen.getAllByRole('button', { name: 'Eliminar imagen' })[0]);
    expect(await screen.findByText('¿Eliminar esta imagen de la propiedad?')).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: 'Eliminar imagen' })).toHaveLength(2);

    await user.click(screen.getAllByRole('button', { name: 'Eliminar imagen' })[0]);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar imagen' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/properties/p-1/media/m-1', { method: 'DELETE' }),
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Eliminar imagen' })).toHaveLength(1));
  });

  it('CP-2120 — al eliminar la imagen principal la siguiente pasa a serlo', async () => {
    renderEs(<Harness />);
    const user = userEvent.setup();
    expect(screen.getAllByText('Principal')).toHaveLength(1);
    await user.click(screen.getAllByRole('button', { name: 'Eliminar imagen' })[0]);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar imagen' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Eliminar imagen' })).toHaveLength(1));
    // Sigue habiendo una principal: la que quedó.
    expect(screen.getAllByText('Principal')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Establecer como principal' })).not.toBeInTheDocument();
  });

  it('CP-2120 — un error al eliminar se muestra y la imagen sigue', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(500, 'X', 'No se pudo borrar'));
    renderEs(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: 'Eliminar imagen' })[1]);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar imagen' }));
    expect(await screen.findByText('No se pudo borrar')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Eliminar imagen' })).toHaveLength(2);
  });

  it('CP-2121 — marcar como principal se guarda en el servidor: primero la elegida y la lista queda como la devuelve', async () => {
    const saved = [
      { id: 'm-2', url: media[1].url, isPrimary: true, sortOrder: 0 },
      { id: 'm-1', url: media[0].url, isPrimary: false, sortOrder: 1 },
    ];
    apiClient.mockResolvedValue(saved);
    renderEs(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Establecer como principal' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/properties/p-1/media/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ mediaIds: ['m-2', 'm-1'] }),
      }),
    );
    // La portada ahora es la segunda, y la que era portada ofrece volver a serlo.
    await waitFor(() => expect(screen.getAllByText('Principal')).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Establecer como principal' })).toBeInTheDocument();
  });

  it('CP-2121 — si guardar el orden falla se vuelve al estado anterior y se avisa', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(400, 'X', 'Orden inválido'));
    renderEs(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Establecer como principal' }));
    expect(await screen.findByText('Orden inválido')).toBeInTheDocument();
    // La portada original sigue siendo la primera.
    expect(screen.getAllByText('Principal')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Establecer como principal' })).toBeInTheDocument();
  });

  it('CP-2122 — mover una foto antes o después guarda el nuevo orden', async () => {
    apiClient.mockResolvedValue([]);
    renderEs(<Harness />);
    const user = userEvent.setup();
    // La primera no se puede mover antes; la segunda sí.
    expect(screen.getAllByRole('button', { name: 'Mover antes' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Mover después' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Mover después' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/properties/p-1/media/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ mediaIds: ['m-2', 'm-1'] }),
      }),
    );
  });

  it('CP-2123 — subir varias fotos juntas muestra todas, de a una y con la primera como portada', async () => {
    let running = 0;
    let maxRunning = 0;
    let count = 0;
    apiClient.mockImplementation(async (_path: string, init?: { method?: string }) => {
      if (init?.method !== 'POST') return {};
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      count += 1;
      return { id: `n-${count}`, url: `https://archivos.prueba.test/n${count}.jpg`, isPrimary: count === 1, sortOrder: count - 1 };
    });
    const { container } = renderEs(<Harness initial={[]} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [image('a.jpg'), image('b.jpg'), image('c.jpg')] } });

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Eliminar imagen' })).toHaveLength(3));
    expect(maxRunning).toBe(1);
    expect(screen.getAllByText('Principal')).toHaveLength(1);
    const posts = apiClient.mock.calls.filter(([, o]) => o?.method === 'POST');
    expect(posts).toHaveLength(3);
    expect(posts[0][0]).toBe('/properties/p-1/media');
    expect(posts[0][1].body).toBeInstanceOf(FormData);
  });

  it('CP-2123 — un rechazo sin traducción muestra el respaldo en español, nunca el texto de la API', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(400, 'UNMAPPED_TEST_CODE', 'Only image files are allowed'));
    const { container } = renderEs(<Harness initial={[]} />);
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [image('a.jpg')] } });
    expect(await screen.findByText('Error al subir la imagen')).toBeInTheDocument();
    expect(screen.queryByText('Only image files are allowed')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByText('Error al subir la imagen')).not.toBeInTheDocument();
  });

  it('un archivo que no es imagen o pasa los 10 MB se rechaza sin llamar a la API', () => {
    const { container } = renderEs(<Harness initial={[]} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] } });
    expect(screen.getByText('Solo se permiten archivos de imagen')).toBeInTheDocument();
    const big = new File(['x'], 'grande.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    expect(screen.getByText('El archivo supera el límite de 10 MB')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it.each([
    ['FILE_TYPE_NOT_ALLOWED', 400, /El archivo no es de un tipo permitido/],
    ['FILE_TOO_LARGE', 413, 'El archivo supera el tamaño máximo (10 MB).'],
  ])('CP-2167 — el rechazo %s (el que emite el servidor) se muestra traducido', async (code, status, text) => {
    apiClient.mockRejectedValue(new ApiRequestError(status, code, 'English text from the API'));
    const { container } = renderEs(<Harness initial={[]} />);
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [image('a.jpg')] } });
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText('English text from the API')).not.toBeInTheDocument();
  });

  it('CP-1633 — un error de la API al subir se muestra traducido por su código, no con el mensaje en inglés', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(400, 'HEIC_NOT_SUPPORTED', 'HEIC photos are not supported'));
    const { container } = renderEs(<Harness initial={[]} />);
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['x'], 'iphone.heic', { type: 'image/heic' })] },
    });
    expect(await screen.findByText(/Las fotos HEIC \(iPhone\) no se pueden subir/)).toBeInTheDocument();
    expect(screen.queryByText('HEIC photos are not supported')).not.toBeInTheDocument();
  });
});
