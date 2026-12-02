// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { portalApiClient } = vi.hoisted(() => ({ portalApiClient: vi.fn() }));
vi.mock('@/lib/portal-api-client', () => ({ portalApiClient: (...args: unknown[]) => portalApiClient(...args) }));
vi.mock('@/lib/download', () => ({ downloadFile: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import OwnerDocumentsPage from './page';

describe('documentos del titular', () => {
  it('CP-4630 — lista lo compartido con el titular desde GET /portal/documents', async () => {
    portalApiClient.mockResolvedValue([
      { id: 'f1', kind: 'DniFrente', mimeType: 'application/pdf', sizeBytes: 2048, uploadedAt: '2026-11-15T00:00:00.000Z' },
    ]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NextIntlClientProvider locale="es" messages={es}>
          <OwnerDocumentsPage />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: /Descargar/ }, { timeout: 15000 })).toBeInTheDocument();
    expect(portalApiClient).toHaveBeenCalledWith('/portal/documents');
  }, 20000);
});
