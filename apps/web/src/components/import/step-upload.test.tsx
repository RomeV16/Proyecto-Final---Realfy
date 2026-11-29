// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

import { ApiRequestError } from '@/lib/api-client';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { StepUpload } from './step-upload';

const csv = () => new File(['nombre\nAna'], 'personas.csv', { type: 'text/csv' });

function pick(file: File) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

describe('StepUpload', () => {
  beforeEach(() => apiClient.mockReset());

  it('CP-2207 — sube el archivo por el cliente de la API (renueva la sesión si venció) y avisa el resultado', async () => {
    const onComplete = vi.fn();
    apiClient.mockResolvedValue({ fileId: 'f1', headers: ['nombre'] });
    renderEs(<StepUpload initialEntityType="person" onComplete={onComplete} />);
    pick(csv());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Subir y continuar' }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith({ fileId: 'f1', headers: ['nombre'] }, 'person'));
    const [path, init] = apiClient.mock.calls[0];
    expect(path).toBe('/import/upload');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
  });

  it('CP-2219 — un código de error de la subida se muestra traducido, no en inglés crudo', async () => {
    apiClient.mockRejectedValueOnce(new ApiRequestError(400, 'EMPTY_CSV', 'The uploaded CSV file is empty or has no headers'));
    renderEs(<StepUpload initialEntityType="person" onComplete={vi.fn()} />);
    pick(csv());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Subir y continuar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El archivo CSV está vacío o no tiene encabezados.');
    expect(screen.queryByText(/The uploaded CSV file/)).not.toBeInTheDocument();
  });

  it('un rechazo de la API sin traducción propia muestra el mensaje de la API', async () => {
    apiClient.mockRejectedValueOnce(new ApiRequestError(403, 'IMPORT_BLOCKED', 'No podés cargar archivos'));
    renderEs(<StepUpload initialEntityType="person" onComplete={vi.fn()} />);
    pick(csv());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Subir y continuar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No podés cargar archivos');
  });

  it('un fallo de red usa el mensaje genérico de la subida', async () => {
    apiClient.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderEs(<StepUpload initialEntityType="person" onComplete={vi.fn()} />);
    pick(csv());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Subir y continuar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Error al subir el archivo. Intentá nuevamente.');
  });

  it('un archivo que no es CSV se rechaza antes de subirlo, con su propio mensaje', async () => {
    renderEs(<StepUpload initialEntityType="person" onComplete={vi.fn()} />);
    pick(new File(['x'], 'notas.txt', { type: 'text/plain' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Solo se aceptan archivos CSV');
    expect(apiClient).not.toHaveBeenCalled();
  });
});
