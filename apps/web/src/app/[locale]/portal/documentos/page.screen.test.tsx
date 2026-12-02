// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

const { portalApiClient, downloadFile, toastError } = vi.hoisted(() => ({
  portalApiClient: vi.fn(),
  downloadFile: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/lib/portal-api-client', () => ({ portalApiClient: (...args: unknown[]) => portalApiClient(...args) }));
vi.mock('@/lib/download', () => ({ downloadFile: (...a: unknown[]) => downloadFile(...a) }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a), info: vi.fn() } }));

import PortalDocumentsPage from './page';

const doc = (id: string, kind: string, overrides: Record<string, unknown> = {}) => ({
  id,
  kind,
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  uploadedAt: '2026-11-15T00:00:00.000Z',
  ...overrides,
});

function mount(locale: 'es' | 'en' = 'es') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
        <PortalDocumentsPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('Documentos del portal', () => {
  beforeEach(() => {
    portalApiClient.mockReset();
    downloadFile.mockReset();
    downloadFile.mockResolvedValue(undefined);
    toastError.mockReset();
  });

  it('CP-4539 — lista los documentos compartidos con su tipo, fecha y tamaño, sin nombre de archivo', async () => {
    portalApiClient.mockResolvedValue([doc('f-1', 'DniFrente'), doc('f-2', 'Garantia', { sizeBytes: 3 * 1024 * 1024 })]);
    mount();
    expect(await screen.findByText('DNI (frente)')).toBeInTheDocument();
    expect(screen.getByText('Garantía')).toBeInTheDocument();
    expect(portalApiClient).toHaveBeenCalledWith('/portal/documents');
    const body = document.body.textContent ?? '';
    expect(body).toContain('2.0 KB');
    expect(body).toContain('3.0 MB');
    expect(body).toMatch(/15\/11\/2026/);
  });

  it('CP-4540 — descarga por la ruta del portal con la sesión (como blob) y toma el nombre que manda el servidor', async () => {
    portalApiClient.mockResolvedValue([doc('f-1', 'DniFrente')]);
    const user = mount();
    await user.click(await screen.findByRole('button', { name: 'Descargar DNI (frente)' }));
    expect(downloadFile).toHaveBeenCalledWith('/portal/files/f-1', 'DNI (frente)', { portal: true, preferServerName: true });
  });

  it('CP-4540 — si la descarga falla avisa y vuelve a habilitar el botón', async () => {
    portalApiClient.mockResolvedValue([doc('f-1', 'Otro')]);
    downloadFile.mockRejectedValueOnce(new Error('x'));
    const user = mount();
    await user.click(await screen.findByRole('button', { name: 'Descargar Otro documento' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('No se pudo descargar el documento. Intentá de nuevo.'));
    expect(screen.getByRole('button', { name: 'Descargar Otro documento' })).toBeEnabled();
  });

  it('CP-4541 — sin documentos muestra el estado vacío', async () => {
    portalApiClient.mockResolvedValue([]);
    mount();
    expect(await screen.findByText('Todavía no hay documentos compartidos')).toBeInTheDocument();
  });

  it('CP-4541 — si la API falla lo avisa', async () => {
    portalApiClient.mockRejectedValue(new Error('caída de prueba'));
    mount();
    await waitFor(() => expect(document.body.textContent).toContain(es.portal.common.error));
  });

  it('CP-4542 — en inglés usa los textos en inglés', async () => {
    portalApiClient.mockResolvedValue([doc('f-1', 'ComprobanteIngresos')]);
    mount('en');
    expect(await screen.findByText('Proof of income')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download Proof of income' })).toBeInTheDocument();
  });
});
