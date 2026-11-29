// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient, role } = vi.hoisted(() => ({ apiClient: vi.fn(), role: { current: 'Admin' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: role.current } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: role.current } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/dashboard',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

import { CertificateKeyNotice } from './arca-environment';

function setup() {
  return render(
    <NextIntlClientProvider locale="es" messages={es}>
      <CertificateKeyNotice />
    </NextIntlClientProvider>,
  );
}

describe('CertificateKeyNotice (aviso del panel)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    role.current = 'Admin';
  });

  it('CP-2899 — con la clave del certificado ilegible avisa que hay que volver a subirlo y, a un Admin, lleva a la configuración fiscal', async () => {
    apiClient.mockResolvedValue({ simulated: false, hasCertificate: true, isProduction: false, keyReadable: false });
    setup();
    expect(await screen.findByText('Hay que volver a subir el certificado de ARCA')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Configuración fiscal/ }).getAttribute('href')).toContain('/configuracion/fiscal');
    expect(apiClient).toHaveBeenCalledWith('/invoices/environment');
  });

  it('a quien no administra el certificado le dice a quién pedírselo', async () => {
    role.current = 'Liquidaciones';
    apiClient.mockResolvedValue({ simulated: true, hasCertificate: true, isProduction: false, keyReadable: false });
    setup();
    expect(await screen.findByText(/Pedile a un Admin/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('con la clave legible, o sin certificado, no muestra nada', async () => {
    apiClient.mockResolvedValue({ simulated: false, hasCertificate: true, isProduction: false, keyReadable: true });
    const { container, unmount } = setup();
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    unmount();
    apiClient.mockResolvedValue({ simulated: false, hasCertificate: false, isProduction: null, keyReadable: null });
    const again = setup();
    await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(2));
    expect(again.container.textContent).toBe('');
  });
});
