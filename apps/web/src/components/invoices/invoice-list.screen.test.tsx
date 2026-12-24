// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, downloadFile, toast, push } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  downloadFile: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
  push: vi.fn(),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => {
  const value = () => ({
    user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba' },
  });
  return { useAuth: value, useOptionalAuth: value };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/invoices',
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({ toast }));
vi.mock('@/lib/download', () => ({
  downloadFile: (...args: unknown[]) => downloadFile(...args),
}));

import { InvoiceList } from './invoice-list';

const norm = (s: string | null) => (s ?? '').replaceAll(' ', ' ');

function page(items: unknown[], extra: Record<string, unknown> = {}) {
  return { items, total: items.length, page: 1, limit: 20, totalPages: 1, ...extra };
}

const items = [
  {
    id: 'f-1',
    type: 'FacturaA',
    puntoDeVenta: 3,
    numero: 128,
    receptorName: 'Cliente de Prueba SA',
    docNro: '30000000000',
    impTotal: '121000',
    cae: '70000000000001',
    caeFchVto: '2026-11-11T00:00:00.000Z',
    creditNotes: [{ id: 'nc-1' }],
    emittedAt: '2026-11-01T12:00:00.000Z',
    createdAt: '2026-11-01T12:00:00.000Z',
  },
  {
    id: 'nc-1',
    type: 'NotaCreditoB',
    puntoDeVenta: 3,
    numero: 9,
    impTotal: 5000.5,
    createdAt: '2026-11-02T12:00:00.000Z',
  },
  {
    id: 'nd-1',
    type: 'NotaDebitoA',
    puntoDeVenta: 1,
    numero: 4,
    receptorName: 'Otro Cliente',
    impTotal: 100,
    cae: '70000000000002',
    createdAt: '2026-11-03T12:00:00.000Z',
  },
];

/** La opción de un filtro de selección múltiple. */
const chip = (group: string, name: string | RegExp) => within(screen.getByRole('group', { name: group })).getByRole('button', { name });

