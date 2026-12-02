// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { StepValidation } from './step-validation';
import { StepConfirm } from './step-confirm';

const upload = { fileId: 'f1', headers: ['nombre'], totalRows: 80, preview: [] } as never;
const errorsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ row: i + 2, field: 'nombre', message: `Falta el nombre ${i + 1}` }));

describe('asistente de importación: errores', () => {
  beforeEach(() => apiClient.mockReset());

  it('CP-2208 — con más de 50 errores dice cuántos se muestran y cuántos hay', async () => {
    apiClient.mockResolvedValue({ totalRows: 80, validRows: 20, errorRows: 60, errors: errorsOf(60), preview: [] });
    renderEs(<StepValidation uploadResult={upload} entityType="person" columnMappings={[]} onComplete={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByText('Falta el nombre 50')).toBeInTheDocument();
    expect(screen.queryByText('Falta el nombre 51')).not.toBeInTheDocument();
    expect(screen.getByText('Se muestran los primeros 50 errores de 60. Corregí el archivo y volvé a validarlo para ver el resto.')).toBeInTheDocument();
  });

  it('con 50 errores o menos no hay aviso de recorte', async () => {
    apiClient.mockResolvedValue({ totalRows: 10, validRows: 5, errorRows: 5, errors: errorsOf(5), preview: [] });
    renderEs(<StepValidation uploadResult={upload} entityType="person" columnMappings={[]} onComplete={vi.fn()} onBack={vi.fn()} />);
    await screen.findByText('Falta el nombre 5');
    expect(screen.queryByText(/Se muestran los primeros/)).not.toBeInTheDocument();
  });

  it('si falla la validación avisa con la referencia del error y deja reintentar', async () => {
    apiClient.mockRejectedValueOnce(new ApiRequestError(500, 'INTERNAL_ERROR', 'boom'));
    apiClient.mockResolvedValueOnce({ totalRows: 1, validRows: 1, errorRows: 0, errors: [], preview: [] });
    renderEs(<StepValidation uploadResult={upload} entityType="person" columnMappings={[]} onComplete={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Total de filas')).toBeInTheDocument();
  });

  it('al confirmar, un fallo de la importación se avisa y con más de 50 errores por fila también recorta con aviso', async () => {
    apiClient.mockResolvedValueOnce({ totalRows: 80, importedRows: 20, skippedRows: 60, errors: errorsOf(60) });
    renderEs(
      <StepConfirm
        uploadResult={upload}
        entityType="person"
        columnMappings={[]}
        validationResult={{ totalRows: 80, validRows: 80, errorRows: 0, errors: [], preview: [] }}
        onBack={vi.fn()}
        onReset={vi.fn()}
      />,
    );
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Ejecutar importación' }));
    expect(await screen.findByText(/Se muestran los primeros 50 errores de 60/)).toBeInTheDocument();
  });

  it('un rechazo de la API al importar se muestra como error', async () => {
    apiClient.mockImplementationOnce(async () => {
      throw new ApiRequestError(403, 'IMPORT_BLOCKED', 'No podés importar');
    });
    renderEs(
      <StepConfirm
        uploadResult={upload}
        entityType="person"
        columnMappings={[]}
        validationResult={{ totalRows: 1, validRows: 1, errorRows: 0, errors: [], preview: [] }}
        onBack={vi.fn()}
        onReset={vi.fn()}
      />,
    );
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Ejecutar importación' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No podés importar');
  });
});

describe('errores de celda traducidos (CP-4165)', () => {
  beforeEach(() => apiClient.mockReset());

  it('el código y los datos de la API se muestran en español y el campo con su nombre', async () => {
    apiClient.mockResolvedValue({
      totalRows: 2,
      validRows: 0,
      errorRows: 2,
      errors: [
        { row: 2, field: 'firstName', message: 'First name is required', code: 'CSV_REQUIRED' },
        { row: 3, field: 'lastName', message: 'String must contain at most 5 character(s)', code: 'CSV_TOO_LONG', params: { max: 5 } },
      ],
      preview: [],
    });
    renderEs(<StepValidation uploadResult={upload} entityType="person" columnMappings={[]} onComplete={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByText('Falta este dato: es obligatorio.')).toBeInTheDocument();
    expect(screen.getByText('El texto es demasiado largo: el máximo es de 5 caracteres.')).toBeInTheDocument();
    expect(screen.queryByText('First name is required')).not.toBeInTheDocument();
  });

  it('un error sin código muestra el mensaje original', async () => {
    apiClient.mockResolvedValue({ totalRows: 1, validRows: 0, errorRows: 1, errors: [{ row: 2, field: 'x', message: 'Mensaje viejo' }], preview: [] });
    renderEs(<StepValidation uploadResult={upload} entityType="person" columnMappings={[]} onComplete={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByText('Mensaje viejo')).toBeInTheDocument();
  });
});
