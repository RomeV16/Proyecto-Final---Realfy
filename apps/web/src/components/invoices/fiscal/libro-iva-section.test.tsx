// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../../index-data/test-utils';

const { apiClient, downloadFile } = vi.hoisted(() => ({ apiClient: vi.fn(), downloadFile: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/download', () => ({ downloadFile: (...args: unknown[]) => downloadFile(...args) }));

import { ApiRequestError } from '@/lib/api-client';
import { LibroIvaSection, previousMonth } from './libro-iva-section';

const book = (overrides: Record<string, unknown> = {}) => ({
  id: 'l-2',
  period: '2026-10',
  issuerId: 'iss-1',
  issuerName: 'Inmobiliaria Demo',
  issuerCuit: '30-00000003-1',
  environment: 'produccion',
  version: 1,
  rowCount: 12,
  generatedAt: '2026-11-01T08:00:00.000Z',
  presentedAt: null,
  fileName: 'libro-iva-ventas-2026-10-30000000031-v1.xlsx',
  ...overrides,
});
const BOOKS = [book(), book({ id: 'l-1', period: '2026-09', rowCount: 3, fileName: 'libro-iva-ventas-2026-09-30000000031-v1.xlsx' })];

beforeEach(() => {
  apiClient.mockReset();
  downloadFile.mockReset();
});

describe('previousMonth', () => {
  it('es el mes anterior, también en enero', () => {
    expect(previousMonth('2026-11-29')).toBe('2026-10');
    expect(previousMonth('2026-01-05')).toBe('2025-12');
  });
});

describe('CP-1938: LibroIvaSection', () => {
  it('CP-2361: un libro anterior al cambio se marca y no se ofrece presentarlo', async () => {
    apiClient.mockResolvedValue([book({ legacy: true })]);
    renderEs(<LibroIvaSection canPresent />);
    expect(await screen.findByText('Anterior al cambio')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Marcar presentado' })).not.toBeInTheDocument();
  });

  it('lista los libros por período con su emisor, versión y descarga', async () => {
    apiClient.mockResolvedValue(BOOKS);
    renderEs(<LibroIvaSection />);
    expect(await screen.findByText('2026-10')).toBeInTheDocument();
    expect(screen.getByText('2026-09')).toBeInTheDocument();
    expect(screen.getAllByText('Inmobiliaria Demo')).toHaveLength(2);
    expect(screen.getAllByText('v1')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Descargar' })).toHaveLength(2);
    expect(apiClient).toHaveBeenCalledWith('/invoices/libro-iva');
  });

  it('descarga por la API autenticada, por id y con el nombre fijo, nunca por un enlace al almacenamiento', async () => {
    apiClient.mockResolvedValue(BOOKS);
    downloadFile.mockResolvedValue(undefined);
    renderEs(<LibroIvaSection />);
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('button', { name: 'Descargar' }))[0]);
    await waitFor(() => expect(downloadFile).toHaveBeenCalled());
    expect(downloadFile).toHaveBeenCalledWith('/invoices/libro-iva/l-2/download', 'libro-iva-ventas-2026-10-30000000031-v1.xlsx', {
      preferServerName: true,
    });
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('si la descarga falla muestra el motivo', async () => {
    apiClient.mockResolvedValue(BOOKS);
    downloadFile.mockRejectedValue(new ApiRequestError(502, 'S3_DOWNLOAD_FAILED', 'x'));
    renderEs(<LibroIvaSection />);
    await userEvent.setup().click((await screen.findAllByRole('button', { name: 'Descargar' }))[1]);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo leer el archivo del almacenamiento');
  });

  it('sin libros muestra el estado vacío y deja generar el del mes anterior', async () => {
    apiClient.mockResolvedValueOnce([]);
    renderEs(<LibroIvaSection />);
    expect(await screen.findByText('Todavía no se generó ningún libro.')).toBeInTheDocument();
    expect(screen.getByLabelText('Período')).toHaveValue(previousMonth());

    apiClient.mockResolvedValueOnce([{ id: 'l-3' }]).mockResolvedValueOnce(BOOKS);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Generar libro' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices/libro-iva/generate', {
        method: 'POST',
        body: JSON.stringify({ period: previousMonth() }),
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(`Se generó el libro de ${previousMonth()}.`);
    expect(await screen.findByText('2026-10')).toBeInTheDocument();
  });

  it('regenerar un período que ya existe pide confirmación y guarda una versión nueva', async () => {
    apiClient.mockResolvedValueOnce(BOOKS);
    renderEs(<LibroIvaSection highlightPeriod="2026-10" />);
    expect(await screen.findByLabelText('Período')).toHaveValue('2026-10');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Regenerar libro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regenerar el libro' });
    expect(dialog).toHaveTextContent('Ya hay un libro de 2026-10');
    expect(dialog).toHaveTextContent('versión nueva');
    expect(apiClient).toHaveBeenCalledTimes(1);

    apiClient.mockResolvedValueOnce([{ id: 'l-2' }]).mockResolvedValueOnce(BOOKS);
    await user.click(within(dialog).getByRole('button', { name: 'Regenerar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices/libro-iva/generate', { method: 'POST', body: JSON.stringify({ period: '2026-10' }) }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Se regeneró el libro de 2026-10.');
  });

  it('CP-1968: regenerar un libro ya presentado pide una confirmación aparte y la manda', async () => {
    apiClient.mockResolvedValueOnce([book({ presentedAt: '2026-11-05T10:00:00.000Z' })]);
    renderEs(<LibroIvaSection highlightPeriod="2026-10" />);
    expect(await screen.findByText('Presentado')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Regenerar libro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regenerar un libro ya presentado' });
    expect(dialog).toHaveTextContent('ya se marcó como presentado');

    apiClient.mockResolvedValueOnce([{ id: 'l-9' }]).mockResolvedValueOnce(BOOKS);
    await user.click(within(dialog).getByRole('button', { name: 'Sí, generar una versión nueva' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices/libro-iva/generate', {
        method: 'POST',
        body: JSON.stringify({ period: '2026-10', confirmPresented: true }),
      }),
    );
  });

  it('CP-1968: el Admin marca un libro como presentado, con confirmación; quien no lo es no ve la acción', async () => {
    apiClient.mockResolvedValue(BOOKS);
    const withoutRight = renderEs(<LibroIvaSection />);
    await screen.findByText('2026-10');
    expect(screen.queryByRole('button', { name: 'Marcar presentado' })).not.toBeInTheDocument();
    withoutRight.unmount();

    apiClient.mockReset();
    apiClient.mockResolvedValueOnce(BOOKS);
    renderEs(<LibroIvaSection canPresent />);
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('button', { name: 'Marcar presentado' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Marcar como presentado' });
    apiClient.mockResolvedValueOnce({ id: 'l-2' }).mockResolvedValueOnce([book({ presentedAt: '2026-11-29T10:00:00.000Z' }), BOOKS[1]]);
    await user.click(within(dialog).getByRole('button', { name: 'Marcar como presentado' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/invoices/libro-iva/l-2/present', { method: 'POST' }));
    expect(await screen.findByRole('status')).toHaveTextContent('El libro de 2026-10 quedó marcado como presentado.');
    expect(await screen.findByText('Presentado')).toBeInTheDocument();
  });

  it('un libro de pruebas se marca como tal y no se puede presentar', async () => {
    apiClient.mockResolvedValue([book({ environment: 'simulado' })]);
    renderEs(<LibroIvaSection canPresent />);
    expect(await screen.findByText('De prueba')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Marcar presentado' })).not.toBeInTheDocument();
  });

  it('un mes sin comprobantes muestra el motivo que da la API', async () => {
    apiClient.mockResolvedValueOnce([]).mockRejectedValueOnce(new ApiRequestError(422, 'LIBRO_IVA_EMPTY', 'x'));
    renderEs(<LibroIvaSection />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Generar libro' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No hay comprobantes emitidos en ese período.');
  });

  it('un período futuro o vacío no se puede generar', async () => {
    apiClient.mockResolvedValue([]);
    renderEs(<LibroIvaSection />);
    const generate = await screen.findByRole('button', { name: 'Generar libro' });
    fireEvent.change(screen.getByLabelText('Período'), { target: { value: '2099-01' } });
    expect(generate).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Período'), { target: { value: '' } });
    expect(generate).toBeDisabled();
  });

  it('si no se pueden leer los libros muestra el error y deja reintentar', async () => {
    apiClient.mockRejectedValueOnce(new ApiRequestError(500, 'INTERNAL_ERROR', 'caído')).mockResolvedValueOnce(BOOKS);
    renderEs(<LibroIvaSection />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Todavía no se generó ningún libro.')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('2026-10')).toBeInTheDocument();
  });
});