describe('InvoiceList', () => {
  beforeEach(() => {
    apiClient.mockReset();
    downloadFile.mockReset();
    toast.error.mockReset();
    push.mockReset();
    apiClient.mockResolvedValue(page(items));
  });

  it('CP-2362: un comprobante emitido fuera del sistema se marca como externo y no inventa un receptor', async () => {
    apiClient.mockResolvedValue(
      page([{ id: 'x-1', type: 'FacturaB', puntoDeVenta: 1, numero: 2, origin: 'externo', receptorName: null, impTotal: '10.00', cae: '70000000000003', createdAt: '2026-11-03T12:00:00.000Z' }]),
    );
    renderEs(<InvoiceList />);
    expect(await screen.findByText('Externo')).toBeInTheDocument();
    expect(screen.getAllByText('Sin receptor').length).toBeGreaterThan(0);
  });

  it('CP-2565: un externo no ofrece el PDF y uno con el cobro anulado se marca «requiere nota de crédito»', async () => {
    apiClient.mockResolvedValue(
      page([
        { id: 'x-1', type: 'FacturaB', puntoDeVenta: 1, numero: 2, origin: 'externo', receptorName: null, impTotal: '10.00', cae: '70000000000003', createdAt: '2026-11-03T12:00:00.000Z' },
        { id: 'p-1', type: 'FacturaB', puntoDeVenta: 1, numero: 3, requiresCreditNote: true, receptorName: 'Cliente', impTotal: '20.00', cae: '70000000000004', createdAt: '2026-11-03T12:00:00.000Z' },
      ]),
    );
    renderEs(<InvoiceList />);
    expect((await screen.findAllByText('Requiere nota de crédito')).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: /Descargar el PDF de 0001-00000002/ })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: /Descargar el PDF de 0001-00000003/ }).length).toBeGreaterThan(0);
  });

  it('lista comprobantes con importes, fechas y números formateados', async () => {
    const { container } = renderEs(<InvoiceList />);
    await waitFor(() => expect(container.textContent).toContain('Cliente de Prueba SA'));
    const text = norm(container.textContent);
    expect(text).toContain('$ 121.000,00');
    expect(text).toContain('-$ 5.000,50');
    expect(text).toContain('$ 100,00');
    expect(text).toContain('0003-00000128');
    expect(text).toContain('0003-00000009');
    expect(text).toContain('Factura A');
    expect(text).toContain('Nota de crédito B');
    expect(text).toContain('01/11/2026');
    expect(text).toContain('30-00000000-0');
    expect(text).toContain('70000000000001');
    expect(text).toContain('vence 11/11/2026');
    expect(text).toContain('Con nota de crédito');
    expect(text).toContain('Autorizado');
    expect(text).toContain('3 comprobantes en esta página');
    // 121.000 - 5.000,50 + 100
    expect(text).toContain('$ 116.099,50');
    expect(apiClient).toHaveBeenCalledWith('/invoices?page=1&limit=20');
  });

  it('con pesos y dólares en la misma página no suma un total', async () => {
    apiClient.mockResolvedValue(page([items[0], { ...items[2], currency: 'USD' }]));
    const { container } = renderEs(<InvoiceList />);
    await waitFor(() => expect(container.textContent).toContain('Cliente de Prueba SA'));
    const text = norm(container.textContent);
    expect(text).toContain('2 comprobantes en esta página');
    expect(text).not.toContain('Total de la página');
    expect(text).not.toContain('121.100,00');
  });

  it('los enlaces de ver llevan el prefijo de idioma', async () => {
    renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/es/invoices/f-1');
    expect(hrefs).toContain('/es/invoices/nc-1');
  });

  it('el comprobante sin CAE muestra el aviso de pendiente', async () => {
    renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    expect(screen.getAllByText(/pendiente/i).length).toBeGreaterThan(0);
  });

  it('descarga el PDF desde la tabla', async () => {
    downloadFile.mockResolvedValue(undefined);
    renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    const buttons = screen.getAllByTitle('PDF');
    await userEvent.setup().click(buttons[0]);
    await waitFor(() =>
      expect(downloadFile).toHaveBeenCalledWith('/invoices/f-1/pdf', 'comprobante-f-1.pdf'),
    );
  });

  it('descarga el PDF desde la tarjeta y avisa si falla', async () => {
    downloadFile.mockRejectedValue(new Error('boom'));
    renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    const cardButtons = screen.getAllByRole('button', { name: 'PDF' });
    await userEvent.setup().click(cardButtons[0]);
    await waitFor(() => expect(downloadFile).toHaveBeenCalled());
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });

  it('nueva factura y pendientes del locador son enlaces con prefijo de idioma', async () => {
    renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    expect(screen.getByRole('link', { name: 'Nueva factura' })).toHaveAttribute('href', '/es/invoices/new');
    expect(screen.getByRole('link', { name: 'Pendientes por cuenta del locador' })).toHaveAttribute(
      'href',
      '/es/invoices/pending',
    );
  });

  it('con certificado de homologación avisa que se opera contra el ambiente de prueba', async () => {
    apiClient.mockImplementation((path: string) =>
      Promise.resolve(path === '/invoices/environment' ? { simulated: false, hasCertificate: true, isProduction: false } : page(items)),
    );
    renderEs(<InvoiceList />);
    expect(await screen.findByRole('note')).toHaveTextContent(/Homologación.*no tienen validez fiscal/);
  });

  it('con certificado de producción no muestra el aviso', async () => {
    apiClient.mockImplementation((path: string) =>
      Promise.resolve(path === '/invoices/environment' ? { simulated: false, hasCertificate: true, isProduction: true } : page(items)),
    );
    renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('filtra por tipo, vuelve a pedir y permite limpiar', async () => {
    renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    const user = userEvent.setup();
    await user.click(within(screen.getByRole('group', { name: 'Tipo' })).getAllByRole('button')[3]);
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices?type=NotaCreditoA&page=1&limit=20'),
    );
    await user.click(await screen.findByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/invoices?page=1&limit=20'));
  });

  it('sin resultados muestra el estado vacío, también al filtrar', async () => {
    apiClient.mockResolvedValue(page([]));
    renderEs(<InvoiceList />);
    await waitFor(() => expect(screen.queryByText('Cliente de Prueba SA')).not.toBeInTheDocument());
    await userEvent.setup().click(within(screen.getByRole('group', { name: 'Tipo' })).getAllByRole('button')[1]);
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices?type=FacturaB&page=1&limit=20'),
    );
    expect(screen.getByRole('button', { name: 'Limpiar filtros' })).toBeInTheDocument();
  });

  it('un error de la API se avisa en lugar de mostrar la lista vacía', async () => {
    apiClient.mockRejectedValue(new Error('caído'));
    renderEs(<InvoiceList />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Cliente de Prueba SA')).not.toBeInTheDocument();
    expect(screen.queryByText('Sin comprobantes')).not.toBeInTheDocument();
  });

  it('pagina hacia adelante y atrás', async () => {
    apiClient.mockResolvedValue(page(items, { total: 45, totalPages: 3 }));
    const { container } = renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    expect(container.textContent).toContain('Mostrando 1-20 de 45');
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/invoices?page=2&limit=20'));
    await waitFor(() => expect(container.textContent).toContain('Mostrando 21-40 de 45'));
    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/invoices?page=1&limit=20'));
    expect(within(container).getByRole('button', { name: 'Siguiente' })).toBeEnabled();
  });

  it('CP-2513 (DEF-435) — un comprobante sobre un cobro anulado mientras se emitía se ve marcado «requiere nota de crédito»', async () => {
    apiClient.mockResolvedValue(page([{ ...items[0], requiresCreditNote: true }]));
    renderEs(<InvoiceList />);
    await screen.findAllByText('Cliente de Prueba SA');
    expect(screen.getAllByText('Requiere nota de crédito').length).toBeGreaterThan(0);
  });
});
